/*
  Fase 0 (migración 004): historial de estados de los pedidos,
  fecha de entrega, autoría de pedidos y movimientos, y atomicidad
  (si la operación falla, no queda historial). Base restora_test.
*/
const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { pool, iniciarServidor, detenerServidor, api, limpiarBase, crearMesas, USUARIOS_PRUEBA } = require('../helpers');
const { conTransaccion } = require('../../utils/transaccion');
const { registrarEstadoPedido } = require('../../utils/historialPedidos');
const { moverExistencias, bloquearProductos } = require('../../utils/existencias');

before(iniciarServidor);
after(detenerServidor);

async function idUsuario(clave) {
  const [[u]] = await pool.query('SELECT id FROM usuarios WHERE email = ?', [USUARIOS_PRUEBA[clave].email]);
  return u.id;
}

async function crearProducto(nombre, cantidad = 20, precio = '100') {
  const r = await api('POST', '/api/inventario/productos', { nombre, precio, cantidad });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.producto.id;
}

async function crearPedido(productoId, cantidad = 2, como = 'admin') {
  const r = await api('POST', '/api/pedidos', { mesa_id: 1, productos: [{ producto_id: productoId, cantidad }] }, { como });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.pedido.id;
}

const cambiar = (id, estado, como = 'admin') => api('PATCH', `/api/pedidos/${id}/estado`, { estado }, { como });

async function historial(pedidoId) {
  const [filas] = await pool.query(
    'SELECT estado_anterior, estado_nuevo, usuario_id FROM pedido_estados WHERE pedido_id = ? ORDER BY id', [pedidoId]
  );
  return filas;
}

async function filaPedido(id) {
  const [[p]] = await pool.query('SELECT * FROM pedidos WHERE id = ?', [id]);
  return p;
}

async function existencias(productoId) {
  const [[p]] = await pool.query('SELECT cantidad FROM productos WHERE id = ?', [productoId]);
  return p.cantidad;
}

beforeEach(async () => {
  await limpiarBase();
  await crearMesas();
});

describe('Historial de estados de los pedidos', () => {
  it('registra el alta y cada transición con estado anterior, nuevo, usuario y fecha', async () => {
    const producto = await crearProducto('Arroz');
    const id = await crearPedido(producto, 2, 'empleado');
    const empleado = await idUsuario('empleado');
    const admin = await idUsuario('admin');

    assert.equal((await cambiar(id, 'En preparación', 'admin')).status, 200);
    assert.equal((await cambiar(id, 'Listo', 'empleado')).status, 200);
    assert.equal((await cambiar(id, 'Entregado', 'admin')).status, 200);

    assert.deepEqual(await historial(id), [
      { estado_anterior: null, estado_nuevo: 'Pendiente', usuario_id: empleado },
      { estado_anterior: 'Pendiente', estado_nuevo: 'En preparación', usuario_id: admin },
      { estado_anterior: 'En preparación', estado_nuevo: 'Listo', usuario_id: empleado },
      { estado_anterior: 'Listo', estado_nuevo: 'Entregado', usuario_id: admin }
    ]);

    const [[{ sinFecha }]] = await pool.query('SELECT COUNT(*) AS sinFecha FROM pedido_estados WHERE pedido_id = ? AND creado_en IS NULL', [id]);
    assert.equal(sinFecha, 0);

    // La API expone el historial y el autor del pedido
    const detalle = await api('GET', `/api/pedidos/${id}`, undefined, { como: 'empleado' });
    assert.equal(detalle.status, 200);
    assert.equal(detalle.body.usuario, USUARIOS_PRUEBA.empleado.nombre);
    assert.deepEqual(detalle.body.historial.map((h) => [h.estado_anterior, h.estado_nuevo, h.usuario]), [
      [null, 'Pendiente', USUARIOS_PRUEBA.empleado.nombre],
      ['Pendiente', 'En preparación', USUARIOS_PRUEBA.admin.nombre],
      ['En preparación', 'Listo', USUARIOS_PRUEBA.empleado.nombre],
      ['Listo', 'Entregado', USUARIOS_PRUEBA.admin.nombre]
    ]);
    assert.ok(detalle.body.historial.every((h) => h.creado_en));
  });

  it('una cancelación queda registrada; editar el pedido no añade historial', async () => {
    const producto = await crearProducto('Pollo');
    const id = await crearPedido(producto);
    const editado = await api('PUT', `/api/pedidos/${id}`, { mesa_id: 2, productos: [{ producto_id: producto, cantidad: 3 }] });
    assert.equal(editado.status, 200);
    assert.equal((await cambiar(id, 'Cancelado')).status, 200);
    assert.deepEqual((await historial(id)).map((h) => [h.estado_anterior, h.estado_nuevo]), [
      [null, 'Pendiente'], ['Pendiente', 'Cancelado']
    ]);
  });

  it('una transición no permitida no deja historial', async () => {
    const id = await crearPedido(await crearProducto('Sopa'));
    for (const estado of ['Entregado', 'Listo', 'Pendiente', 'Inventado']) {
      const r = await cambiar(id, estado);
      assert.ok([400, 409].includes(r.status), `${estado}: ${r.status}`);
    }
    assert.equal((await historial(id)).length, 1);
  });

  it('si faltan existencias al confirmar: 409, el pedido sigue Pendiente y no hay historial nuevo', async () => {
    const producto = await crearProducto('Flan', 5);
    const id = await crearPedido(producto, 4);
    await api('POST', `/api/inventario/productos/${producto}/movimientos`, { tipo: 'Salida', cantidad: 3, motivo: 'Merma' });

    const r = await cambiar(id, 'En preparación');
    assert.equal(r.status, 409);
    assert.equal(r.body.codigo, 'existencias_insuficientes');
    assert.equal((await filaPedido(id)).estado, 'Pendiente');
    assert.equal((await historial(id)).length, 1);
    assert.equal(await existencias(producto), 2);
  });

  it('peticiones simultáneas de la misma transición: una sola se aplica y se registra una vez', async () => {
    const producto = await crearProducto('Jugo', 30);
    const id = await crearPedido(producto, 3);

    const respuestas = await Promise.all(Array.from({ length: 6 }, () => cambiar(id, 'En preparación')));
    const codigos = respuestas.map((r) => r.status).sort();
    assert.deepEqual(codigos, [200, 409, 409, 409, 409, 409]);

    const filas = await historial(id);
    assert.equal(filas.filter((h) => h.estado_nuevo === 'En preparación').length, 1);
    assert.equal(await existencias(producto), 27);   // descontado una sola vez
  });

  it('la base de datos impide registrar dos veces el mismo estado de un pedido', async () => {
    const id = await crearPedido(await crearProducto('Té'));
    const admin = await idUsuario('admin');
    await assert.rejects(
      pool.query("INSERT INTO pedido_estados (pedido_id, estado_anterior, estado_nuevo, usuario_id) VALUES (?, NULL, 'Pendiente', ?)", [id, admin]),
      { code: 'ER_DUP_ENTRY' }
    );
    await assert.rejects(
      pool.query("INSERT INTO pedido_estados (pedido_id, estado_anterior, estado_nuevo, usuario_id) VALUES (?, 'Listo', 'Listo', ?)", [id, admin]),
      /chk_pedido_estados_anterior/
    );
  });
});

describe('Atomicidad: si la operación falla no queda historial ni cambios', () => {
  it('fallo al escribir el historial después de descontar existencias: se revierte todo', async () => {
    const producto = await crearProducto('Pan', 10);
    const id = await crearPedido(producto, 4);
    const admin = await idUsuario('admin');

    // Se fuerza un fallo en el ÚLTIMO paso de la transacción: ya existe
    // (artificialmente) el registro "En preparación" de este pedido.
    await pool.query(
      "INSERT INTO pedido_estados (pedido_id, estado_anterior, estado_nuevo, usuario_id) VALUES (?, 'Pendiente', 'En preparación', ?)", [id, admin]
    );
    const [[{ antes }]] = await pool.query('SELECT COUNT(*) AS antes FROM pedido_estados');

    const r = await cambiar(id, 'En preparación');
    assert.equal(r.status, 409);
    assert.equal(r.body.codigo, 'transicion_duplicada');

    const pedido = await filaPedido(id);
    assert.equal(pedido.estado, 'Pendiente');
    assert.equal(pedido.existencias_descontadas, 0);
    assert.equal(await existencias(producto), 10, 'las existencias descontadas se devolvieron con el ROLLBACK');
    const [movs] = await pool.query('SELECT id FROM movimientos_inventario WHERE pedido_id = ?', [id]);
    assert.equal(movs.length, 0);
    const [[{ despues }]] = await pool.query('SELECT COUNT(*) AS despues FROM pedido_estados');
    assert.equal(despues, antes);
  });

  it('fallo al entregar: no se fija entregado_en ni queda historial', async () => {
    const producto = await crearProducto('Queso', 10);
    const id = await crearPedido(producto, 1);
    assert.equal((await cambiar(id, 'En preparación')).status, 200);
    assert.equal((await cambiar(id, 'Listo')).status, 200);
    await pool.query(
      "INSERT INTO pedido_estados (pedido_id, estado_anterior, estado_nuevo, usuario_id) VALUES (?, 'Listo', 'Entregado', ?)", [id, await idUsuario('admin')]
    );

    assert.equal((await cambiar(id, 'Entregado')).status, 409);
    const pedido = await filaPedido(id);
    assert.equal(pedido.estado, 'Listo');
    assert.equal(pedido.entregado_en, null);
  });

  it('un error dentro de conTransaccion deshace el registro del historial', async () => {
    const id = await crearPedido(await crearProducto('Agua'));
    const admin = await idUsuario('admin');
    await assert.rejects(conTransaccion(async (conexion) => {
      await registrarEstadoPedido(conexion, { pedidoId: id, anterior: 'Pendiente', nuevo: 'Cancelado', usuarioId: admin });
      const [[{ n }]] = await conexion.query('SELECT COUNT(*) AS n FROM pedido_estados WHERE pedido_id = ?', [id]);
      assert.equal(n, 2, 'dentro de la transacción el registro existe');
      throw new Error('fallo simulado');
    }), /fallo simulado/);
    assert.equal((await historial(id)).length, 1);
  });

  it('el historial y los movimientos exigen un usuario', async () => {
    const id = await crearPedido(await crearProducto('Hielo'));
    await assert.rejects(conTransaccion((conexion) =>
      registrarEstadoPedido(conexion, { pedidoId: id, anterior: 'Pendiente', nuevo: 'Cancelado' })
    ), /requiere el usuario/);
    await assert.rejects(conTransaccion(async (conexion) => {
      const productos = await bloquearProductos(conexion, [1]);
      await moverExistencias(conexion, productos.get(1), { tipo: 'Entrada', cantidad: 1 });
    }), /requiere el usuario/);
    assert.equal((await historial(id)).length, 1);
  });
});

describe('Fecha fiable de entrega (entregado_en)', () => {
  it('se fija al entregar y no cambia con intentos de modificación posteriores', async () => {
    const id = await crearPedido(await crearProducto('Café', 10));
    for (const estado of ['En preparación', 'Listo']) assert.equal((await cambiar(id, estado)).status, 200);
    assert.equal((await filaPedido(id)).entregado_en, null);

    const entregado = await cambiar(id, 'Entregado');
    assert.equal(entregado.status, 200);
    assert.ok(entregado.body.pedido.entregado_en);
    const fecha = (await filaPedido(id)).entregado_en.getTime();

    await new Promise((r) => setTimeout(r, 1100));
    assert.equal((await api('PUT', `/api/pedidos/${id}`, { mesa_id: 2, productos: [{ producto_id: 1, cantidad: 1 }] })).status, 409);
    assert.equal((await cambiar(id, 'Cancelado')).status, 409);
    // Aunque se tocara la fila directamente, entregado_en no tiene ON UPDATE
    await pool.query("UPDATE pedidos SET notas = 'cambio' WHERE id = ?", [id]);
    assert.equal((await filaPedido(id)).entregado_en.getTime(), fecha);
  });

  it('los pedidos cancelados o en curso no tienen fecha de entrega', async () => {
    const producto = await crearProducto('Vino', 10);
    const a = await crearPedido(producto, 1);
    const b = await crearPedido(producto, 1);
    await cambiar(a, 'En preparación');
    await cambiar(b, 'Cancelado');
    assert.equal((await filaPedido(a)).entregado_en, null);
    assert.equal((await filaPedido(b)).entregado_en, null);
  });
});

describe('Trazabilidad de usuarios', () => {
  it('el pedido guarda quién lo registró', async () => {
    const producto = await crearProducto('Tostada');
    const porEmpleado = await crearPedido(producto, 1, 'empleado');
    const porAdmin = await crearPedido(producto, 1, 'admin');
    assert.equal((await filaPedido(porEmpleado)).usuario_id, await idUsuario('empleado'));
    assert.equal((await filaPedido(porAdmin)).usuario_id, await idUsuario('admin'));

    // Editar no cambia el autor
    await api('PUT', `/api/pedidos/${porAdmin}`, { mesa_id: 3, productos: [{ producto_id: producto, cantidad: 2 }] }, { como: 'empleado' });
    assert.equal((await filaPedido(porAdmin)).usuario_id, await idUsuario('admin'));

    const lista = await api('GET', '/api/pedidos');
    assert.deepEqual(lista.body.map((p) => p.usuario).sort(), [USUARIOS_PRUEBA.admin.nombre, USUARIOS_PRUEBA.empleado.nombre].sort());
  });

  it('cada movimiento de inventario guarda su autor: alta, manual, confirmación y devolución', async () => {
    const producto = await crearProducto('Harina', 10);   // existencia inicial (admin)
    const admin = await idUsuario('admin');
    await api('POST', `/api/inventario/productos/${producto}/movimientos`, { tipo: 'Entrada', cantidad: 5, motivo: 'Compra' });

    const id = await crearPedido(producto, 2, 'empleado');
    const empleado = await idUsuario('empleado');
    assert.equal((await cambiar(id, 'En preparación', 'empleado')).status, 200);   // salida (empleado)
    assert.equal((await cambiar(id, 'Cancelado', 'admin')).status, 200);           // devolución (admin)

    const [movs] = await pool.query('SELECT tipo, motivo, usuario_id FROM movimientos_inventario WHERE producto_id = ? ORDER BY id', [producto]);
    assert.deepEqual(movs.map((m) => [m.tipo, m.motivo, m.usuario_id]), [
      ['Entrada', 'Existencia inicial', admin],
      ['Entrada', 'Compra', admin],
      ['Salida', `Pedido #${id}`, empleado],
      ['Entrada', `Devolución por cancelación del pedido #${id}`, admin]
    ]);

    const historialApi = await api('GET', `/api/inventario/productos/${producto}/movimientos`, undefined, { como: 'empleado' });
    assert.equal(historialApi.status, 200);
    assert.deepEqual(historialApi.body.map((m) => m.usuario), [
      USUARIOS_PRUEBA.admin.nombre, USUARIOS_PRUEBA.empleado.nombre, USUARIOS_PRUEBA.admin.nombre, USUARIOS_PRUEBA.admin.nombre
    ]);
  });

  it('los registros anteriores a la migración quedan sin autor y no se les inventa uno', async () => {
    const producto = await crearProducto('Sal', 10);
    // Pedido y movimiento "antiguos": sin usuario ni historial
    const [r] = await pool.query("INSERT INTO pedidos (cliente, estado, total) VALUES ('Antiguo', 'Pendiente', 0)");
    await pool.query(
      "INSERT INTO movimientos_inventario (producto_id, tipo, cantidad, cantidad_anterior, cantidad_nueva, motivo) VALUES (?, 'Entrada', 1, 10, 11, 'Antiguo')",
      [producto]
    );

    const detalle = await api('GET', `/api/pedidos/${r.insertId}`);
    assert.equal(detalle.body.usuario, null);
    assert.deepEqual(detalle.body.historial, []);

    // Un cambio de estado nuevo sí queda registrado con su autor
    await pool.query("INSERT INTO pedido_detalle (pedido_id, producto_id, cantidad, precio_unitario, subtotal) VALUES (?, ?, 1, 100, 100)", [r.insertId, producto]);
    assert.equal((await cambiar(r.insertId, 'Cancelado')).status, 200);
    assert.deepEqual(await historial(r.insertId), [{ estado_anterior: 'Pendiente', estado_nuevo: 'Cancelado', usuario_id: await idUsuario('admin') }]);
    assert.equal((await filaPedido(r.insertId)).usuario_id, null, 'el autor del pedido antiguo sigue desconocido');

    const [[antiguo]] = await pool.query("SELECT usuario_id FROM movimientos_inventario WHERE motivo = 'Antiguo'");
    assert.equal(antiguo.usuario_id, null);
  });
});

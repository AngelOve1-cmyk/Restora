/*
  Fase 1: pantalla de cocina (GET /api/pedidos/cocina), avance de
  estados con el historial existente, historial en el detalle del
  pedido (también con usuario NULL) y respuesta 400 ante restricciones
  CHECK de MariaDB. Base restora_test.
*/
const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { pool, iniciarServidor, detenerServidor, api, limpiarBase, crearMesas, USUARIOS_PRUEBA } = require('../helpers');
const { responderError, esViolacionCheck } = require('../../utils/errores');

before(iniciarServidor);
after(detenerServidor);

beforeEach(async () => {
  await limpiarBase();
  await crearMesas();
});

async function crearProducto(nombre, cantidad = 20, precio = '100') {
  const r = await api('POST', '/api/inventario/productos', { nombre, precio, cantidad });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.producto.id;
}

async function crearPedido(lineas, extra = {}, como = 'admin') {
  const r = await api('POST', '/api/pedidos', {
    mesa_id: 1, ...extra, productos: lineas.map(([producto_id, cantidad]) => ({ producto_id, cantidad }))
  }, { como });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.pedido.id;
}

const cambiar = (id, estado, como = 'admin') => api('PATCH', `/api/pedidos/${id}/estado`, { estado }, { como });
const cocina = (como = 'admin') => api('GET', '/api/pedidos/cocina', undefined, { como });

// Fija la hora de creación (la columna tiene precisión de segundos)
const fijarCreacion = (id, fecha) => pool.query('UPDATE pedidos SET creado_en = ? WHERE id = ?', [fecha, id]);

describe('GET /api/pedidos/cocina', () => {
  it('exige sesión', async () => {
    const r = await cocina(null);
    assert.equal(r.status, 401);
  });

  it('está disponible para Administrador y Empleado', async () => {
    assert.equal((await cocina('admin')).status, 200);
    assert.equal((await cocina('empleado')).status, 200);
  });

  it('muestra solo los pedidos en curso, del más antiguo al más reciente', async () => {
    const arroz = await crearProducto('Arroz');
    const a = await crearPedido([[arroz, 1]]);
    const b = await crearPedido([[arroz, 1]]);
    const c = await crearPedido([[arroz, 1]]);
    const entregado = await crearPedido([[arroz, 1]]);
    const cancelado = await crearPedido([[arroz, 1]]);

    await fijarCreacion(a, '2026-12-09 12:30:00');
    await fijarCreacion(b, '2026-12-09 12:10:00');
    await fijarCreacion(c, '2026-12-09 12:20:00');
    for (const e of ['En preparación', 'Listo', 'Entregado']) assert.equal((await cambiar(entregado, e)).status, 200);
    assert.equal((await cambiar(cancelado, 'Cancelado')).status, 200);
    assert.equal((await cambiar(c, 'En preparación')).status, 200);

    const r = await cocina();
    assert.equal(r.status, 200);
    assert.ok(!Number.isNaN(new Date(r.body.generado_en).getTime()));
    assert.deepEqual(r.body.pedidos.map((p) => p.id), [b, c, a]);
    assert.deepEqual(r.body.pedidos.map((p) => p.estado), ['Pendiente', 'En preparación', 'Pendiente']);
  });

  it('incluye productos, cantidades, notas, destino, autor y transiciones', async () => {
    const arroz = await crearProducto('Arroz con pollo');
    const jugo = await crearProducto('Jugo de chinola');
    const id = await crearPedido([[arroz, 2], [jugo, 3]], { notas: 'Sin cebolla', cliente: 'Ana' }, 'empleado');

    const [p] = (await cocina()).body.pedidos;
    assert.equal(p.id, id);
    assert.equal(p.mesa_numero, 1);
    assert.equal(p.cliente, 'Ana');
    assert.equal(p.notas, 'Sin cebolla');
    assert.equal(p.usuario, USUARIOS_PRUEBA.empleado.nombre);
    assert.equal(p.articulos, 5);
    assert.deepEqual(p.detalle.map((d) => [d.producto, d.cantidad]), [['Arroz con pollo', 2], ['Jugo de chinola', 3]]);
    assert.deepEqual(p.transiciones_permitidas, ['En preparación', 'Cancelado']);
    // Sin datos económicos: la cocina no los necesita
    assert.equal(p.total, undefined);
  });

  it('estado_desde es la hora del último cambio de estado registrado en el historial', async () => {
    const arroz = await crearProducto('Arroz');
    const id = await crearPedido([[arroz, 1]]);
    assert.equal((await cambiar(id, 'En preparación')).status, 200);
    await pool.query("UPDATE pedido_estados SET creado_en = '2026-12-09 13:05:00' WHERE pedido_id = ? AND estado_nuevo = 'En preparación'", [id]);

    const [p] = (await cocina()).body.pedidos;
    assert.equal(new Date(p.estado_desde).getTime(), new Date(2026, 11, 9, 13, 5, 0).getTime());
  });

  it('sin historial (pedidos anteriores a la migración 004) usa la hora de creación', async () => {
    const arroz = await crearProducto('Arroz');
    const id = await crearPedido([[arroz, 1]]);
    await pool.query('DELETE FROM pedido_estados WHERE pedido_id = ?', [id]);

    const [p] = (await cocina()).body.pedidos;
    assert.equal(p.estado_desde, p.creado_en);
  });

  it('con muchos pedidos no hace una consulta por pedido y devuelve todas las líneas', async () => {
    const arroz = await crearProducto('Arroz', 500);
    const ids = [];
    for (let i = 0; i < 12; i++) ids.push(await crearPedido([[arroz, i + 1]]));
    const { pedidos } = (await cocina()).body;
    assert.equal(pedidos.length, 12);
    assert.deepEqual(pedidos.map((p) => p.detalle[0].cantidad).sort((x, y) => x - y), ids.map((_, i) => i + 1));
  });
});

describe('Avance de estados desde la cocina', () => {
  it('Pendiente -> En preparación -> Listo -> Entregado, con historial, usuario y fecha de entrega', async () => {
    const arroz = await crearProducto('Arroz', 10);
    const id = await crearPedido([[arroz, 4]], {}, 'admin');

    for (const estado of ['En preparación', 'Listo', 'Entregado']) {
      const r = await cambiar(id, estado, 'empleado');
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.equal(r.body.pedido.estado, estado);
    }

    const [[stock]] = await pool.query('SELECT cantidad FROM productos WHERE id = ?', [arroz]);
    assert.equal(stock.cantidad, 6, 'las existencias se descuentan una sola vez');

    const detalle = (await api('GET', `/api/pedidos/${id}`)).body;
    assert.ok(detalle.entregado_en);
    assert.deepEqual(
      detalle.historial.map((h) => [h.estado_anterior, h.estado_nuevo, h.usuario]),
      [
        [null, 'Pendiente', USUARIOS_PRUEBA.admin.nombre],
        ['Pendiente', 'En preparación', USUARIOS_PRUEBA.empleado.nombre],
        ['En preparación', 'Listo', USUARIOS_PRUEBA.empleado.nombre],
        ['Listo', 'Entregado', USUARIOS_PRUEBA.empleado.nombre]
      ]
    );
    for (const h of detalle.historial) assert.ok(!Number.isNaN(new Date(h.creado_en).getTime()));

    // Ya no aparece en cocina
    assert.deepEqual((await cocina()).body.pedidos, []);
  });

  it('respeta las transiciones: no se puede saltar un estado ni repetirlo', async () => {
    const arroz = await crearProducto('Arroz');
    const id = await crearPedido([[arroz, 1]]);

    const salto = await cambiar(id, 'Listo', 'empleado');
    assert.equal(salto.status, 409);
    assert.equal(salto.body.codigo, 'transicion_no_permitida');

    assert.equal((await cambiar(id, 'En preparación', 'empleado')).status, 200);
    const repetido = await cambiar(id, 'En preparación', 'empleado');
    assert.equal(repetido.status, 409);

    const [h] = await pool.query('SELECT COUNT(*) AS n FROM pedido_estados WHERE pedido_id = ?', [id]);
    assert.equal(h[0].n, 2);
  });

  it('dos clics simultáneos en el mismo pedido solo registran una transición', async () => {
    const arroz = await crearProducto('Arroz', 10);
    const id = await crearPedido([[arroz, 3]]);
    const respuestas = await Promise.all([cambiar(id, 'En preparación'), cambiar(id, 'En preparación', 'empleado')]);
    assert.deepEqual(respuestas.map((r) => r.status).sort(), [200, 409]);

    const [[stock]] = await pool.query('SELECT cantidad FROM productos WHERE id = ?', [arroz]);
    assert.equal(stock.cantidad, 7);
    const [[h]] = await pool.query("SELECT COUNT(*) AS n FROM pedido_estados WHERE pedido_id = ? AND estado_nuevo = 'En preparación'", [id]);
    assert.equal(h.n, 1);
  });

  it('sin existencias suficientes no avanza ni deja historial', async () => {
    const arroz = await crearProducto('Arroz', 2);
    const id = await crearPedido([[arroz, 2]]);
    await pool.query('UPDATE productos SET cantidad = 1 WHERE id = ?', [arroz]);

    const r = await cambiar(id, 'En preparación', 'empleado');
    assert.equal(r.status, 409);
    assert.equal(r.body.codigo, 'existencias_insuficientes');
    const [p] = (await cocina()).body.pedidos;
    assert.equal(p.estado, 'Pendiente');
    const [[h]] = await pool.query('SELECT COUNT(*) AS n FROM pedido_estados WHERE pedido_id = ?', [id]);
    assert.equal(h.n, 1);
  });
});

describe('Historial en el detalle del pedido', () => {
  it('muestra los registros cuyo usuario es NULL sin romper la respuesta', async () => {
    const arroz = await crearProducto('Arroz');
    const id = await crearPedido([[arroz, 1]]);
    await pool.query('UPDATE pedido_estados SET usuario_id = NULL WHERE pedido_id = ?', [id]);

    const r = await api('GET', `/api/pedidos/${id}`, undefined, { como: 'empleado' });
    assert.equal(r.status, 200);
    assert.equal(r.body.historial.length, 1);
    assert.equal(r.body.historial[0].usuario_id, null);
    assert.equal(r.body.historial[0].usuario, null);
    assert.equal(r.body.historial[0].estado_nuevo, 'Pendiente');
  });
});

describe('Restricciones CHECK de la base de datos', () => {
  // Respuesta mínima compatible con la de Express
  function respuestaFalsa() {
    return {
      codigo: null, cuerpo: null,
      status(c) { this.codigo = c; return this; },
      json(b) { this.cuerpo = b; return this; }
    };
  }

  async function errorDe(sql, valores) {
    try {
      await pool.query(sql, valores);
    } catch (error) {
      return error;
    }
    throw new Error('La consulta debía fallar');
  }

  it('una restricción CHECK incumplida en MariaDB responde 400, no 500', async () => {
    const error = await errorDe('UPDATE configuracion_restaurante SET itbis_porcentaje = 150 WHERE id = 1');
    assert.ok(esViolacionCheck(error), `${error.code} / ${error.errno} / ${error.sqlState}`);

    const res = respuestaFalsa();
    responderError(res, error, 'Error genérico');
    assert.equal(res.codigo, 400);
    assert.equal(res.cuerpo.mensaje, 'Los datos no cumplen las reglas de la base de datos');
  });

  it('otros errores de la base de datos siguen respondiendo 500', async () => {
    const duplicado = await errorDe("INSERT INTO configuracion_restaurante (id, nombre) VALUES (1, 'Otro')");
    assert.equal(esViolacionCheck(duplicado), false);
    const sintaxis = await errorDe('SELECT * FROM tabla_que_no_existe');
    assert.equal(esViolacionCheck(sintaxis), false);

    const original = console.error;
    console.error = () => {};
    try {
      const res = respuestaFalsa();
      responderError(res, duplicado, 'Error genérico');
      assert.equal(res.codigo, 500);
      assert.equal(res.cuerpo.mensaje, 'Error genérico');
    } finally {
      console.error = original;
    }
  });

  it('el error 4025 de MySQL (otro significado, SQLSTATE HY000) no se confunde con un CHECK', () => {
    assert.equal(esViolacionCheck({ errno: 4025, sqlState: 'HY000', code: 'ER_INNODB_AUTOEXTEND_SIZE_OUT_OF_RANGE' }), false);
    assert.equal(esViolacionCheck({ errno: 3819, sqlState: 'HY000', code: 'ER_CHECK_CONSTRAINT_VIOLATED' }), true);
    assert.equal(esViolacionCheck(null), false);
  });
});

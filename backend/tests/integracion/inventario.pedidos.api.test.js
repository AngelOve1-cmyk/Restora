/*
  Inventario y Pedidos: operaciones principales, reglas de
  existencias, transacciones y concurrencia (base restora_test).
*/
const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { pool, iniciarServidor, detenerServidor, api, limpiarBase, crearMesas } = require('../helpers');

before(iniciarServidor);
after(detenerServidor);

beforeEach(async () => {
  await limpiarBase();
  await crearMesas();
});

async function producto(datos = {}) {
  const r = await api('POST', '/api/inventario/productos', {
    nombre: `Producto ${Math.random().toString(36).slice(2, 8)}`, precio: '100.50', cantidad: 10, stock_minimo: 2, ...datos
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.producto;
}

async function existencias(id) {
  const [[p]] = await pool.query('SELECT cantidad FROM productos WHERE id = ?', [id]);
  return p.cantidad;
}

const estado = (id, nuevo) => api('PATCH', `/api/pedidos/${id}/estado`, { estado: nuevo });

describe('Inventario', () => {
  it('crea categoría y producto; la existencia inicial queda en el historial', async () => {
    const cat = await api('POST', '/api/inventario/categorias', { nombre: 'Bebidas' });
    assert.equal(cat.status, 201);
    const p = await producto({ nombre: 'Refresco', categoria_id: cat.body.categoria.id, cantidad: 24 });
    assert.equal(p.categoria, 'Bebidas');
    assert.equal(p.precio, 100.5);
    assert.equal(p.cantidad, 24);

    const mov = await api('GET', `/api/inventario/productos/${p.id}/movimientos`);
    assert.equal(mov.body.length, 1);
    assert.equal(mov.body[0].tipo, 'Entrada');
    assert.equal(mov.body[0].cantidad_nueva, 24);
  });

  it('valida los datos y rechaza nombres duplicados', async () => {
    let r = await api('POST', '/api/inventario/productos', { nombre: '', precio: '-1', cantidad: 1.5 });
    assert.equal(r.status, 400);
    assert.ok(r.body.errores.nombre && r.body.errores.precio && r.body.errores.cantidad);
    await producto({ nombre: 'Agua' });
    r = await api('POST', '/api/inventario/productos', { nombre: 'Agua', precio: 1 });
    assert.equal(r.status, 409);
    r = await api('POST', '/api/inventario/productos', { nombre: 'X', precio: 1, categoria_id: 999 });
    assert.equal(r.status, 400);
  });

  it('la edición no cambia la cantidad (solo mediante movimientos)', async () => {
    const p = await producto();
    const r = await api('PUT', `/api/inventario/productos/${p.id}`, { nombre: p.nombre, precio: 5, cantidad: 99 });
    assert.equal(r.status, 400);
    const ok = await api('PUT', `/api/inventario/productos/${p.id}`, { nombre: 'Renombrado', precio: '5', stock_minimo: 3 });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.producto.cantidad, 10);
    assert.equal(ok.body.producto.nombre, 'Renombrado');
  });

  it('entradas y salidas; una salida mayor que las existencias se rechaza', async () => {
    const p = await producto({ cantidad: 5, stock_minimo: 3 });
    let r = await api('POST', `/api/inventario/productos/${p.id}/movimientos`, { tipo: 'Salida', cantidad: 6 });
    assert.equal(r.status, 409);
    r = await api('POST', `/api/inventario/productos/${p.id}/movimientos`, { tipo: 'Salida', cantidad: 3, motivo: 'Merma' });
    assert.equal(r.status, 201);
    assert.equal(r.body.producto.cantidad, 2);
    assert.equal(r.body.producto.bajo_stock, true);

    const alertas = await api('GET', '/api/inventario/alertas');
    assert.deepEqual(alertas.body.map((a) => a.id), [p.id]);

    r = await api('POST', `/api/inventario/productos/${p.id}/movimientos`, { tipo: 'Entrada', cantidad: 10 });
    assert.equal(r.body.producto.cantidad, 12);
    const hist = await api('GET', `/api/inventario/movimientos?producto_id=${p.id}`);
    assert.equal(hist.body.length, 3);
  });

  it('búsqueda y filtros', async () => {
    const cat = (await api('POST', '/api/inventario/categorias', { nombre: 'Postres' })).body.categoria;
    await producto({ nombre: 'Flan casero', categoria_id: cat.id });
    await producto({ nombre: 'Café', cantidad: 0 });
    assert.equal((await api('GET', '/api/inventario/productos?q=flan')).body.length, 1);
    assert.equal((await api('GET', `/api/inventario/productos?categoria_id=${cat.id}`)).body.length, 1);
    assert.equal((await api('GET', '/api/inventario/productos?bajo_stock=1')).body[0].nombre, 'Café');
  });

  it('solo elimina productos que no están en pedidos; categoría con productos tampoco', async () => {
    const cat = (await api('POST', '/api/inventario/categorias', { nombre: 'Platos' })).body.categoria;
    const libre = await producto({ categoria_id: cat.id });
    const usado = await producto();
    await api('POST', '/api/pedidos', { mesa_id: 1, productos: [{ producto_id: usado.id, cantidad: 1 }] });

    assert.equal((await api('DELETE', `/api/inventario/categorias/${cat.id}`)).status, 409);
    assert.equal((await api('DELETE', `/api/inventario/productos/${usado.id}`)).status, 409);
    assert.equal((await api('DELETE', `/api/inventario/productos/${libre.id}`)).status, 200);
    assert.equal((await api('DELETE', `/api/inventario/categorias/${cat.id}`)).status, 200);
  });
});

describe('Pedidos', () => {
  it('crea un pedido, calcula subtotales y total sin descontar existencias', async () => {
    const a = await producto({ precio: '12.50', cantidad: 10 });
    const b = await producto({ precio: '3.10', cantidad: 10 });
    const r = await api('POST', '/api/pedidos', {
      mesa_id: 2, notas: 'Sin hielo',
      productos: [{ producto_id: a.id, cantidad: 2 }, { producto_id: b.id, cantidad: 3 }, { producto_id: a.id, cantidad: 1 }]
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.pedido.estado, 'Pendiente');
    assert.equal(r.body.pedido.total, 46.8);           // 3 x 12.50 + 3 x 3.10
    assert.equal(r.body.pedido.detalle.length, 2);
    assert.equal(r.body.pedido.mesa_numero, 2);
    assert.equal(await existencias(a.id), 10);
  });

  it('valida mesa/cliente, productos y disponibilidad', async () => {
    const p = await producto({ cantidad: 2 });
    let r = await api('POST', '/api/pedidos', { productos: [{ producto_id: p.id, cantidad: 1 }] });
    assert.equal(r.status, 400);
    r = await api('POST', '/api/pedidos', { mesa_id: 99, productos: [{ producto_id: p.id, cantidad: 1 }] });
    assert.equal(r.status, 400);
    r = await api('POST', '/api/pedidos', { cliente: 'Juan', productos: [] });
    assert.equal(r.status, 400);
    r = await api('POST', '/api/pedidos', { cliente: 'Juan', productos: [{ producto_id: p.id, cantidad: 3 }] });
    assert.equal(r.status, 409);
    assert.equal(r.body.codigo, 'existencias_insuficientes');
    await api('PUT', `/api/inventario/productos/${p.id}`, { nombre: p.nombre, precio: 1, activo: false });
    r = await api('POST', '/api/pedidos', { cliente: 'Juan', productos: [{ producto_id: p.id, cantidad: 1 }] });
    assert.equal(r.status, 400);
  });

  it('confirmar descuenta, cancelar devuelve, y no se descuenta dos veces', async () => {
    const p = await producto({ cantidad: 10 });
    const { body } = await api('POST', '/api/pedidos', { cliente: 'Para llevar', productos: [{ producto_id: p.id, cantidad: 4 }] });
    const id = body.pedido.id;

    assert.equal((await estado(id, 'Entregado')).status, 409);           // salto no permitido
    assert.equal((await estado(id, 'En preparación')).status, 200);
    assert.equal(await existencias(p.id), 6);
    assert.equal((await estado(id, 'En preparación')).status, 409);      // repetido
    assert.equal(await existencias(p.id), 6);

    const edit = await api('PUT', `/api/pedidos/${id}`, { cliente: 'X', productos: [{ producto_id: p.id, cantidad: 1 }] });
    assert.equal(edit.status, 409);                                       // ya no es editable

    assert.equal((await estado(id, 'Cancelado')).status, 200);
    assert.equal(await existencias(p.id), 10);
    assert.equal((await estado(id, 'Pendiente')).status, 409);           // estado final

    const [movs] = await pool.query('SELECT tipo, cantidad FROM movimientos_inventario WHERE pedido_id = ? ORDER BY id', [id]);
    assert.deepEqual(movs.map((m) => `${m.tipo}:${m.cantidad}`), ['Salida:4', 'Entrada:4']);
  });

  it('flujo completo hasta Entregado; la edición en Pendiente recalcula el total', async () => {
    const p = await producto({ precio: 2, cantidad: 10 });
    const { body } = await api('POST', '/api/pedidos', { mesa_id: 1, productos: [{ producto_id: p.id, cantidad: 1 }] });
    const id = body.pedido.id;
    const edit = await api('PUT', `/api/pedidos/${id}`, { mesa_id: 4, productos: [{ producto_id: p.id, cantidad: 5 }] });
    assert.equal(edit.status, 200);
    assert.equal(edit.body.pedido.total, 10);
    assert.equal(edit.body.pedido.mesa_id, 4);
    for (const e of ['En preparación', 'Listo', 'Entregado']) assert.equal((await estado(id, e)).status, 200);
    assert.equal(await existencias(p.id), 5);
    assert.equal((await estado(id, 'Cancelado')).status, 409);
  });

  it('si falta un producto al confirmar, no se descuenta ninguno (todo o nada)', async () => {
    const a = await producto({ cantidad: 10 });
    const b = await producto({ cantidad: 3 });
    const { body } = await api('POST', '/api/pedidos', { mesa_id: 1, productos: [{ producto_id: a.id, cantidad: 5 }, { producto_id: b.id, cantidad: 3 }] });
    await api('POST', `/api/inventario/productos/${b.id}/movimientos`, { tipo: 'Salida', cantidad: 2 });
    const r = await estado(body.pedido.id, 'En preparación');
    assert.equal(r.status, 409);
    assert.equal(await existencias(a.id), 10);
    assert.equal(await existencias(b.id), 1);
    const [[pe]] = await pool.query('SELECT estado, existencias_descontadas FROM pedidos WHERE id = ?', [body.pedido.id]);
    assert.deepEqual({ ...pe }, { estado: 'Pendiente', existencias_descontadas: 0 });
  });

  it('el precio del pedido no cambia si después cambia el precio del producto', async () => {
    const p = await producto({ precio: 10 });
    const { body } = await api('POST', '/api/pedidos', { mesa_id: 1, productos: [{ producto_id: p.id, cantidad: 2 }] });
    await api('PUT', `/api/inventario/productos/${p.id}`, { nombre: p.nombre, precio: 50 });
    const r = await api('GET', `/api/pedidos/${body.pedido.id}`);
    assert.equal(r.body.total, 20);
  });

  it('filtros del listado', async () => {
    const p = await producto();
    await api('POST', '/api/pedidos', { mesa_id: 3, productos: [{ producto_id: p.id, cantidad: 1 }] });
    await api('POST', '/api/pedidos', { cliente: 'Lucía', productos: [{ producto_id: p.id, cantidad: 1 }] });
    assert.equal((await api('GET', '/api/pedidos?mesa_id=3')).body.length, 1);
    assert.equal((await api('GET', '/api/pedidos?q=luc')).body.length, 1);
    assert.equal((await api('GET', '/api/pedidos?estado=activos')).body.length, 2);
    assert.equal((await api('GET', '/api/pedidos?estado=Listo')).body.length, 0);
  });
});

describe('Concurrencia', () => {
  it('dos pedidos que compiten por las mismas existencias: solo uno se confirma', async () => {
    const p = await producto({ cantidad: 5 });
    const ids = [];
    for (let i = 0; i < 2; i++) {
      ids.push((await api('POST', '/api/pedidos', { mesa_id: 1, productos: [{ producto_id: p.id, cantidad: 3 }] })).body.pedido.id);
    }
    const res = await Promise.all(ids.map((id) => estado(id, 'En preparación')));
    assert.deepEqual(res.map((r) => r.status).sort(), [200, 409]);
    assert.equal(await existencias(p.id), 2);
  });

  it('confirmar el mismo pedido varias veces a la vez descuenta una sola vez', async () => {
    const p = await producto({ cantidad: 10 });
    const { body } = await api('POST', '/api/pedidos', { mesa_id: 1, productos: [{ producto_id: p.id, cantidad: 2 }] });
    const res = await Promise.all(Array.from({ length: 5 }, () => estado(body.pedido.id, 'En preparación')));
    assert.equal(res.filter((r) => r.status === 200).length, 1);
    assert.equal(await existencias(p.id), 8);
  });

  it('salidas simultáneas nunca dejan existencias negativas', async () => {
    const p = await producto({ cantidad: 10 });
    const res = await Promise.all(Array.from({ length: 6 }, () =>
      api('POST', `/api/inventario/productos/${p.id}/movimientos`, { tipo: 'Salida', cantidad: 3 })));
    assert.equal(res.filter((r) => r.status === 201).length, 3);
    assert.equal(await existencias(p.id), 1);
    const [[{ n }]] = await pool.query('SELECT COUNT(*) AS n FROM movimientos_inventario WHERE producto_id = ?', [p.id]);
    assert.equal(n, 4);   // entrada inicial + 3 salidas
  });
});

describe('Integración con otros módulos', () => {
  it('no se puede borrar una mesa con pedidos; el dashboard resume los datos', async () => {
    const p = await producto({ cantidad: 1, stock_minimo: 1 });
    await api('POST', '/api/pedidos', { mesa_id: 5, productos: [{ producto_id: p.id, cantidad: 1 }] });
    assert.equal((await api('DELETE', '/api/mesas/5')).status, 409);

    const d = await api('GET', '/api/dashboard/resumen');
    assert.equal(d.status, 200);
    assert.equal(d.body.pedidos_hoy, 1);
    assert.equal(d.body.mesas_ocupadas, 1);
    assert.equal(d.body.alertas_inventario.length, 1);
    assert.ok(d.body.actividad.length >= 2);
  });
});

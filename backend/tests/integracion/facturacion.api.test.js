/*
  Fase 3: facturación interna. Base restora_test.
  - emisión individual y por cuenta de mesa (varios pedidos);
  - un pedido no se factura dos veces (también con peticiones simultáneas);
  - numeración secuencial sin huecos, también con emisiones simultáneas
    y tras un fallo a mitad de la transacción;
  - atomicidad: si algo falla no queda nada (ni factura, ni líneas,
    ni pedidos marcados, ni número consumido);
  - impuestos según la configuración del restaurante;
  - copia fija: cambiar precios o configuración no altera la factura;
  - anulación (solo Administrador), permisos y validaciones.
*/
const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { pool, iniciarServidor, detenerServidor, api, limpiarBase, crearMesas, USUARIOS_PRUEBA } = require('../helpers');
const { esViolacionCheck } = require('../../utils/errores');

before(iniciarServidor);
after(detenerServidor);

beforeEach(async () => {
  await limpiarBase();
  await crearMesas();
});

async function crearProducto(nombre, precio = '100', cantidad = 500) {
  const r = await api('POST', '/api/inventario/productos', { nombre, precio, cantidad });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.producto.id;
}

// Crea un pedido y lo lleva hasta Entregado (o hasta el estado indicado)
async function pedido(lineas, { mesa = 1, cliente, hasta = 'Entregado' } = {}) {
  const r = await api('POST', '/api/pedidos', {
    mesa_id: mesa, cliente, productos: lineas.map(([producto_id, cantidad]) => ({ producto_id, cantidad }))
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const id = r.body.pedido.id;
  for (const estado of ['En preparación', 'Listo', 'Entregado']) {
    if (['Pendiente', 'En preparación', 'Listo', 'Entregado'].indexOf(hasta) < ['Pendiente', 'En preparación', 'Listo', 'Entregado'].indexOf(estado)) break;
    const c = await api('PATCH', `/api/pedidos/${id}/estado`, { estado });
    assert.equal(c.status, 200, JSON.stringify(c.body));
  }
  return id;
}

const emitir = (pedido_ids, extra = {}, como = 'admin') =>
  api('POST', '/api/facturas', { pedido_ids, metodo_pago: 'Efectivo', ...extra }, { como });

async function conteos() {
  const [[f]] = await pool.query('SELECT COUNT(*) AS n FROM facturas');
  const [[d]] = await pool.query('SELECT COUNT(*) AS n FROM factura_detalle');
  const [[p]] = await pool.query('SELECT COUNT(*) AS n FROM factura_pedidos');
  const [[s]] = await pool.query("SELECT siguiente FROM secuencias WHERE nombre = 'factura'");
  return { facturas: f.n, lineas: d.n, pedidos: p.n, siguiente: s.siguiente };
}

const VACIO = { facturas: 0, lineas: 0, pedidos: 0, siguiente: 1 };

async function configurar(cambios) {
  const actual = (await api('GET', '/api/configuracion')).body;
  const r = await api('PUT', '/api/configuracion', {
    nombre: actual.nombre, rnc: actual.rnc, direccion: actual.direccion, telefono: actual.telefono, moneda: actual.moneda,
    itbis_porcentaje: actual.itbis_porcentaje, servicio_porcentaje: actual.servicio_porcentaje,
    precios_incluyen_impuestos: actual.precios_incluyen_impuestos, pie_documentos: actual.pie_documentos, ...cambios
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
}

// Silencia console.error en las pruebas que provocan un 500 a propósito
async function sinLog(fn) {
  const original = console.error;
  console.error = () => {};
  try { return await fn(); } finally { console.error = original; }
}

describe('Acceso y permisos', () => {
  it('sin sesión: 401 en todas las rutas', async () => {
    for (const [m, ruta] of [['GET', '/api/facturas'], ['GET', '/api/facturas/facturables'], ['GET', '/api/facturas/1'],
      ['POST', '/api/facturas'], ['POST', '/api/facturas/vista-previa'], ['POST', '/api/facturas/1/anular']]) {
      const r = await api(m, ruta, m === 'POST' ? {} : undefined, { como: null });
      assert.equal(r.status, 401, `${m} ${ruta}`);
    }
  });

  it('el Empleado consulta y emite; solo el Administrador anula', async () => {
    const arroz = await crearProducto('Arroz');
    const id = await pedido([[arroz, 1]]);
    const r = await emitir([id], {}, 'empleado');
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.factura.usuario, USUARIOS_PRUEBA.empleado.nombre);
    assert.equal((await api('GET', '/api/facturas', undefined, { como: 'empleado' })).status, 200);

    const anular = await api('POST', `/api/facturas/${r.body.factura.id}/anular`, { motivo: 'Error de prueba' }, { como: 'empleado' });
    assert.equal(anular.status, 403);
    const [[f]] = await pool.query('SELECT estado FROM facturas WHERE id = ?', [r.body.factura.id]);
    assert.equal(f.estado, 'Emitida');
  });
});

describe('Emisión', () => {
  it('factura un pedido individual con copia fija de líneas, emisor y configuración', async () => {
    const arroz = await crearProducto('Arroz con pollo', '350');
    const jugo = await crearProducto('Jugo de chinola', '120.50');
    const id = await pedido([[arroz, 2], [jugo, 3]], { mesa: 2, cliente: 'Ana Pérez' });

    const r = await emitir([id], { cliente_rnc: '001-1234567-8', metodo_pago: 'Tarjeta' }, 'empleado');
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const f = r.body.factura;
    assert.equal(r.body.mensaje, 'Factura F-000001 emitida correctamente');
    assert.equal(f.numero, 1);
    assert.equal(f.numero_formateado, 'F-000001');
    assert.equal(f.estado, 'Emitida');
    assert.equal(f.mesa_numero, 2);
    assert.equal(f.cliente_nombre, 'Ana Pérez', 'sin nombre, se usa el cliente del pedido');
    assert.equal(f.cliente_rnc, '00112345678');
    assert.equal(f.metodo_pago, 'Tarjeta');
    assert.deepEqual(f.emisor, { nombre: 'RESTORA', rnc: null, direccion: null, telefono: null, pie_documentos: null });
    assert.equal(f.moneda, 'RD$');
    assert.deepEqual([f.itbis_porcentaje, f.servicio_porcentaje, f.precios_incluyen_impuestos], [0, 0, true]);
    assert.deepEqual(f.detalle.map((d) => [d.descripcion, d.cantidad, d.precio_unitario, d.subtotal]), [
      ['Arroz con pollo', 2, 350, 700], ['Jugo de chinola', 3, 120.5, 361.5]
    ]);
    assert.deepEqual([f.subtotal, f.itbis, f.servicio, f.total], [1061.5, 0, 0, 1061.5]);
    assert.deepEqual(f.pedidos.map((p) => p.id), [id]);
    assert.equal(f.leyenda, 'Documento interno · no válido como comprobante fiscal');

    // El pedido queda facturado y sale de "pendientes de facturar"
    const p = (await api('GET', `/api/pedidos/${id}`)).body;
    assert.deepEqual(p.factura, { id: f.id, numero: 1, numero_formateado: 'F-000001' });
    assert.deepEqual((await api('GET', '/api/facturas/facturables')).body, []);
  });

  it('agrupa varios pedidos de la misma mesa y une las líneas del mismo producto y precio', async () => {
    const arroz = await crearProducto('Arroz', '200');
    const jugo = await crearProducto('Jugo', '80');
    const a = await pedido([[arroz, 1], [jugo, 2]], { mesa: 3 });
    const b = await pedido([[arroz, 2]], { mesa: 3 });

    const r = await emitir([b, a]);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const f = r.body.factura;
    assert.deepEqual(f.pedidos.map((p) => p.id), [a, b]);
    assert.equal(f.num_pedidos, 2);
    assert.deepEqual(f.detalle.map((d) => [d.descripcion, d.cantidad, d.subtotal]), [['Arroz', 3, 600], ['Jugo', 2, 160]]);
    assert.equal(f.total, 760);
    const [[{ suma }]] = await pool.query('SELECT SUM(total) AS suma FROM pedidos WHERE id IN (?, ?)', [a, b]);
    assert.equal(Number(suma), f.total, 'el total coincide con el de los pedidos');
  });

  it('el mismo producto con precios distintos (cambió entre pedidos) va en líneas separadas', async () => {
    const arroz = await crearProducto('Arroz', '200');
    const a = await pedido([[arroz, 1]], { mesa: 1 });
    assert.equal((await api('PUT', `/api/inventario/productos/${arroz}`, { nombre: 'Arroz', precio: '250' })).status, 200);
    const b = await pedido([[arroz, 1]], { mesa: 1 });
    const f = (await emitir([a, b])).body.factura;
    assert.deepEqual(f.detalle.map((d) => [d.cantidad, d.precio_unitario]), [[1, 200], [1, 250]]);
    assert.equal(f.total, 450);
  });

  it('no agrupa pedidos de mesas distintas ni pedidos sin mesa', async () => {
    const arroz = await crearProducto('Arroz');
    const m1 = await pedido([[arroz, 1]], { mesa: 1 });
    const m2 = await pedido([[arroz, 1]], { mesa: 2 });
    const s1 = await pedido([[arroz, 1]], { mesa: null, cliente: 'Para llevar' });
    const s2 = await pedido([[arroz, 1]], { mesa: null, cliente: 'Otro' });

    for (const ids of [[m1, m2], [m1, s1], [s1, s2]]) {
      const r = await emitir(ids);
      assert.equal(r.status, 400, JSON.stringify(ids));
      assert.equal(r.body.codigo, 'mesas_distintas');
    }
    assert.deepEqual(await conteos(), VACIO);
    // Un pedido sin mesa sí se factura solo
    assert.equal((await emitir([s1])).status, 201);
  });

  it('solo factura pedidos Entregados y existentes', async () => {
    const arroz = await crearProducto('Arroz');
    const listo = await pedido([[arroz, 1]], { hasta: 'Listo' });
    const entregado = await pedido([[arroz, 1]]);

    const r = await emitir([entregado, listo]);
    assert.equal(r.status, 409);
    assert.equal(r.body.codigo, 'pedido_no_facturable');
    assert.deepEqual(r.body.pedidos, [listo]);

    const cancelado = await pedido([[arroz, 1]], { hasta: 'Pendiente' });
    assert.equal((await api('PATCH', `/api/pedidos/${cancelado}/estado`, { estado: 'Cancelado' })).status, 200);
    assert.equal((await emitir([cancelado])).body.codigo, 'pedido_no_facturable');

    const inexistente = await emitir([entregado, 9999]);
    assert.equal(inexistente.status, 404);
    assert.deepEqual(inexistente.body.pedidos, [9999]);
    assert.deepEqual(await conteos(), VACIO);
  });

  it('un pedido no se factura dos veces, ni solo ni dentro de una cuenta', async () => {
    const arroz = await crearProducto('Arroz');
    const a = await pedido([[arroz, 1]], { mesa: 4 });
    const b = await pedido([[arroz, 1]], { mesa: 4 });
    assert.equal((await emitir([a])).status, 201);

    for (const ids of [[a], [a, b]]) {
      const r = await emitir(ids);
      assert.equal(r.status, 409);
      assert.equal(r.body.codigo, 'pedido_ya_facturado');
      assert.deepEqual(r.body.facturados.map((x) => [x.pedido_id, x.numero]), [[a, 'F-000001']]);
    }
    assert.deepEqual(await conteos(), { facturas: 1, lineas: 1, pedidos: 1, siguiente: 2 });
    // b sigue pendiente y se factura con el número siguiente
    assert.equal((await emitir([b])).body.factura.numero, 2);
  });

  it('valida la petición', async () => {
    const arroz = await crearProducto('Arroz');
    const id = await pedido([[arroz, 1]]);
    const casos = [
      [{ pedido_ids: [] }, 'pedido_ids'],
      [{ pedido_ids: 'x' }, 'pedido_ids'],
      [{ pedido_ids: [id, id] }, 'pedido_ids'],
      [{ pedido_ids: [0] }, 'pedido_ids'],
      [{ pedido_ids: [{}] }, 'pedido_ids'],
      [{ pedido_ids: Array.from({ length: 51 }, (_, i) => i + 1) }, 'pedido_ids'],
      [{ pedido_ids: [id], metodo_pago: 'Bitcoin' }, 'metodo_pago'],
      [{ pedido_ids: [id], metodo_pago: undefined }, 'metodo_pago'],
      [{ pedido_ids: [id], cliente_rnc: '123' }, 'cliente_rnc'],
      [{ pedido_ids: [id], cliente_nombre: 'x'.repeat(101) }, 'cliente_nombre']
    ];
    for (const [cuerpo, campo] of casos) {
      const r = await api('POST', '/api/facturas', { metodo_pago: 'Efectivo', ...cuerpo });
      assert.equal(r.status, 400, JSON.stringify(cuerpo));
      assert.ok(r.body.errores?.[campo], `${campo}: ${JSON.stringify(r.body)}`);
    }
    assert.equal((await api('POST', '/api/facturas', '[1,2]')).status, 400);
    assert.deepEqual(await conteos(), VACIO);
  });
});

describe('Impuestos según la configuración del restaurante', () => {
  it('precios sin impuestos: ITBIS 18 % y servicio 10 % se añaden', async () => {
    await configurar({ itbis_porcentaje: 18, servicio_porcentaje: 10, precios_incluyen_impuestos: false });
    const plato = await crearProducto('Plato', '1000');
    const f = (await emitir([await pedido([[plato, 1]])])).body.factura;
    assert.deepEqual([f.subtotal, f.itbis, f.servicio, f.total], [1000, 180, 100, 1280]);
    assert.deepEqual([f.itbis_porcentaje, f.servicio_porcentaje, f.precios_incluyen_impuestos], [18, 10, false]);
  });

  it('precios con impuestos incluidos: el total no cambia y se desglosa', async () => {
    await configurar({ itbis_porcentaje: 18, servicio_porcentaje: 10, precios_incluyen_impuestos: true });
    const plato = await crearProducto('Plato', '1000');
    const f = (await emitir([await pedido([[plato, 1]])])).body.factura;
    assert.deepEqual([f.subtotal, f.itbis, f.servicio, f.total], [781.24, 140.63, 78.13, 1000]);
  });

  it('la vista previa calcula lo mismo sin guardar nada', async () => {
    await configurar({ itbis_porcentaje: 18, servicio_porcentaje: 0, precios_incluyen_impuestos: false });
    const plato = await crearProducto('Plato', '50');
    const id = await pedido([[plato, 3]], { cliente: 'Luis' });
    const v = await api('POST', '/api/facturas/vista-previa', { pedido_ids: [id] }, { como: 'empleado' });
    assert.equal(v.status, 200, JSON.stringify(v.body));
    assert.deepEqual([v.body.subtotal, v.body.itbis, v.body.servicio, v.body.total], [150, 27, 0, 177]);
    assert.equal(v.body.cliente_sugerido, 'Luis');
    assert.deepEqual(await conteos(), VACIO);
    const f = (await emitir([id])).body.factura;
    assert.equal(f.total, v.body.total);
  });
});

describe('Copia fija (fotografía histórica)', () => {
  it('cambiar productos, mesa o configuración después no altera la factura', async () => {
    const arroz = await crearProducto('Arroz', '300');
    const id = await pedido([[arroz, 2]], { mesa: 5 });
    const antes = (await emitir([id])).body.factura;

    assert.equal((await api('PUT', `/api/inventario/productos/${arroz}`, { nombre: 'Arroz especial', precio: '999' })).status, 200);
    await configurar({ nombre: 'Otro nombre', moneda: 'US$', itbis_porcentaje: 18, servicio_porcentaje: 10, precios_incluyen_impuestos: false });
    await pool.query('UPDATE mesas SET numero = 99 WHERE id = 5');

    const despues = (await api('GET', `/api/facturas/${antes.id}`)).body;
    assert.deepEqual(despues.detalle, antes.detalle);
    assert.deepEqual(despues.emisor, antes.emisor);
    assert.deepEqual(
      [despues.moneda, despues.itbis_porcentaje, despues.total, despues.mesa_numero],
      ['RD$', 0, 600, antes.mesa_numero]
    );
  });
});

describe('Numeración y transacciones', () => {
  it('emisiones simultáneas reciben números consecutivos, sin huecos ni repeticiones', async () => {
    const arroz = await crearProducto('Arroz');
    const ids = [];
    for (let i = 0; i < 10; i++) ids.push(await pedido([[arroz, 1]], { mesa: (i % 5) + 1 }));

    const respuestas = await Promise.all(ids.map((id, i) => emitir([id], {}, i % 2 ? 'empleado' : 'admin')));
    assert.deepEqual(respuestas.map((r) => r.status), Array(10).fill(201));
    assert.deepEqual(respuestas.map((r) => r.body.factura.numero).sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    assert.equal((await conteos()).siguiente, 11);
  });

  it('dos emisiones simultáneas del mismo pedido: una factura y un 409', async () => {
    const arroz = await crearProducto('Arroz');
    const a = await pedido([[arroz, 1]], { mesa: 2 });
    const b = await pedido([[arroz, 1]], { mesa: 2 });
    const respuestas = await Promise.all([emitir([a]), emitir([a, b], {}, 'empleado'), emitir([a])]);
    assert.deepEqual(respuestas.map((r) => r.status).sort(), [201, 409, 409]);
    const c = await conteos();
    assert.equal(c.facturas, 1);
    assert.equal(c.siguiente, 2);
    const [[{ n }]] = await pool.query('SELECT COUNT(*) AS n FROM factura_pedidos WHERE pedido_id = ? AND vigente = 1', [a]);
    assert.equal(n, 1);
  });

  it('un fallo a mitad de la emisión no deja factura, líneas, pedidos marcados ni número consumido', async () => {
    const arroz = await crearProducto('Arroz');
    const a = await pedido([[arroz, 1]], { mesa: 1 });
    const b = await pedido([[arroz, 2]], { mesa: 1 });

    // Fallo real de la base de datos al vincular el SEGUNDO pedido, después
    // de insertar la factura y sus líneas (y de tomar el número)
    await pool.query('DROP TRIGGER IF EXISTS trg_prueba_fallo_factura');
    await pool.query(`CREATE TRIGGER trg_prueba_fallo_factura BEFORE INSERT ON factura_pedidos FOR EACH ROW
      BEGIN IF NEW.pedido_id = ${b} THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Fallo simulado'; END IF; END`);
    try {
      const r = await sinLog(() => emitir([a, b]));
      assert.equal(r.status, 500);
      assert.equal(r.body.mensaje, 'Error al emitir la factura');
      assert.deepEqual(await conteos(), VACIO);
      const pendientes = (await api('GET', '/api/facturas/facturables')).body.map((p) => p.id);
      assert.deepEqual(pendientes, [a, b]);
    } finally {
      await pool.query('DROP TRIGGER IF EXISTS trg_prueba_fallo_factura');
    }

    // Sin el fallo, la factura sale con el número 1 (no hay hueco)
    const r = await emitir([a, b]);
    assert.equal(r.status, 201);
    assert.equal(r.body.factura.numero, 1);
  });

  it('la base de datos rechaza importes que no cuadran (restricción CHECK)', async () => {
    await api('GET', '/api/facturas'); // crea el usuario de pruebas
    const [[u]] = await pool.query('SELECT id FROM usuarios LIMIT 1');
    let error = null;
    try {
      await pool.query(
        `INSERT INTO facturas (numero, metodo_pago, emisor_nombre, moneda, itbis_porcentaje, servicio_porcentaje,
                               precios_incluyen_impuestos, subtotal, itbis, servicio, total, usuario_id)
         VALUES (1, 'Efectivo', 'X', 'RD$', 0, 0, 1, 100, 0, 0, 90, ?)`, [u.id]
      );
    } catch (e) { error = e; }
    assert.ok(error && esViolacionCheck(error), String(error?.message));
  });
});

describe('Anulación', () => {
  it('anula sin borrar, libera los pedidos y permite volver a facturarlos con otro número', async () => {
    const arroz = await crearProducto('Arroz', '150');
    const a = await pedido([[arroz, 1]], { mesa: 1 });
    const b = await pedido([[arroz, 1]], { mesa: 1 });
    const original = (await emitir([a, b])).body.factura;

    const sinMotivo = await api('POST', `/api/facturas/${original.id}/anular`, { motivo: '  ' });
    assert.equal(sinMotivo.status, 400);
    assert.ok(sinMotivo.body.errores.motivo);

    const r = await api('POST', `/api/facturas/${original.id}/anular`, { motivo: 'Cliente pidió separar la cuenta' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const anulada = r.body.factura;
    assert.equal(anulada.estado, 'Anulada');
    assert.equal(anulada.motivo_anulacion, 'Cliente pidió separar la cuenta');
    assert.equal(anulada.anulada_por.nombre, USUARIOS_PRUEBA.admin.nombre);
    assert.ok(anulada.anulada_en);
    assert.deepEqual(anulada.detalle, original.detalle, 'las líneas se conservan');
    assert.deepEqual(anulada.pedidos.map((p) => p.id), [a, b], 'el vínculo histórico se conserva');

    const repetir = await api('POST', `/api/facturas/${original.id}/anular`, { motivo: 'Otra vez' });
    assert.equal(repetir.status, 409);
    assert.equal(repetir.body.codigo, 'factura_anulada');

    assert.deepEqual((await api('GET', '/api/facturas/facturables')).body.map((p) => p.id), [a, b]);
    assert.equal((await api('GET', `/api/pedidos/${a}`)).body.factura, null);

    // Se factura por separado: números 2 y 3
    assert.equal((await emitir([a])).body.factura.numero, 2);
    assert.equal((await emitir([b])).body.factura.numero, 3);
    assert.deepEqual(await conteos(), { facturas: 3, lineas: 3, pedidos: 4, siguiente: 4 });
    assert.equal((await api('GET', `/api/pedidos/${a}`)).body.factura.numero_formateado, 'F-000002');
  });

  it('404 para facturas inexistentes', async () => {
    assert.equal((await api('GET', '/api/facturas/999')).status, 404);
    assert.equal((await api('GET', '/api/facturas/abc')).status, 404);
    assert.equal((await api('POST', '/api/facturas/999/anular', { motivo: 'No existe' })).status, 404);
  });
});

describe('Listado y búsqueda', () => {
  it('filtra por número, cliente, estado y fechas', async () => {
    const arroz = await crearProducto('Arroz');
    const f1 = (await emitir([await pedido([[arroz, 1]], { mesa: 1, cliente: 'María Gómez' })])).body.factura;
    const f2 = (await emitir([await pedido([[arroz, 1]], { mesa: 2, cliente: 'Pedro' })])).body.factura;
    await api('POST', `/api/facturas/${f1.id}/anular`, { motivo: 'Prueba de listado' });

    const buscar = async (q) => (await api('GET', `/api/facturas?${q}`)).body.map((f) => f.numero);
    assert.deepEqual(await buscar(''), [2, 1], 'de la más reciente a la más antigua');
    assert.deepEqual(await buscar('q=F-000002'), [2]);
    assert.deepEqual(await buscar('q=1'), [1]);
    assert.deepEqual(await buscar('q=mar%C3%ADa'), [1]);
    assert.deepEqual(await buscar('estado=Anulada'), [1]);
    assert.deepEqual(await buscar('estado=Emitida'), [2]);
    const hoy = new Date();
    const fecha = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-${String(hoy.getDate()).padStart(2, '0')}`;
    assert.deepEqual(await buscar(`desde=${fecha}&hasta=${fecha}`), [2, 1]);
    assert.deepEqual(await buscar('desde=2000-01-01&hasta=2000-01-02'), []);

    for (const q of ['estado=Otra', 'desde=ayer', 'desde=2026-12-10&hasta=2026-12-01', `q=${'x'.repeat(101)}`]) {
      assert.equal((await api('GET', `/api/facturas?${q}`)).status, 400, q);
    }
    assert.equal(f2.numero_formateado, 'F-000002');
  });

  it('pendientes de facturar: solo Entregados sin factura vigente, agrupables por mesa', async () => {
    const arroz = await crearProducto('Arroz');
    const sinMesa = await pedido([[arroz, 1]], { mesa: null, cliente: 'Para llevar' });
    const m2 = await pedido([[arroz, 2]], { mesa: 2 });
    const m1 = await pedido([[arroz, 1]], { mesa: 1 });
    await pedido([[arroz, 1]], { mesa: 1, hasta: 'Listo' });
    const facturado = await pedido([[arroz, 1]], { mesa: 3 });
    await emitir([facturado]);

    const lista = (await api('GET', '/api/facturas/facturables', undefined, { como: 'empleado' })).body;
    assert.deepEqual(lista.map((p) => [p.id, p.mesa_numero]), [[m1, 1], [m2, 2], [sinMesa, null]]);
    assert.equal(lista[1].articulos, 2);
    assert.equal(typeof lista[0].total, 'number');
  });
});

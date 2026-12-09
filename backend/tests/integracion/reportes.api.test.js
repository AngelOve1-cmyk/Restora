/*
  Reportes: cálculos con datos conocidos, filtros de fecha,
  pedidos cancelados y permisos (base restora_test).

  Los pedidos se insertan directamente con fechas fijas en marzo
  de 2026 para conocer de antemano cada resultado.

  Fecha de venta (migración 004): entregado_en. Los pedidos
  entregados se insertan con entregado_en = actualizado_en, igual
  que el relleno de la migración, y TODOS los resultados esperados
  son los mismos que antes de la migración: los reportes históricos
  no cambian.
*/
const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { pool, iniciarServidor, detenerServidor, api, limpiarBase, crearMesas, hoy } = require('../helpers');

before(iniciarServidor);
after(detenerServidor);

/*
  Productos: 1 = A (100), 2 = B (50), 3 = C (10)
  Pedidos [estado, creado_en, actualizado_en, líneas [producto, cantidad, precio]]
*/
const PEDIDOS = [
  ['Entregado', '2026-03-11 10:00:00', '2026-03-11 10:15:00', [[1, 2, 100], [2, 1, 50]]],   // 250
  ['Entregado', '2026-03-11 23:00:00', '2026-03-11 23:59:59', [[2, 3, 50]]],                // 150
  ['Cancelado', '2026-03-11 12:00:00', '2026-03-11 12:30:00', [[1, 5, 100]]],               // 500, no es venta
  ['Entregado', '2026-03-10 19:00:00', '2026-03-10 20:00:00', [[3, 1, 10]]],                // 10
  ['Entregado', '2026-03-11 23:50:00', '2026-03-12 00:10:00', [[1, 1, 100]]],               // 100, entregado el 12
  ['Listo', '2026-03-11 13:00:00', '2026-03-11 13:20:00', [[2, 2, 50]]],                    // en curso, no es venta
  ['Entregado', '2026-03-08 23:00:00', '2026-03-09 00:00:00', [[3, 6, 10]]],                // 60, lunes 00:00
  ['Entregado', '2026-03-08 22:00:00', '2026-03-08 23:59:00', [[1, 1, 100]]],               // 100, domingo anterior
  ['Entregado', '2026-02-20 12:00:00', '2026-02-20 13:00:00', [[2, 2, 50]]],                // 100, febrero
  ['Entregado', '2026-03-31 23:30:00', '2026-04-01 00:00:00', [[1, 1, 100]]]                // 100, abril
];

async function cargarDatosConocidos() {
  await pool.query("INSERT INTO categorias (id, nombre) VALUES (1, 'Platos')");
  await pool.query(`INSERT INTO productos (id, nombre, categoria_id, precio, cantidad) VALUES
    (1, 'Producto A', 1, 100, 50), (2, 'Producto B', NULL, 50, 50), (3, 'Producto C', 1, 10, 50)`);
  for (const [estado, creado, actualizado, lineas] of PEDIDOS) {
    const total = lineas.reduce((s, [, c, p]) => s + c * p, 0);
    const [r] = await pool.query(
      'INSERT INTO pedidos (cliente, estado, total, creado_en, actualizado_en, entregado_en) VALUES (?, ?, ?, ?, ?, ?)',
      ['Cliente', estado, total, creado, actualizado, estado === 'Entregado' ? actualizado : null]
    );
    for (const [producto, cantidad, precio] of lineas) {
      await pool.query(
        'INSERT INTO pedido_detalle (pedido_id, producto_id, cantidad, precio_unitario, subtotal) VALUES (?, ?, ?, ?, ?)',
        [r.insertId, producto, cantidad, precio, cantidad * precio]
      );
    }
  }
}

const ventas = (consulta) => api('GET', `/api/reportes/ventas?${new URLSearchParams(consulta)}`);
const productos = (consulta) => api('GET', `/api/reportes/productos?${new URLSearchParams(consulta)}`);

describe('Reportes con datos conocidos', () => {
  before(async () => {
    await limpiarBase();
    await cargarDatosConocidos();
  });

  it('día: solo entregados en la fecha; cancelados y en curso no son ventas', async () => {
    const r = await ventas({ periodo: 'dia', fecha: '2026-03-11' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.resumen, {
      pedidos_entregados: 2,
      ingresos: 400,
      ticket_promedio: 200,
      unidades_vendidas: 6,
      pedidos_registrados: 5,     // creados el 11: 3 entregados, 1 cancelado, 1 listo
      pedidos_cancelados: 1,
      importe_cancelado: 500
    });
    const { serie: serieAnterior, ...anterior } = r.body.anterior;
    assert.deepEqual(anterior, { desde: '2026-03-10', hasta: '2026-03-10', pedidos_entregados: 1, ingresos: 10, ticket_promedio: 10 });
    assert.deepEqual(serieAnterior.filter((p) => p.pedidos > 0), [{ clave: '20', pedidos: 1, ingresos: 10 }]);
    assert.equal(r.body.variacion.ingresos, 3900);
    assert.equal(r.body.variacion.pedidos_entregados, 100);

    assert.equal(r.body.periodo.agrupacion, 'hora');
    assert.equal(r.body.serie.length, 24);
    const conVentas = r.body.serie.filter((p) => p.pedidos > 0);
    assert.deepEqual(conVentas, [{ clave: '10', pedidos: 1, ingresos: 250 }, { clave: '23', pedidos: 1, ingresos: 150 }]);

    const estados = Object.fromEntries(r.body.estados.map((e) => [e.estado, e.cantidad]));
    assert.deepEqual(estados, { 'Pendiente': 0, 'En preparación': 0, 'Listo': 1, 'Entregado': 3, 'Cancelado': 1 });
  });

  it('semana de lunes a domingo, con los límites incluidos', async () => {
    const r = await ventas({ periodo: 'semana', fecha: '2026-03-11' });
    assert.equal(r.status, 200);
    assert.deepEqual([r.body.periodo.desde, r.body.periodo.hasta], ['2026-03-09', '2026-03-15']);
    assert.equal(r.body.resumen.pedidos_entregados, 5);
    assert.equal(r.body.resumen.ingresos, 570);
    assert.equal(r.body.resumen.ticket_promedio, 114);
    assert.equal(r.body.anterior.ingresos, 100);
    assert.equal(r.body.variacion.ingresos, 470);
    assert.equal(r.body.serie.length, 7);
    assert.deepEqual(r.body.serie[0], { clave: '2026-03-09', pedidos: 1, ingresos: 60 });
  });

  it('mes: total, ticket promedio redondeado y comparación con el mes anterior', async () => {
    const r = await ventas({ periodo: 'mes', fecha: '2026-03-20' });
    assert.equal(r.status, 200);
    assert.equal(r.body.resumen.pedidos_entregados, 6);
    assert.equal(r.body.resumen.ingresos, 670);
    assert.equal(r.body.resumen.ticket_promedio, 111.67);
    assert.equal(r.body.resumen.unidades_vendidas, 15);
    assert.deepEqual([r.body.anterior.desde, r.body.anterior.hasta, r.body.anterior.ingresos], ['2026-02-01', '2026-02-28', 100]);
    assert.equal(r.body.variacion.ingresos, 570);
    assert.equal(r.body.serie.length, 31);
    assert.equal(r.body.anterior.serie.length, 28);
    assert.deepEqual(r.body.anterior.serie[19], { clave: '2026-02-20', pedidos: 1, ingresos: 100 });
    assert.equal(r.body.serie.reduce((s, p) => s + p.ingresos, 0), 670);
  });

  it('personalizado de más de 92 días se agrupa por mes', async () => {
    const r = await ventas({ periodo: 'personalizado', desde: '2026-01-01', hasta: '2026-04-30' });
    assert.equal(r.status, 200);
    assert.equal(r.body.periodo.agrupacion, 'mes');
    assert.deepEqual(r.body.serie, [
      { clave: '2026-01', pedidos: 0, ingresos: 0 },
      { clave: '2026-02', pedidos: 1, ingresos: 100 },
      { clave: '2026-03', pedidos: 6, ingresos: 670 },
      { clave: '2026-04', pedidos: 1, ingresos: 100 }
    ]);
    assert.equal(r.body.resumen.ingresos, 870);
    assert.equal(r.body.anterior.pedidos_entregados, 0);
    assert.equal(r.body.variacion.ingresos, null);   // sin base de comparación
  });

  it('período sin ventas devuelve ceros, no errores', async () => {
    const r = await ventas({ periodo: 'dia', fecha: '2030-01-01' });
    assert.equal(r.status, 200);
    assert.equal(r.body.resumen.ingresos, 0);
    assert.equal(r.body.resumen.ticket_promedio, 0);
    assert.ok(r.body.serie.every((p) => p.pedidos === 0));
  });

  it('productos más vendidos por cantidad y por ingresos', async () => {
    const r = await productos({ periodo: 'mes', fecha: '2026-03-01' });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.totales, { productos_distintos: 3, unidades: 15, ingresos: 670 });
    assert.deepEqual(r.body.productos.map((p) => [p.nombre, p.cantidad, p.ingresos, p.pedidos]), [
      ['Producto C', 7, 70, 2],
      ['Producto A', 4, 400, 3],
      ['Producto B', 4, 200, 2]
    ]);
    const a = r.body.productos[1];
    assert.equal(a.categoria, 'Platos');
    assert.equal(a.porcentaje_ingresos, 59.7);
    assert.equal(a.precio_promedio, 100);

    const porIngresos = await productos({ periodo: 'mes', fecha: '2026-03-01', orden: 'ingresos', limite: 2 });
    assert.equal(porIngresos.status, 200);
    assert.deepEqual(porIngresos.body.productos.map((p) => p.nombre), ['Producto A', 'Producto B']);
    assert.equal(porIngresos.body.totales.productos_distintos, 3);   // los totales no dependen del límite
  });

  it('productos: el cancelado del día no cuenta', async () => {
    const r = await productos({ periodo: 'dia', fecha: '2026-03-11' });
    assert.deepEqual(r.body.productos.map((p) => [p.nombre, p.cantidad]), [['Producto B', 4], ['Producto A', 2]]);
  });

  it('valida los parámetros', async () => {
    const casos = [
      ventas({ periodo: 'trimestre' }),
      ventas({ periodo: 'dia', fecha: '11/03/2026' }),
      ventas({ periodo: 'personalizado', desde: '2026-03-10', hasta: '2026-03-01' }),
      ventas({ periodo: 'personalizado', desde: '2024-01-01', hasta: '2026-01-01' }),
      productos({ periodo: 'mes', orden: 'nombre' }),
      productos({ periodo: 'mes', limite: 0 }),
      productos({ periodo: 'mes', limite: 'abc' })
    ];
    for (const r of await Promise.all(casos)) {
      assert.equal(r.status, 400, JSON.stringify(r.body));
      assert.ok(r.body.mensaje);
    }
  });
});

describe('Reportes: la fecha de venta es entregado_en', () => {
  before(async () => {
    await limpiarBase();
    await cargarDatosConocidos();
  });

  it('una modificación posterior del pedido (actualizado_en) no mueve la venta de día', async () => {
    const antes = await ventas({ periodo: 'dia', fecha: '2026-03-11' });
    const productosAntes = await productos({ periodo: 'dia', fecha: '2026-03-11' });

    // Se "toca" el pedido entregado el 11 a las 10:15: su actualizado_en pasa al 20
    await pool.query(
      "UPDATE pedidos SET notas = 'Nota posterior', actualizado_en = '2026-03-20 09:00:00' WHERE entregado_en = '2026-03-11 10:15:00'"
    );

    const despues = await ventas({ periodo: 'dia', fecha: '2026-03-11' });
    assert.deepEqual(despues.body.resumen, antes.body.resumen);
    assert.deepEqual(despues.body.serie, antes.body.serie);
    assert.deepEqual((await productos({ periodo: 'dia', fecha: '2026-03-11' })).body, productosAntes.body);
    assert.equal((await ventas({ periodo: 'dia', fecha: '2026-03-20' })).body.resumen.pedidos_entregados, 0);
  });

  it('la base rechaza un pedido Entregado sin fecha de entrega o uno no entregado con fecha', async () => {
    await assert.rejects(pool.query(
      "INSERT INTO pedidos (cliente, estado, total) VALUES ('X', 'Entregado', 10)"
    ), /chk_pedidos_entregado/);
    await assert.rejects(pool.query(
      "INSERT INTO pedidos (cliente, estado, total, entregado_en) VALUES ('X', 'Listo', 10, NOW())"
    ), /chk_pedidos_entregado/);
  });
});

describe('Reportes: permisos', () => {
  before(limpiarBase);

  it('exigen sesión y rol Administrador', async () => {
    for (const ruta of ['/api/reportes/ventas', '/api/reportes/productos']) {
      assert.equal((await api('GET', ruta, undefined, { como: null })).status, 401, ruta);
      assert.equal((await api('GET', ruta, undefined, { como: 'empleado' })).status, 403, ruta);
      assert.equal((await api('GET', ruta)).status, 200, ruta);
    }
  });
});

describe('Reportes integrados con el flujo real de Pedidos', () => {
  beforeEach(async () => {
    await limpiarBase();
    await crearMesas();
  });

  it('un pedido entregado hoy aparece en las ventas de hoy; uno cancelado no', async () => {
    const p = await api('POST', '/api/inventario/productos', { nombre: 'Café', precio: '75.25', cantidad: 20 });
    assert.equal(p.status, 201);
    const id = p.body.producto.id;

    const entregado = await api('POST', '/api/pedidos', { mesa_id: 1, productos: [{ producto_id: id, cantidad: 2 }] });
    const cancelado = await api('POST', '/api/pedidos', { mesa_id: 2, productos: [{ producto_id: id, cantidad: 3 }] });
    for (const estado of ['En preparación', 'Listo', 'Entregado']) {
      assert.equal((await api('PATCH', `/api/pedidos/${entregado.body.pedido.id}/estado`, { estado })).status, 200);
    }
    assert.equal((await api('PATCH', `/api/pedidos/${cancelado.body.pedido.id}/estado`, { estado: 'En preparación' })).status, 200);
    assert.equal((await api('PATCH', `/api/pedidos/${cancelado.body.pedido.id}/estado`, { estado: 'Cancelado' })).status, 200);

    const r = await ventas({ periodo: 'dia' });
    assert.equal(r.body.periodo.desde, hoy());
    assert.equal(r.body.resumen.pedidos_entregados, 1);
    assert.equal(r.body.resumen.ingresos, 150.5);
    assert.equal(r.body.resumen.pedidos_cancelados, 1);
    assert.equal(r.body.resumen.importe_cancelado, 225.75);

    const top = await productos({ periodo: 'dia' });
    assert.deepEqual(top.body.productos.map((x) => [x.nombre, x.cantidad, x.ingresos]), [['Café', 2, 150.5]]);

    // El Dashboard usa el mismo criterio (entregados hoy)
    const resumen = await api('GET', '/api/dashboard/resumen');
    assert.equal(resumen.body.ventas_hoy, 150.5);
  });
});

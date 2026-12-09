/*
  Prueba de extremo a extremo de la Fase 3: facturación interna
  (navegador real, base restora_test):
  - pendientes de facturar agrupados por mesa; selección limitada a
    una mesa;
  - vista previa con ITBIS y servicio de la configuración, validación,
    emisión y documento de la factura;
  - impresión: solo la factura, en una página (PDF);
  - factura rápida de un pedido sin mesa y desde el detalle del pedido;
  - anulación por el Administrador (el Empleado no puede);
  - filtros del listado, móvil y ausencia de errores de JavaScript/CSP.

  Uso (desde backend/):  npm run test:e2e:facturacion
  Requiere MariaDB en ejecución y el puerto 3000 libre.
  Variables opcionales: CHROME_PATH, E2E_CAPTURAS (carpeta de capturas).
*/
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env'), quiet: true });

const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const { prepararBase, iniciarBackend, abrirNavegador, terminarProcesos, poner } = require('./soporte');

const ADMIN = { email: 'e2e@restora.test', clave: 'clave-e2e', nombre: 'Admin E2E', rol: 'Administrador' };
const EMPLEADO = { email: 'e2e.empleado@restora.test', clave: 'clave-e2e', nombre: 'Empleado E2E', rol: 'Empleado' };

let pasos = 0;
function paso(texto) {
  pasos += 1;
  console.log(`  ✔ ${pasos}. ${texto}`);
}

// Pedidos de partida (ids fijos)
const P = { mesa4a: 1, mesa4b: 2, mesa7: 3, sinMesa: 4, listo: 5 };

async function cargarDatos(bd) {
  const hash = await bcrypt.hash(ADMIN.clave, 10);
  await bd.query(
    "INSERT INTO usuarios (id, nombre, email, password, rol) VALUES (1, ?, ?, ?, 'Administrador'), (2, ?, ?, ?, 'Empleado')",
    [ADMIN.nombre, ADMIN.email, hash, EMPLEADO.nombre, EMPLEADO.email, hash]
  );
  await bd.query("INSERT INTO mesas (id, numero, capacidad, estado) VALUES (1, 4, 4, 'Ocupada'), (2, 7, 2, 'Ocupada')");
  await bd.query(`INSERT INTO productos (id, nombre, precio, cantidad) VALUES
    (1, 'Arroz con pollo', 350, 20), (2, 'Jugo de chinola', 120, 20), (3, 'Tostones', 150, 20)`);
  // ITBIS 18 % y servicio 10 % añadidos a los precios
  await bd.query(`UPDATE configuracion_restaurante SET nombre = 'Restaurante La Terraza', rnc = '101123456',
    direccion = 'Av. Principal 10, Santo Domingo', telefono = '809-555-0101', itbis_porcentaje = 18,
    servicio_porcentaje = 10, precios_incluyen_impuestos = 0, pie_documentos = 'Gracias por su visita', actualizado_por = 1`);

  const pedidos = [
    [P.mesa4a, 1, null, 'Entregado', 50],
    [P.mesa4b, 1, null, 'Entregado', 30],
    [P.mesa7, 2, null, 'Entregado', 20],
    [P.sinMesa, null, 'Ana (para llevar)', 'Entregado', 10],
    [P.listo, 2, null, 'Listo', 5]
  ];
  for (const [id, mesa, cliente, estado, minutos] of pedidos) {
    await bd.query(
      `INSERT INTO pedidos (id, mesa_id, cliente, estado, total, existencias_descontadas, usuario_id, creado_en, entregado_en)
       VALUES (?, ?, ?, ?, 0, 1, 2, NOW() - INTERVAL ? MINUTE, ${estado === 'Entregado' ? 'NOW() - INTERVAL ? MINUTE' : 'NULL'})`,
      estado === 'Entregado' ? [id, mesa, cliente, estado, minutos + 30, minutos] : [id, mesa, cliente, estado, minutos + 30]
    );
  }
  await bd.query(`INSERT INTO pedido_detalle (pedido_id, producto_id, cantidad, precio_unitario, subtotal) VALUES
    (1, 1, 2, 350, 700), (1, 2, 1, 120, 120),
    (2, 1, 1, 350, 350),
    (3, 3, 2, 150, 300),
    (4, 2, 2, 120, 240),
    (5, 1, 1, 350, 350)`);
  await bd.query('UPDATE pedidos p SET total = (SELECT SUM(subtotal) FROM pedido_detalle d WHERE d.pedido_id = p.id)');
}

async function iniciarSesion(nav, usuario) {
  await nav.ir('login.html');
  await nav.evaluar(poner('email', usuario.email));
  await nav.evaluar(poner('password', usuario.clave));
  await nav.evaluar(`document.getElementById('loginForm').requestSubmit()`);
  await nav.esperarQue(`location.pathname.endsWith('dashboard.html')`, 'redirección al dashboard');
  await nav.esperarQue(`document.body.dataset.rol === ${JSON.stringify(usuario.rol)}`, 'sesión confirmada');
}

async function cerrarSesion(nav) {
  await nav.evaluar(`document.getElementById('btnCerrarSesion').click()`);
  await nav.esperarQue(`location.pathname.endsWith('login.html')`, 'volver al login');
}

const leerPendientes = `[...document.querySelectorAll('.facturable-grupo')].map((g) => ({
  grupo: g.querySelector('h3').textContent,
  pedidos: [...g.querySelectorAll('input[type=checkbox]')].map((c) => Number(c.dataset.pedido))
}))`;

const marcar = (id) => `(() => { const c = document.querySelector('input[data-pedido="${id}"]'); c.click(); })()`;
const marcados = `[...document.querySelectorAll('.facturable-pedidos input:checked')].map((c) => Number(c.dataset.pedido))`;
const visible = (id) => `!document.getElementById('${id}').classList.contains('hidden')`;

// Contenido del documento de factura abierto en el modal (o en el área de impresión)
const leerDocumento = (contenedor) => `(() => {
  const d = document.querySelector('${contenedor} .factura-documento');
  if (!d) return null;
  const texto = (sel) => d.querySelector(sel)?.textContent ?? null;
  return {
    emisor: [...d.querySelectorAll('.documento-emisor > *')].map((n) => n.textContent),
    numero: texto('.factura-numero'),
    meta: [...d.querySelectorAll('.documento-meta p:not(.documento-titulo):not(.factura-numero)')].map((p) => p.textContent).filter((t) => !t.startsWith('Fecha')),
    cliente: [...d.querySelectorAll('.factura-cliente p')].map((p) => p.textContent),
    lineas: [...d.querySelectorAll('.documento-tabla tbody tr')].map((tr) => [...tr.cells].map((c) => c.textContent)),
    totales: [...d.querySelectorAll('.documento-totales dt')].map((dt) => dt.textContent + ' ' + dt.nextElementSibling.textContent),
    aviso: texto('.documento-aviso'), pie: texto('.documento-pie'),
    sello: !!d.querySelector('.factura-sello'), anulacion: texto('.factura-anulacion')
  };
})()`;

async function escenario(nav, bd) {
  const { evaluar, esperarQue, ir, tamano, capturar } = nav;
  const capturas = [];

  // ---------- Pendientes de facturar ----------
  await iniciarSesion(nav, EMPLEADO);
  assert.equal(await evaluar(`getComputedStyle(document.querySelector('nav a[href="facturacion.html"]')).display !== 'none'`), true);
  await ir('facturacion.html');
  await esperarQue(`document.querySelectorAll('.facturable-grupo').length === 3`, 'grupos de pedidos pendientes');
  assert.equal(await evaluar(`document.querySelector('nav a.active').textContent.trim()`), 'Facturación');
  assert.deepEqual(await evaluar(leerPendientes), [
    { grupo: 'Mesa 4', pedidos: [P.mesa4a, P.mesa4b] },
    { grupo: 'Mesa 7', pedidos: [P.mesa7] },
    { grupo: `Sin mesa · pedido #${P.sinMesa}`, pedidos: [P.sinMesa] }
  ]);
  assert.match(await evaluar(`document.getElementById('listaFacturas').textContent`), /No hay facturas/);
  paso('Empleado: "Facturación" en el menú; pedidos entregados sin factura agrupados por mesa (el pedido Listo no aparece)');

  // ---------- Selección limitada a una mesa ----------
  await evaluar(marcar(P.mesa4a));
  await evaluar(marcar(P.mesa7));
  assert.deepEqual(await evaluar(marcados), [P.mesa7], 'otra mesa reinicia la selección');
  await evaluar(marcar(P.mesa4a));
  await evaluar(marcar(P.mesa4b));
  assert.deepEqual(await evaluar(marcados), [P.mesa4a, P.mesa4b]);
  assert.equal(await evaluar(`document.getElementById('textoSeleccion').textContent`), '2 pedidos de Mesa 4 · RD$1,170.00');
  capturas.push(await capturar('facturacion-pendientes'));
  paso('Solo se combinan pedidos de la misma mesa: elegir otra mesa reinicia la selección; la barra resume 2 pedidos de Mesa 4');

  // ---------- Vista previa con impuestos ----------
  await evaluar(`document.getElementById('btnFacturarSeleccion').click()`);
  await esperarQue(visible('modalNuevaFactura'), 'modal de nueva factura');
  const previa = await evaluar(`({
    subtitulo: document.getElementById('subtituloNuevaFactura').textContent,
    lineas: [...document.querySelectorAll('#previaFactura tbody tr')].map((tr) => [...tr.cells].map((c) => c.textContent)),
    totales: [...document.querySelectorAll('#previaFactura .previa-totales dt')].map((dt) => dt.textContent + ' ' + dt.nextElementSibling.textContent),
    nota: document.querySelector('#previaFactura .field-hint').textContent,
    total: document.getElementById('totalNuevaFactura').textContent
  })`);
  assert.deepEqual(previa, {
    subtitulo: '2 pedidos · Mesa 4',
    lineas: [['Arroz con pollo', '3', 'RD$350.00', 'RD$1,050.00'], ['Jugo de chinola', '1', 'RD$120.00', 'RD$120.00']],
    totales: ['Subtotal RD$1,170.00', 'ITBIS (18 %) RD$210.60', 'Servicio (10 %) RD$117.00', 'Total RD$1,497.60'],
    nota: 'Los impuestos se añaden a los precios.',
    total: 'RD$1,497.60'
  });
  capturas.push(await capturar('facturacion-nueva'));
  paso('Vista previa: líneas del mismo producto unidas; ITBIS 18 % y servicio 10 % según la configuración (RD$1,497.60)');

  // ---------- Validación ----------
  await evaluar(poner('rncFactura', '123'));
  await evaluar(`document.getElementById('formFactura').requestSubmit()`);
  await esperarQue(`!document.getElementById('errorFormFactura').classList.contains('hidden')`, 'errores del formulario');
  const errores = await evaluar(`[...document.querySelectorAll('#formFactura .field-error')].filter((n) => n.textContent).map((n) => n.dataset.errorDe).sort()`);
  assert.deepEqual(errores, ['cliente_rnc', 'metodo_pago']);
  const [[{ n: sinFacturas }]] = await bd.query('SELECT COUNT(*) AS n FROM facturas');
  assert.equal(sinFacturas, 0);
  paso('Sin método de pago y con un RNC no válido: errores junto a los campos y nada guardado');

  // ---------- Emisión ----------
  await evaluar(poner('clienteFactura', 'María Gómez'));
  await evaluar(poner('rncFactura', '001-1234567-8'));
  await evaluar(poner('metodoFactura', 'Tarjeta'));
  await evaluar(`document.getElementById('formFactura').requestSubmit()`);
  await esperarQue(`${visible('modalFactura')} && document.getElementById('tituloFactura').textContent === 'Factura F-000001'`, 'factura emitida');
  assert.equal(await evaluar(`document.getElementById('avisoFacturacion').textContent`), 'Factura F-000001 emitida correctamente');
  const doc1 = await evaluar(leerDocumento('#contenidoFactura'));
  assert.deepEqual(doc1, {
    emisor: ['Restaurante La Terraza', 'RNC: 1-01-12345-6', 'Av. Principal 10, Santo Domingo', 'Tel.: 809-555-0101'],
    numero: 'F-000001',
    meta: ['Mesa: 4', `Pedidos: #${P.mesa4a}, #${P.mesa4b}`, 'Método de pago: Tarjeta', `Atendido por: ${EMPLEADO.nombre}`],
    cliente: ['Cliente', 'María Gómez', 'RNC / cédula: 001-1234567-8'],
    lineas: [['Arroz con pollo', '3', 'RD$350.00', 'RD$1,050.00'], ['Jugo de chinola', '1', 'RD$120.00', 'RD$120.00']],
    totales: ['Subtotal RD$1,170.00', 'ITBIS (18 %) RD$210.60', 'Servicio (10 %) RD$117.00', 'Total RD$1,497.60'],
    aviso: 'Documento interno · no válido como comprobante fiscal', pie: 'Gracias por su visita', sello: false, anulacion: null
  });
  const [[f1]] = await bd.query('SELECT numero, total, cliente_rnc, usuario_id FROM facturas');
  assert.deepEqual({ ...f1, total: Number(f1.total) }, { numero: 1, total: 1497.6, cliente_rnc: '00112345678', usuario_id: 2 });
  const [vinculos] = await bd.query('SELECT pedido_id FROM factura_pedidos WHERE vigente = 1 ORDER BY pedido_id');
  assert.deepEqual(vinculos.map((v) => v.pedido_id), [P.mesa4a, P.mesa4b]);
  assert.equal(await evaluar(`getComputedStyle(document.getElementById('btnAnularFactura')).display`), 'none', 'el Empleado no ve "Anular"');
  capturas.push(await capturar('facturacion-factura'));
  paso('Emitida F-000001 en MariaDB; el documento muestra emisor, cliente, líneas, impuestos y la leyenda de documento interno');

  // ---------- Impresión ----------
  await evaluar(`window.__impresiones = 0; window.print = () => { window.__impresiones += 1; }`);
  await evaluar(`document.getElementById('btnImprimirFactura').click()`);
  assert.equal(await evaluar('window.__impresiones'), 1);
  assert.deepEqual(await evaluar(leerDocumento('#areaImpresion')), doc1);
  await nav.enviar('Emulation.setEmulatedMedia', { media: 'print' });
  const impresion = await evaluar(`(() => {
    const ver = (sel) => { const n = document.querySelector(sel); return !!n && getComputedStyle(n).display !== 'none' && n.getBoundingClientRect().height > 0; };
    return { lateral: ver('.sidebar'), cabecera: ver('.topbar'), paneles: ver('.factura-panel'), modal: ver('#modalFactura'), factura: ver('#areaImpresion .factura-documento') };
  })()`);
  assert.deepEqual(impresion, { lateral: false, cabecera: false, paneles: false, modal: false, factura: true });
  capturas.push(await capturar('facturacion-impresion'));
  const { data } = await nav.enviar('Page.printToPDF', { preferCSSPageSize: true, printBackground: true });
  const pdf = Buffer.from(data, 'base64');
  const paginasPdf = (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
  assert.equal(paginasPdf, 1, `la factura ocupa ${paginasPdf} páginas`);
  const carpeta = process.env.E2E_CAPTURAS || path.join(os.tmpdir(), 'restora-e2e');
  fs.mkdirSync(carpeta, { recursive: true });
  const archivoPdf = path.join(carpeta, 'factura-F-000001.pdf');
  fs.writeFileSync(archivoPdf, pdf);
  capturas.push(archivoPdf);
  await nav.enviar('Emulation.setEmulatedMedia', { media: '' });
  await evaluar(`window.dispatchEvent(new Event('afterprint'))`);
  await evaluar(`document.getElementById('btnCerrarFactura').click()`);
  paso('Imprimir: solo sale la factura (sin menú, cabecera, paneles ni ventana), en una página');

  // ---------- Factura rápida de un pedido sin mesa ----------
  assert.deepEqual((await evaluar(leerPendientes)).map((g) => g.grupo), ['Mesa 7', `Sin mesa · pedido #${P.sinMesa}`]);
  await evaluar(`document.querySelector('[data-facturar-grupo="pedido-${P.sinMesa}"]').click()`);
  await esperarQue(visible('modalNuevaFactura'), 'modal del pedido sin mesa');
  assert.equal(await evaluar(`document.getElementById('clienteFactura').value`), 'Ana (para llevar)', 'cliente sugerido del pedido');
  await evaluar(poner('metodoFactura', 'Efectivo'));
  await evaluar(`document.getElementById('formFactura').requestSubmit()`);
  await esperarQue(`document.getElementById('tituloFactura').textContent === 'Factura F-000002' && ${visible('modalFactura')}`, 'factura F-000002');
  await evaluar(`document.getElementById('btnCerrarFactura').click()`);
  paso('"Facturar pedido" en un pedido sin mesa: cliente sugerido del pedido y F-000002 emitida');

  // ---------- Desde el detalle del pedido ----------
  await ir('pedidos.html');
  await esperarQue(`document.querySelectorAll('.pedido-card').length > 0`, 'listado de pedidos');
  const abrirDetalle = (id) => `(async () => {
    document.getElementById('filtroEstadoPedido').value = '';
    document.getElementById('filtroEstadoPedido').dispatchEvent(new Event('change'));
    await new Promise((r) => setTimeout(r, 400));
    const t = [...document.querySelectorAll('.pedido-card')].find((c) => c.querySelector('h3').textContent === 'Pedido #${id}');
    [...t.querySelectorAll('button')].find((b) => b.textContent.includes('Ver detalle')).click();
    await new Promise((r) => setTimeout(r, 400));
    const dato = [...document.querySelectorAll('#contenidoDetallePedido .dato')].find((d) => d.querySelector('dt').textContent === 'Factura');
    return { factura: dato?.querySelector('dd').textContent, enlaces: [...document.querySelectorAll('#accionesDetallePedido a')].map((a) => [a.textContent, a.getAttribute('href')]) };
  })()`;
  assert.deepEqual(await evaluar(abrirDetalle(P.mesa4a)), { factura: 'F-000001', enlaces: [['Ver factura F-000001', 'facturacion.html?factura=1']] });
  await evaluar(`document.getElementById('btnCerrarDetallePedido').click()`);
  assert.deepEqual(await evaluar(abrirDetalle(P.mesa7)), { factura: 'Pendiente de facturar', enlaces: [['Facturar', `facturacion.html?pedidos=${P.mesa7}`]] });
  await evaluar(`document.querySelector('#accionesDetallePedido a').click()`);
  await esperarQue(`location.pathname.endsWith('facturacion.html') && ${visible('modalNuevaFactura')}`, 'nueva factura desde Pedidos');
  assert.equal(await evaluar(`location.search`), '', 'la URL se limpia');
  assert.equal(await evaluar(`document.querySelector('[data-previa-pedidos]').textContent`), `#${P.mesa7}`);
  await evaluar(poner('metodoFactura', 'Transferencia'));
  await evaluar(`document.getElementById('formFactura').requestSubmit()`);
  await esperarQue(`document.getElementById('tituloFactura').textContent === 'Factura F-000003'`, 'factura F-000003');
  await evaluar(`document.getElementById('btnCerrarFactura').click()`);
  assert.equal(await evaluar(`document.querySelectorAll('.facturable-grupo').length`), 0);
  paso('Desde el detalle del pedido: "Ver factura" en los facturados y "Facturar" en los pendientes (F-000003)');

  // ---------- Empleado no puede anular (API) ----------
  const apiEmpleado = await evaluar(`fetch('/api/facturas/1/anular', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ motivo: 'Intento del empleado' }) }).then((r) => r.status)`);
  assert.equal(apiEmpleado, 403);
  paso('El Empleado recibe 403 si intenta anular por la API');

  // ---------- Administrador: anulación ----------
  await cerrarSesion(nav);
  await iniciarSesion(nav, ADMIN);
  await ir('facturacion.html');
  await esperarQue(`document.querySelectorAll('#listaFacturas tr[data-factura]').length === 3`, 'listado de facturas');
  assert.match(await evaluar(`document.getElementById('resumenFacturas').textContent`), /^3 facturas · Total emitido \(sin anuladas\): RD\$/);
  await evaluar(`document.querySelector('#listaFacturas tr[data-factura="1"] button').click()`);
  await esperarQue(`${visible('modalFactura')} && getComputedStyle(document.getElementById('btnAnularFactura')).display !== 'none'`, 'botón Anular del Administrador');
  await evaluar(`document.getElementById('btnAnularFactura').click()`);
  await esperarQue(`!!document.querySelector('.modal.dialogo:not(.hidden) input')`, 'diálogo del motivo');
  await evaluar(`(() => {
    const d = document.querySelector('.modal.dialogo:not(.hidden)');
    const i = d.querySelector('input');
    i.value = 'El cliente pidió separar la cuenta';
    i.dispatchEvent(new Event('input', { bubbles: true }));
    d.querySelector('form').requestSubmit();
  })()`);
  await esperarQue(`document.getElementById('subtituloFactura').textContent.startsWith('Anulada')`, 'factura anulada');
  const docAnulada = await evaluar(leerDocumento('#contenidoFactura'));
  assert.equal(docAnulada.sello, true);
  assert.match(docAnulada.anulacion, new RegExp(`por ${ADMIN.nombre}Motivo: El cliente pidió separar la cuenta$`));
  assert.deepEqual(docAnulada.lineas, doc1.lineas, 'las líneas se conservan');
  assert.equal(await evaluar(`getComputedStyle(document.getElementById('btnAnularFactura')).display`), 'none');
  const [[anulada]] = await bd.query('SELECT estado, anulada_por, motivo_anulacion FROM facturas WHERE numero = 1');
  assert.deepEqual({ ...anulada }, { estado: 'Anulada', anulada_por: 1, motivo_anulacion: 'El cliente pidió separar la cuenta' });
  const [[{ n: lineasF1 }]] = await bd.query('SELECT COUNT(*) AS n FROM factura_detalle WHERE factura_id = 1');
  assert.equal(lineasF1, 2);
  capturas.push(await capturar('facturacion-anulada'));
  await evaluar(`document.getElementById('btnCerrarFactura').click()`);
  await esperarQue(`document.querySelectorAll('.facturable-grupo').length === 1`, 'pedidos liberados');
  assert.deepEqual(await evaluar(leerPendientes), [{ grupo: 'Mesa 4', pedidos: [P.mesa4a, P.mesa4b] }]);
  assert.equal(await evaluar(`document.querySelector('#listaFacturas tr[data-factura="1"]').classList.contains('fila-anulada')`), true);
  paso('Administrador: anula F-000001 con motivo (sello "ANULADA", nada borrado) y sus pedidos vuelven a pendientes');

  // ---------- Filtros ----------
  const filas = `[...document.querySelectorAll('#listaFacturas tr[data-factura]')].map((tr) => tr.cells[0].textContent)`;
  await evaluar(poner('filtroEstadoFactura', 'Anulada'));
  await esperarQue(`${filas}.join() === 'F-000001'`, 'filtro Anuladas');
  await evaluar(poner('filtroEstadoFactura', ''));
  await evaluar(poner('filtroTextoFactura', 'F-000002'));
  await esperarQue(`${filas}.join() === 'F-000002'`, 'búsqueda por número');
  await evaluar(poner('filtroTextoFactura', 'maría'));
  await esperarQue(`${filas}.join() === 'F-000001'`, 'búsqueda por cliente');
  await evaluar(`document.getElementById('btnLimpiarFiltrosFactura').click()`);
  await esperarQue(`${filas}.join() === 'F-000003,F-000002,F-000001'`, 'sin filtros');
  paso('Filtros del listado: estado, número y cliente');

  // ---------- Móvil ----------
  await tamano(390, 844, true);
  await evaluar('new Promise((r) => setTimeout(r, 300))');
  assert.equal(await evaluar('document.documentElement.scrollWidth <= window.innerWidth'), true, 'desbordamiento horizontal en móvil');
  capturas.push(await capturar('facturacion-390'));
  await tamano(1366);
  await evaluar('new Promise((r) => setTimeout(r, 300))');
  paso('En un móvil (390px) no hay desplazamiento horizontal');

  // ---------- Menú en todas las páginas, errores de JavaScript y CSP ----------
  const paginas = ['dashboard.html', 'mesas.html', 'reservas.html', 'pedidos.html', 'cocina.html', 'inventario.html', 'reportes.html', 'usuarios.html', 'configuracion.html', 'cuenta.html'];
  for (const pagina of paginas) {
    await ir(pagina);
    await esperarQue(`!document.documentElement.classList.contains('verificando-sesion')`, `sesión en ${pagina}`);
    assert.equal(await evaluar(`!!document.querySelector('nav a[href="facturacion.html"]')`), true, `menú de ${pagina}`);
  }
  await nav.recogerCsp();
  assert.deepEqual(nav.erroresJs, [], `errores de JavaScript: ${nav.erroresJs.join(' | ')}`);
  assert.deepEqual(nav.infraccionesCsp, [], `infracciones de CSP: ${nav.infraccionesCsp.join(' | ')}`);
  paso(`El enlace "Facturación" está en las ${paginas.length} páginas restantes; sin errores de JavaScript ni infracciones de la CSP`);

  return capturas;
}

(async () => {
  let nav;
  let bd;
  let codigo = 0;

  try {
    console.log('Prueba E2E de la Fase 3: facturación interna (base restora_test)\n');
    bd = await prepararBase();
    await cargarDatos(bd);
    await iniciarBackend();
    nav = await abrirNavegador({ capturas: process.env.E2E_CAPTURAS });

    const capturas = await escenario(nav, bd);
    console.log(`\nE2E OK: ${pasos} pasos superados.`);
    console.log(`Capturas: ${capturas.join(', ')}`);

  } catch (error) {
    codigo = 1;
    console.error(`\n✖ E2E FALLÓ en el paso ${pasos + 1}: ${error.message}`);
    if (nav) {
      try { console.error(`Captura del fallo: ${await nav.capturar('fallo-facturacion')}`); } catch { /* sin captura */ }
    }

  } finally {
    if (nav) {
      try { await nav.enviar('Browser.close'); } catch { /* ya cerrado */ }
      nav.cerrar();
    }
    if (bd) await bd.end();
    terminarProcesos();
    process.exit(codigo);
  }
})();

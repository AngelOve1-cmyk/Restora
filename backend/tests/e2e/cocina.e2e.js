/*
  Prueba de extremo a extremo de la Fase 1: pantalla de cocina
  (navegador real, base restora_test):
  - columnas por estado, orden por antigüedad, productos, cantidades,
    notas y hora; aviso de espera larga;
  - avance de estados con un clic (con historial, usuario, descuento
    de existencias y fecha de entrega) para Empleado y Administrador;
  - actualización automática sin recargar la página;
  - comanda imprimible sola (print.css) y PDF de una página;
  - historial de estados en el detalle del pedido (usuario NULL y
    pedidos sin historial);
  - móvil sin desbordamiento; sin errores de JavaScript ni CSP.

  Uso (desde backend/):  npm run test:e2e:cocina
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

// Pedidos de partida (ids fijos). Las horas son relativas a NOW().
const P = { antiguo: 1, reciente: 2, preparando: 3, entregado: 4, sinUsuario: 5 };

async function cargarDatos(bd) {
  const hash = await bcrypt.hash(ADMIN.clave, 10);
  await bd.query(
    "INSERT INTO usuarios (id, nombre, email, password, rol) VALUES (1, ?, ?, ?, 'Administrador'), (2, ?, ?, ?, 'Empleado')",
    [ADMIN.nombre, ADMIN.email, hash, EMPLEADO.nombre, EMPLEADO.email, hash]
  );
  await bd.query("INSERT INTO mesas (id, numero, capacidad, estado) VALUES (1, 4, 4, 'Ocupada'), (2, 7, 2, 'Ocupada')");
  await bd.query(`INSERT INTO productos (id, nombre, precio, cantidad) VALUES
    (1, 'Arroz con pollo', 350, 20), (2, 'Jugo de chinola', 120, 20), (3, 'Tostones', 150, 20)`);

  const pedidos = [
    [P.antiguo, 1, null, 'Pendiente', 'Sin cebolla, término medio', 20, 0, 1],
    [P.reciente, null, 'Ana (para llevar)', 'Pendiente', null, 2, 0, 2],
    [P.preparando, 2, null, 'En preparación', null, 40, 1, 1],
    [P.entregado, 1, null, 'Entregado', null, 90, 1, 1],
    // Pedido anterior al historial: sin autor y sin registros
    [P.sinUsuario, 2, 'Cliente antiguo', 'Pendiente', null, 5, 0, null]
  ];
  for (const [id, mesa, cliente, estado, notas, minutos, descontado, usuario] of pedidos) {
    await bd.query(
      `INSERT INTO pedidos (id, mesa_id, cliente, estado, notas, total, existencias_descontadas, usuario_id, creado_en, entregado_en)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?, NOW() - INTERVAL ? MINUTE, ${estado === 'Entregado' ? 'NOW()' : 'NULL'})`,
      [id, mesa, cliente, estado, notas, descontado, usuario, minutos]
    );
  }
  await bd.query(`INSERT INTO pedido_detalle (pedido_id, producto_id, cantidad, precio_unitario, subtotal) VALUES
    (1, 1, 2, 350, 700), (1, 2, 3, 120, 360),
    (2, 3, 1, 150, 150),
    (3, 1, 1, 350, 350), (3, 3, 2, 150, 300),
    (4, 2, 1, 120, 120),
    (5, 2, 2, 120, 240)`);
  await bd.query('UPDATE pedidos p SET total = (SELECT SUM(subtotal) FROM pedido_detalle d WHERE d.pedido_id = p.id)');
  // Historial: el registro del pedido 1 tiene autor; el del pedido 3 ("En preparación") se registró sin usuario
  await bd.query(`INSERT INTO pedido_estados (pedido_id, estado_anterior, estado_nuevo, usuario_id, creado_en) VALUES
    (1, NULL, 'Pendiente', 1, NOW() - INTERVAL 20 MINUTE),
    (2, NULL, 'Pendiente', 2, NOW() - INTERVAL 2 MINUTE),
    (3, NULL, 'Pendiente', 1, NOW() - INTERVAL 40 MINUTE),
    (3, 'Pendiente', 'En preparación', NULL, NOW() - INTERVAL 35 MINUTE)`);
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

// Ids de los pedidos de cada columna, en el orden en que se muestran
const leerTablero = `(() => Object.fromEntries([...document.querySelectorAll('.cocina-columna')].map((c) => [
  c.dataset.estado,
  { ids: [...c.querySelectorAll('.comanda-card')].map((t) => Number(t.dataset.pedido)), contador: Number(c.querySelector('[data-contador]').textContent) }
])))()`;

const tarjeta = (id) => `document.querySelector('.comanda-card[data-pedido="${id}"]')`;
const columnaDe = (id) => `${tarjeta(id)}?.closest('.cocina-columna')?.dataset.estado`;

async function estadoBd(bd, id) {
  const [[p]] = await bd.query('SELECT estado, existencias_descontadas, entregado_en FROM pedidos WHERE id = ?', [id]);
  const [h] = await bd.query('SELECT estado_anterior, estado_nuevo, usuario_id FROM pedido_estados WHERE pedido_id = ? ORDER BY id', [id]);
  return { ...p, historial: h.map((x) => [x.estado_anterior, x.estado_nuevo, x.usuario_id]) };
}

async function existencias(bd) {
  const [filas] = await bd.query('SELECT id, cantidad FROM productos ORDER BY id');
  return Object.fromEntries(filas.map((f) => [f.id, f.cantidad]));
}

async function escenario(nav, bd) {
  const { evaluar, esperarQue, ir, tamano, capturar } = nav;
  const capturas = [];

  // ---------- Acceso y tablero ----------
  await iniciarSesion(nav, EMPLEADO);
  assert.equal(await evaluar(`getComputedStyle(document.querySelector('nav a[href="cocina.html"]')).display !== 'none'`), true);
  await ir('cocina.html');
  await esperarQue(`document.querySelectorAll('.comanda-card').length === 4`, 'tarjetas de cocina');
  assert.equal(await evaluar(`document.querySelector('nav a.active').textContent.trim()`), 'Cocina');
  assert.deepEqual(await evaluar(leerTablero), {
    'Pendiente': { ids: [P.antiguo, P.sinUsuario, P.reciente], contador: 3 },
    'En preparación': { ids: [P.preparando], contador: 1 },
    'Listo': { ids: [], contador: 0 }
  });
  paso('Empleado: "Cocina" en el menú; 3 columnas por estado, del pedido más antiguo al más reciente; sin entregados');

  const t1 = await evaluar(`(() => {
    const t = ${tarjeta(P.antiguo)};
    return {
      titulo: t.querySelector('h3').textContent, destino: t.querySelector('.comanda-destino').textContent,
      lineas: [...t.querySelectorAll('.comanda-lineas li')].map((li) => li.textContent),
      notas: t.querySelector('.comanda-notas')?.textContent, espera: t.querySelector('.comanda-espera').textContent,
      aviso: t.classList.contains('espera-aviso'), boton: t.querySelector('[data-accion^="avanzar"]').textContent
    };
  })()`);
  assert.equal(t1.titulo, '#1');
  assert.equal(t1.destino, 'Mesa 4');
  assert.deepEqual(t1.lineas, ['2×Arroz con pollo', '3×Jugo de chinola']);
  assert.equal(t1.notas, 'Sin cebolla, término medio');
  assert.match(t1.espera, /^\d{2}:\d{2}.*· hace 2\d min$/);
  assert.equal(t1.aviso, true);
  assert.equal(t1.boton, 'Empezar preparación');
  assert.equal(await evaluar(`${tarjeta(P.reciente)}.querySelector('.comanda-destino').textContent`), 'Sin mesa · Ana (para llevar)');
  assert.equal(await evaluar(`${tarjeta(P.preparando)}.classList.contains('espera-critica')`), true);
  capturas.push(await capturar('cocina-1366'));
  paso('Cada comanda muestra número, destino, productos con cantidades, notas, hora y espera (aviso >15 min, crítico >30 min)');

  // ---------- Avanzar con un clic ----------
  const stockAntes = await existencias(bd);
  await evaluar(`window.__sinRecargar = true`);
  await evaluar(`${tarjeta(P.antiguo)}.querySelector('[data-accion^="avanzar"]').click()`);
  await esperarQue(`${columnaDe(P.antiguo)} === 'En preparación'`, 'pedido 1 en preparación');
  assert.equal(await evaluar(`document.getElementById('avisoCocina').textContent`), 'Pedido #1: En preparación. Existencias descontadas del inventario.');
  const e1 = await estadoBd(bd, P.antiguo);
  assert.equal(e1.estado, 'En preparación');
  assert.equal(e1.existencias_descontadas, 1);
  assert.deepEqual(e1.historial, [[null, 'Pendiente', 1], ['Pendiente', 'En preparación', 2]]);
  const stockDespues = await existencias(bd);
  assert.deepEqual([stockAntes[1] - stockDespues[1], stockAntes[2] - stockDespues[2], stockAntes[3] - stockDespues[3]], [2, 3, 0]);
  assert.deepEqual((await evaluar(leerTablero))['En preparación'].ids, [P.preparando, P.antiguo], 'también en preparación, por antigüedad');
  paso('Un clic: Pendiente → En preparación; existencias descontadas y transición en el historial con el Empleado');

  await evaluar(`${tarjeta(P.preparando)}.querySelector('[data-accion^="avanzar"]').click()`);
  await esperarQue(`${columnaDe(P.preparando)} === 'Listo'`, 'pedido 3 listo');
  assert.equal(await evaluar(`${tarjeta(P.preparando)}.querySelector('[data-accion^="avanzar"]').textContent`), 'Marcar entregado');
  await evaluar(`${tarjeta(P.preparando)}.querySelector('[data-accion^="avanzar"]').click()`);
  await esperarQue(`!${tarjeta(P.preparando)} && document.getElementById('avisoCocina').textContent === 'Pedido #3: Entregado'`, 'pedido 3 entregado');
  const e3 = await estadoBd(bd, P.preparando);
  assert.equal(e3.estado, 'Entregado');
  assert.ok(e3.entregado_en instanceof Date);
  assert.deepEqual(e3.historial.slice(-2), [['En preparación', 'Listo', 2], ['Listo', 'Entregado', 2]]);
  assert.equal(await evaluar('window.__sinRecargar'), true, 'la página no se recargó');
  paso('En preparación → Listo → Entregado con un clic cada uno; fecha de entrega fijada; sale del tablero sin recargar la página');

  // ---------- Errores del servidor: se muestran y el tablero sigue igual ----------
  await bd.query('UPDATE productos SET cantidad = 0 WHERE id = 3');
  await evaluar(`${tarjeta(P.reciente)}.querySelector('[data-accion^="avanzar"]').click()`);
  await esperarQue(`document.getElementById('avisoCocina').classList.contains('aviso-error')`, 'aviso de existencias');
  assert.match(await evaluar(`document.getElementById('avisoCocina').textContent`), /^Existencias insuficientes: Tostones/);
  assert.equal(await evaluar(columnaDe(P.reciente)), 'Pendiente');
  assert.equal((await estadoBd(bd, P.reciente)).historial.length, 1);
  await bd.query('UPDATE productos SET cantidad = 20 WHERE id = 3');
  paso('Sin existencias: aviso del servidor, el pedido sigue Pendiente y no se registra nada en el historial');

  // ---------- Actualización automática ----------
  await bd.query("INSERT INTO pedidos (id, mesa_id, estado, total, usuario_id) VALUES (6, 1, 'Pendiente', 150, 1)");
  await bd.query('INSERT INTO pedido_detalle (pedido_id, producto_id, cantidad, precio_unitario, subtotal) VALUES (6, 3, 1, 150, 150)');
  await bd.query("INSERT INTO pedido_estados (pedido_id, estado_nuevo, usuario_id) VALUES (6, 'Pendiente', 1)");
  await esperarQue(`!!${tarjeta(6)}`, 'pedido nuevo sin recargar (refresco cada 15 s)', 20000);
  assert.equal(await evaluar('window.__sinRecargar'), true);
  assert.match(await evaluar(`document.getElementById('estadoRefresco').textContent`), /^Actualizado a las /);
  assert.deepEqual((await evaluar(leerTablero))['Pendiente'].ids, [P.sinUsuario, P.reciente, 6]);
  paso('Un pedido nuevo registrado desde otro puesto aparece solo, en su sitio, sin recargar la página');

  // ---------- Comanda imprimible ----------
  await evaluar(`window.__impresiones = 0; window.print = () => { window.__impresiones += 1; }`);
  await evaluar(`${tarjeta(P.antiguo)}.querySelector('[data-accion^="imprimir"]').click()`);
  assert.equal(await evaluar('window.__impresiones'), 1);
  const comanda = await evaluar(`(() => {
    const c = document.querySelector('#areaImpresion .comanda');
    return {
      titulo: c.querySelector('.documento-titulo').textContent, emisor: c.querySelector('.documento-emisor h2').textContent,
      meta: [...c.querySelectorAll('.documento-meta p')].map((p) => p.textContent),
      lineas: [...c.querySelectorAll('tbody tr')].map((tr) => [...tr.cells].map((td) => td.textContent)),
      articulos: c.querySelector('.comanda-total-articulos').textContent,
      notas: c.querySelector('.comanda-notas-impresas').textContent,
      aviso: c.querySelector('.documento-aviso').textContent
    };
  })()`);
  assert.equal(comanda.titulo, 'Comanda de cocina');
  assert.equal(comanda.emisor, 'RESTORA');
  assert.deepEqual(comanda.meta.filter((m) => !m.startsWith('Hora del pedido')), [
    'Pedido: #1', 'Destino: Mesa 4', 'Estado: En preparación', `Registrado por: ${ADMIN.nombre}`
  ]);
  assert.deepEqual(comanda.lineas, [['2', 'Arroz con pollo'], ['3', 'Jugo de chinola']]);
  assert.equal(comanda.articulos, '5 artículos');
  assert.equal(comanda.notas, 'Notas: Sin cebolla, término medio');
  assert.equal(comanda.aviso, 'Documento interno de cocina · sin valor fiscal');

  await nav.enviar('Emulation.setEmulatedMedia', { media: 'print' });
  const impresion = await evaluar(`(() => {
    const visible = (sel) => { const n = document.querySelector(sel); return !!n && getComputedStyle(n).display !== 'none' && n.getBoundingClientRect().height > 0; };
    return { lateral: visible('.sidebar'), cabecera: visible('.topbar'), tablero: visible('#tableroCocina'), aviso: visible('#avisoCocina'), comanda: visible('#areaImpresion .comanda') };
  })()`);
  assert.deepEqual(impresion, { lateral: false, cabecera: false, tablero: false, aviso: false, comanda: true });
  capturas.push(await capturar('cocina-comanda-impresion'));
  const { data } = await nav.enviar('Page.printToPDF', { preferCSSPageSize: true, printBackground: true });
  const pdf = Buffer.from(data, 'base64');
  const paginasPdf = (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
  assert.equal(paginasPdf, 1, `la comanda ocupa ${paginasPdf} páginas`);
  const carpeta = process.env.E2E_CAPTURAS || path.join(os.tmpdir(), 'restora-e2e');
  fs.mkdirSync(carpeta, { recursive: true });
  const archivoPdf = path.join(carpeta, 'cocina-comanda.pdf');
  fs.writeFileSync(archivoPdf, pdf);
  capturas.push(archivoPdf);
  await nav.enviar('Emulation.setEmulatedMedia', { media: '' });
  await evaluar(`window.dispatchEvent(new Event('afterprint'))`);
  assert.equal(await evaluar(`document.getElementById('areaImpresion').childElementCount`), 0);
  paso('Imprimir: la comanda (restaurante, pedido, mesa, cantidades, notas) sale sola en una página; sin menú ni tablero');

  // ---------- Móvil ----------
  await tamano(390, 844, true);
  await evaluar('new Promise((r) => setTimeout(r, 300))');
  assert.equal(await evaluar('document.documentElement.scrollWidth <= window.innerWidth'), true, 'desbordamiento horizontal en móvil');
  capturas.push(await capturar('cocina-390'));
  await tamano(1366);
  await evaluar('new Promise((r) => setTimeout(r, 300))');
  paso('En un móvil (390px) las columnas se apilan sin desplazamiento horizontal');

  // ---------- Historial en el detalle del pedido ----------
  await ir('pedidos.html');
  await esperarQue(`document.querySelectorAll('.pedido-card').length > 0`, 'listado de pedidos');
  const leerHistorial = (id) => `(async () => {
    document.getElementById('btnCerrarDetallePedido').click();
    document.getElementById('filtroEstadoPedido').value = '';
    document.getElementById('filtroEstadoPedido').dispatchEvent(new Event('change'));
    await new Promise((r) => setTimeout(r, 400));
    const tarjeta = [...document.querySelectorAll('.pedido-card')].find((c) => c.querySelector('h3').textContent === 'Pedido #${id}');
    [...tarjeta.querySelectorAll('button')].find((b) => b.textContent.includes('Ver detalle')).click();
    await new Promise((r) => setTimeout(r, 400));
    const cont = document.getElementById('contenidoDetallePedido');
    const dato = (k) => [...cont.querySelectorAll('.dato')].find((d) => d.querySelector('dt').textContent === k)?.querySelector('dd').textContent;
    return {
      titulo: document.getElementById('tituloDetallePedido').textContent,
      registradoPor: dato('Registrado por'), entregado: !!dato('Entregado'),
      items: [...cont.querySelectorAll('.historial-estados li')].map((li) => ({
        cambio: li.querySelector('.historial-cambio').textContent,
        fecha: li.querySelector('.historial-fecha').textContent,
        usuario: li.querySelector('.historial-usuario').textContent,
        sinUsuario: li.querySelector('.historial-usuario').classList.contains('sin-usuario')
      })),
      vacio: cont.querySelector('.historial-estados') ? null : [...cont.querySelectorAll('.field-hint')].map((n) => n.textContent).join()
    };
  })()`;

  const h3 = await evaluar(leerHistorial(P.preparando));
  assert.equal(h3.titulo, 'Pedido #3');
  assert.equal(h3.registradoPor, ADMIN.nombre);
  assert.equal(h3.entregado, true);
  assert.deepEqual(h3.items.map((i) => [i.cambio, i.usuario, i.sinUsuario]), [
    ['Registrado comoPendiente', `Por ${ADMIN.nombre}`, false],
    ['Pendiente→En preparación', 'Usuario no registrado', true],
    ['En preparación→Listo', `Por ${EMPLEADO.nombre}`, false],
    ['Listo→Entregado', `Por ${EMPLEADO.nombre}`, false]
  ]);
  for (const i of h3.items) assert.match(i.fecha, /\d/, 'cada registro muestra su fecha');
  await evaluar(`document.querySelector('#detallePedido .modal-cuerpo').scrollTop = 1e6`);
  capturas.push(await capturar('pedido-historial'));
  paso('Detalle del pedido: historial con estado anterior, nuevo, fecha y usuario; "Usuario no registrado" si es NULL');

  const h5 = await evaluar(leerHistorial(P.sinUsuario));
  assert.equal(h5.registradoPor, 'No registrado');
  assert.deepEqual(h5.items, []);
  assert.equal(h5.vacio, 'Sin registros: el pedido es anterior al historial de estados.');
  paso('Un pedido anterior al historial (sin autor ni registros) se muestra sin errores');
  await evaluar(`document.getElementById('btnCerrarDetallePedido').click()`);

  // ---------- Administrador ----------
  await cerrarSesion(nav);
  await iniciarSesion(nav, ADMIN);
  await ir('cocina.html');
  await esperarQue(`!!${tarjeta(P.reciente)}`, 'tablero del administrador');
  await evaluar(`${tarjeta(P.reciente)}.querySelector('[data-accion^="avanzar"]').click()`);
  await esperarQue(`${columnaDe(P.reciente)} === 'En preparación'`, 'pedido 2 en preparación');
  assert.deepEqual((await estadoBd(bd, P.reciente)).historial, [[null, 'Pendiente', 2], ['Pendiente', 'En preparación', 1]]);
  paso('Administrador: también usa la cocina y su transición queda registrada a su nombre');

  // ---------- Menú en todas las páginas, errores de JavaScript y CSP ----------
  const paginas = ['dashboard.html', 'mesas.html', 'reservas.html', 'pedidos.html', 'inventario.html', 'reportes.html', 'usuarios.html', 'configuracion.html', 'cuenta.html'];
  for (const pagina of paginas) {
    await ir(pagina);
    await esperarQue(`!document.documentElement.classList.contains('verificando-sesion')`, `sesión en ${pagina}`);
    assert.equal(await evaluar(`!!document.querySelector('nav a[href="cocina.html"]')`), true, `menú de ${pagina}`);
  }
  await nav.recogerCsp();
  assert.deepEqual(nav.erroresJs, [], `errores de JavaScript: ${nav.erroresJs.join(' | ')}`);
  assert.deepEqual(nav.infraccionesCsp, [], `infracciones de CSP: ${nav.infraccionesCsp.join(' | ')}`);
  paso(`El enlace "Cocina" está en las ${paginas.length} páginas restantes; sin errores de JavaScript ni infracciones de la CSP`);

  return capturas;
}

(async () => {
  let nav;
  let bd;
  let codigo = 0;

  try {
    console.log('Prueba E2E de la Fase 1: cocina, comandas e historial (base restora_test)\n');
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
      try { console.error(`Captura del fallo: ${await nav.capturar('fallo-cocina')}`); } catch { /* sin captura */ }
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

/*
  Prueba de extremo a extremo de la Fase 0 (navegador real, base
  restora_test):
  - página Configuración: carga, validación, guardado, vista previa,
    descartar cambios, impresión y permisos por rol;
  - tarjeta "Ventas de hoy" del Dashboard sin desbordamiento;
  - todas las páginas sin errores de JavaScript ni infracciones de la CSP.

  Uso (desde backend/):  npm run test:e2e:configuracion
  Requiere MariaDB en ejecución y el puerto 3000 libre.
  Variables opcionales: CHROME_PATH, E2E_CAPTURAS (carpeta de capturas).
*/
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env'), quiet: true });

const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const { prepararBase, iniciarBackend, abrirNavegador, poner, terminarProcesos } = require('./soporte');

const ADMIN = { email: 'e2e@restora.test', clave: 'clave-e2e', nombre: 'Admin E2E', rol: 'Administrador' };
const EMPLEADO = { email: 'e2e.empleado@restora.test', clave: 'clave-e2e', nombre: 'Empleado E2E', rol: 'Empleado' };

let pasos = 0;
function paso(texto) {
  pasos += 1;
  console.log(`  ✔ ${pasos}. ${texto}`);
}

async function cargarDatos(bd) {
  const hash = await bcrypt.hash(ADMIN.clave, 10);
  await bd.query(
    "INSERT INTO usuarios (nombre, email, password, rol) VALUES (?, ?, ?, 'Administrador'), (?, ?, ?, 'Empleado')",
    [ADMIN.nombre, ADMIN.email, hash, EMPLEADO.nombre, EMPLEADO.email, hash]
  );
  await bd.query("INSERT INTO mesas (numero, capacidad, estado) VALUES (1, 4, 'Disponible'), (2, 2, 'Disponible')");
  // Venta de hoy de RD$1,200.00 (el importe que se desbordaba en el Dashboard)
  await bd.query("INSERT INTO productos (id, nombre, precio, cantidad) VALUES (1, 'Parrillada', 600, 20)");
  const [r] = await bd.query(
    "INSERT INTO pedidos (mesa_id, cliente, estado, total, existencias_descontadas, entregado_en) VALUES (1, 'Cliente E2E', 'Entregado', 1200, 1, NOW())"
  );
  await bd.query('INSERT INTO pedido_detalle (pedido_id, producto_id, cantidad, precio_unitario, subtotal) VALUES (?, 1, 2, 600, 1200)', [r.insertId]);
}

async function iniciarSesion(nav, usuario) {
  await nav.ir('login.html');
  await nav.evaluar(poner('email', usuario.email));
  await nav.evaluar(poner('password', usuario.clave));
  await nav.evaluar(`document.getElementById('loginForm').requestSubmit()`);
  await nav.esperarQue(`location.pathname.endsWith('dashboard.html')`, 'redirección al dashboard');
  // auth.js marca el rol en <body> cuando confirma la sesión (de eso depende el menú)
  await nav.esperarQue(`document.body.dataset.rol === ${JSON.stringify(usuario.rol)}`, 'sesión confirmada');
}

async function cerrarSesion(nav) {
  await nav.evaluar(`document.getElementById('btnCerrarSesion').click()`);
  await nav.esperarQue(`location.pathname.endsWith('login.html')`, 'volver al login');
}

// ¿El valor de la tarjeta cabe en ella sin recortarse?
const medirVentas = `(() => {
  const h = document.getElementById('statVentas');
  const tarjeta = h.closest('.stat-card');
  const rh = h.getBoundingClientRect();
  const rt = tarjeta.getBoundingClientRect();
  return {
    texto: h.textContent,
    cabe: h.scrollWidth <= h.clientWidth + 1 && rh.right <= rt.right + 0.5,
    lineas: Math.round(rh.height / parseFloat(getComputedStyle(h).lineHeight)),
    fuente: parseFloat(getComputedStyle(h).fontSize),
    ancho: Math.round(rt.width)
  };
})()`;

async function escenario(nav, bd) {
  const { evaluar, esperarQue, ir, tamano, capturar } = nav;
  const capturas = [];

  // ---------- Dashboard: tarjeta de ventas ----------
  await iniciarSesion(nav, ADMIN);
  await esperarQue(`document.getElementById('statVentas').textContent.includes('1,200.00')`, 'ventas de hoy');
  assert.equal(await evaluar(`getComputedStyle(document.querySelector('a[href="configuracion.html"]')).display !== 'none'`), true);
  paso('Inicio de sesión del Administrador; el menú muestra "Configuración"');

  const anchos = [1600, 1366, 1280, 1100, 1024, 900, 768, 600, 390, 360];
  const resultados = [];
  for (const ancho of anchos) {
    await tamano(ancho, 900, ancho < 700);
    await evaluar('new Promise((r) => setTimeout(r, 300))');
    const m = await evaluar(medirVentas);
    assert.ok(m.cabe, `RD$1,200.00 desborda a ${ancho}px: ${JSON.stringify(m)}`);
    assert.equal(m.lineas, 1, `RD$1,200.00 ocupa ${m.lineas} líneas a ${ancho}px`);
    resultados.push(`${ancho}px→${m.fuente}px`);
    if (ancho === 1366) capturas.push(await capturar('dashboard-1366'));
    if (ancho === 390) capturas.push(await capturar('dashboard-390'));
  }
  await tamano(1920);
  await evaluar('new Promise((r) => setTimeout(r, 300))');
  assert.equal((await evaluar(medirVentas)).fuente, 28, 'en tarjetas anchas se conserva el tamaño original (28px)');
  paso(`"RD$1,200.00" cabe en una línea en ${anchos.length} anchos de pantalla (${resultados.join(', ')})`);

  // Importe de seis cifras: sigue sin recortarse
  for (const ancho of [1366, 1024, 390]) {
    await tamano(ancho, 900, ancho < 700);
    await evaluar(`document.getElementById('statVentas').textContent = 'RD$999,999.99'`);
    const m = await evaluar(medirVentas);
    assert.ok(m.cabe, `RD$999,999.99 desborda a ${ancho}px: ${JSON.stringify(m)}`);
  }
  await tamano(1366);
  paso('Un importe de seis cifras (RD$999,999.99) tampoco se recorta');

  // ---------- Configuración: carga ----------
  await ir('configuracion.html');
  await esperarQue(`document.getElementById('nombreRestaurante').value === 'RESTORA'`, 'cargar la configuración');
  assert.deepEqual(await evaluar(`({
    moneda: document.getElementById('monedaRestaurante').value,
    itbis: document.getElementById('itbisRestaurante').value,
    servicio: document.getElementById('servicioRestaurante').value,
    incluyen: document.getElementById('preciosIncluyen').checked,
    guardar: document.getElementById('btnGuardarConfiguracion').disabled,
    previa: document.getElementById('previaNombre').textContent,
    info: document.getElementById('infoActualizacion').textContent,
    activo: document.querySelector('nav a.active').textContent.trim()
  })`), {
    moneda: 'RD$', itbis: '0', servicio: '0', incluyen: true, guardar: true, previa: 'RESTORA',
    info: 'Valores iniciales: todavía no se ha modificado la configuración.', activo: 'Configuración'
  });
  capturas.push(await capturar('configuracion-inicial'));
  paso('Configuración carga los valores iniciales (RESTORA, RD$, ITBIS 0 %, servicio 0 %); "Guardar" deshabilitado');

  // ---------- Validación ----------
  await evaluar(poner('rncRestaurante', '123'));
  await evaluar(poner('itbisRestaurante', '150'));
  await evaluar(poner('monedaRestaurante', ''));
  assert.equal(await evaluar(`document.getElementById('estadoCambios').textContent`), 'Hay cambios sin guardar');
  await evaluar(`document.getElementById('formConfiguracion').requestSubmit()`);
  await esperarQue(`!document.getElementById('errorConfiguracion').classList.contains('hidden')`, 'errores de validación');
  const errores = await evaluar(`[...document.querySelectorAll('#formConfiguracion .field-error')].filter((n) => n.textContent).map((n) => n.dataset.errorDe)`);
  assert.deepEqual(errores.sort(), ['itbis_porcentaje', 'moneda', 'rnc']);
  const [[sinCambios]] = await bd.query('SELECT nombre, rnc, itbis_porcentaje, actualizado_por FROM configuracion_restaurante');
  assert.deepEqual({ ...sinCambios, itbis_porcentaje: Number(sinCambios.itbis_porcentaje) }, { nombre: 'RESTORA', rnc: null, itbis_porcentaje: 0, actualizado_por: null });
  capturas.push(await capturar('configuracion-errores'));
  paso('Datos no válidos: 3 errores junto a sus campos y nada guardado en la base');

  // ---------- Guardar con vista previa en vivo ----------
  const valores = {
    nombreRestaurante: 'Restaurante La Terraza', rncRestaurante: '101123456', direccionRestaurante: 'Av. Principal 10, Santo Domingo',
    telefonoRestaurante: '809-555-0101', monedaRestaurante: 'RD$', itbisRestaurante: '18', servicioRestaurante: '10,5',
    pieDocumentos: 'Gracias por su visita'
  };
  for (const [id, valor] of Object.entries(valores)) await evaluar(poner(id, valor));
  await evaluar(`(() => { const c = document.getElementById('preciosIncluyen'); c.click(); })()`);
  assert.deepEqual(await evaluar(`({
    nombre: document.getElementById('previaNombre').textContent,
    rnc: document.getElementById('previaRnc').textContent,
    impuestos: document.getElementById('previaImpuestos').textContent,
    pie: document.getElementById('previaPie').textContent
  })`), {
    nombre: 'Restaurante La Terraza', rnc: 'RNC: 1-01-12345-6',
    impuestos: 'Moneda: RD$ · ITBIS 18 % · Servicio 10.5 % · Impuestos añadidos al precio',
    pie: 'Gracias por su visita'
  });
  paso('La vista previa del documento se actualiza mientras se escribe');

  await evaluar(`document.getElementById('formConfiguracion').requestSubmit()`);
  await esperarQue(`document.getElementById('avisoConfiguracion').textContent === 'Configuración del restaurante guardada'`, 'aviso de guardado');
  const [[guardada]] = await bd.query(
    `SELECT c.nombre, c.rnc, c.direccion, c.telefono, c.moneda, c.itbis_porcentaje, c.servicio_porcentaje,
            c.precios_incluyen_impuestos, c.pie_documentos, u.email
       FROM configuracion_restaurante c JOIN usuarios u ON u.id = c.actualizado_por`
  );
  assert.deepEqual({ ...guardada, itbis_porcentaje: Number(guardada.itbis_porcentaje), servicio_porcentaje: Number(guardada.servicio_porcentaje) }, {
    nombre: 'Restaurante La Terraza', rnc: '101123456', direccion: 'Av. Principal 10, Santo Domingo', telefono: '809-555-0101',
    moneda: 'RD$', itbis_porcentaje: 18, servicio_porcentaje: 10.5, precios_incluyen_impuestos: 0,
    pie_documentos: 'Gracias por su visita', email: ADMIN.email
  });
  assert.deepEqual(await evaluar(`({
    rnc: document.getElementById('rncRestaurante').value,
    guardar: document.getElementById('btnGuardarConfiguracion').disabled,
    estado: document.getElementById('estadoCambios').textContent,
    info: document.getElementById('infoActualizacion').textContent.includes('por ${ADMIN.nombre}')
  })`), { rnc: '1-01-12345-6', guardar: true, estado: 'Sin cambios pendientes', info: true });
  capturas.push(await capturar('configuracion-guardada'));
  paso('Guardado en MariaDB (con el autor del cambio); el formulario queda sin cambios pendientes');

  // ---------- Descartar ----------
  await evaluar(poner('nombreRestaurante', 'Otro nombre'));
  await evaluar(`document.getElementById('btnDescartar').click()`);
  assert.deepEqual(await evaluar(`[document.getElementById('nombreRestaurante').value, document.getElementById('previaNombre').textContent, document.getElementById('btnDescartar').disabled]`),
    ['Restaurante La Terraza', 'Restaurante La Terraza', true]);
  paso('"Descartar cambios" restaura los valores guardados y la vista previa');

  // ---------- Texto con HTML: se muestra como texto ----------
  await evaluar(poner('nombreRestaurante', '<img src=x id=inyectado>'));
  assert.equal(await evaluar(`document.getElementById('previaNombre').textContent`), '<img src=x id=inyectado>');
  assert.equal(await evaluar(`document.getElementById('inyectado')`), null);
  await evaluar(`document.getElementById('btnDescartar').click()`);
  paso('Un nombre con HTML se muestra como texto (no se crea ningún elemento)');

  // ---------- Impresión ----------
  await nav.enviar('Emulation.setEmulatedMedia', { media: 'print' });
  const impresion = await evaluar(`(() => {
    const visible = (sel) => { const n = document.querySelector(sel); return !!n && getComputedStyle(n).display !== 'none' && n.getBoundingClientRect().height > 0; };
    return {
      lateral: visible('.sidebar'), cabecera: visible('.topbar'), formulario: visible('#formConfiguracion'),
      boton: visible('#btnProbarImpresion'), documento: visible('#vistaDocumento'), aviso: visible('.documento-aviso'),
      pie: visible('#previaPie')
    };
  })()`);
  assert.deepEqual(impresion, { lateral: false, cabecera: false, formulario: false, boton: false, documento: true, aviso: true, pie: true });
  capturas.push(await capturar('configuracion-impresion'));
  await nav.enviar('Emulation.setEmulatedMedia', { media: '' });
  paso('Al imprimir (print.css) solo sale el documento: sin menú, cabecera, formulario ni botones');

  // ---------- Persistencia y móvil ----------
  await ir('configuracion.html');
  await esperarQue(`document.getElementById('nombreRestaurante').value === 'Restaurante La Terraza'`, 'datos guardados tras recargar');
  await tamano(390, 844, true);
  await evaluar('new Promise((r) => setTimeout(r, 300))');
  assert.equal(await evaluar('document.documentElement.scrollWidth <= window.innerWidth'), true, 'desbordamiento horizontal en móvil');
  capturas.push(await capturar('configuracion-390'));
  await tamano(1366);
  paso('Tras recargar se conservan los datos; en un móvil (390px) no hay desplazamiento horizontal');

  // ---------- Resto de páginas: sin errores ni CSP ----------
  const paginas = ['dashboard.html', 'mesas.html', 'reservas.html', 'pedidos.html', 'inventario.html', 'reportes.html', 'usuarios.html', 'cuenta.html'];
  for (const pagina of paginas) {
    await ir(pagina);
    await esperarQue(`!document.documentElement.classList.contains('verificando-sesion')`, `sesión en ${pagina}`);
    assert.equal(await evaluar(`!!document.querySelector('nav a[href="configuracion.html"]')`), true, `menú de ${pagina}`);
  }
  paso(`Las ${paginas.length} páginas restantes cargan con el nuevo enlace del menú`);

  // ---------- Empleado ----------
  await cerrarSesion(nav);
  await iniciarSesion(nav, EMPLEADO);
  assert.equal(await evaluar(`getComputedStyle(document.querySelector('a[href="configuracion.html"]')).display`), 'none');
  await nav.enviar('Page.navigate', { url: `${require('./soporte').URL_BASE}/configuracion.html` });
  await esperarQue(`location.pathname.endsWith('dashboard.html') && document.readyState === 'complete'`, 'redirección del Empleado');
  const api = await evaluar(`(async () => {
    const leer = await fetch('/api/configuracion');
    const datos = await leer.json();
    const escribir = await fetch('/api/configuracion', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(datos) });
    return { leer: leer.status, nombre: datos.nombre, escribir: escribir.status };
  })()`);
  assert.deepEqual(api, { leer: 200, nombre: 'Restaurante La Terraza', escribir: 403 });
  paso('Empleado: no ve el menú, la página lo devuelve al Dashboard, puede consultar la API pero no modificarla (403)');

  // ---------- Errores de JavaScript y CSP ----------
  await nav.recogerCsp();
  assert.deepEqual(nav.erroresJs, [], `errores de JavaScript: ${nav.erroresJs.join(' | ')}`);
  assert.deepEqual(nav.infraccionesCsp, [], `infracciones de CSP: ${nav.infraccionesCsp.join(' | ')}`);
  const csp = await evaluar(`fetch('/configuracion.html').then((r) => r.headers.get('content-security-policy'))`);
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /style-src 'self'/);
  paso('Sin errores de JavaScript ni infracciones de la CSP en ninguna página');

  return capturas;
}

(async () => {
  let nav;
  let bd;
  let codigo = 0;

  try {
    console.log('Prueba E2E de la Fase 0: configuración, dashboard, CSP (base restora_test)\n');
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
      try { console.error(`Captura del fallo: ${await nav.capturar('fallo-configuracion')}`); } catch { /* sin captura */ }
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

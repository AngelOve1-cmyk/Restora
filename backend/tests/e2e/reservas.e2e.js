/*
  Prueba de extremo a extremo (navegador real) del módulo de reservas.

  - Recrea la base restora_test y le carga mesas y un usuario.
  - Arranca el backend (puerto 3000, base restora_test).
  - La página la sirve el propio backend (mismo origen que la API).
  - Controla Chrome/Edge sin interfaz mediante el protocolo DevTools
    (WebSocket nativo de Node 22+; no requiere dependencias).

  Uso (desde backend/):  npm run test:e2e
  Requiere MariaDB en ejecución y el puerto 3000 libre.
  Variables opcionales: CHROME_PATH, E2E_CAPTURAS (carpeta de capturas).
*/
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env'), quiet: true });

const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const mysql = require('mysql2/promise');
const { fechaLocal, horaLocal, sumarDias, aMinutos, deMinutos } = require('../../utils/tiempo');

const RAIZ = path.join(__dirname, '..', '..', '..');
const BACKEND = path.join(RAIZ, 'backend');
// La página se sirve desde el propio backend (mismo origen que la API:
// la cookie de sesión HttpOnly se envía automáticamente).
const PUERTO_FRONT = 3000;
const PUERTO_CDP = 9333;
const API = 'http://localhost:3000/api';
const CAPTURAS = process.env.E2E_CAPTURAS || path.join(os.tmpdir(), 'restora-e2e');

const NAVEGADORES = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome'
].filter(Boolean);

const procesos = [];
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const FECHA = sumarDias(fechaLocal(), 5);

let pasos = 0;
function paso(texto) {
  pasos += 1;
  console.log(`  ✔ ${pasos}. ${texto}`);
}


/* ---------------- Preparación ---------------- */

async function prepararBase() {
  const r = spawnSync(process.execPath, ['scripts/prepararBaseTest.js'], { cwd: BACKEND, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`No se pudo preparar restora_test: ${r.stderr || r.stdout}`);

  const conexion = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD,
    database: 'restora_test'
  });
  await conexion.query(`INSERT INTO mesas (numero, capacidad, estado) VALUES
    (1, 2, 'Disponible'), (2, 4, 'Disponible'), (3, 4, 'Ocupada'), (4, 6, 'Disponible')`);
  await conexion.query(
    "INSERT INTO usuarios (nombre, email, password, rol) VALUES ('Admin E2E', 'e2e@restora.test', ?, 'Administrador')",
    [await bcrypt.hash('clave-e2e', 10)]
  );
  return conexion;
}

async function iniciarBackend() {
  try {
    await fetch('http://localhost:3000/');
    throw new Error('El puerto 3000 ya está en uso: detenga el backend antes de ejecutar la prueba E2E');
  } catch (error) {
    if (error.message.includes('puerto 3000')) throw error;
  }

  const proceso = spawn(process.execPath, ['app.js'], {
    cwd: BACKEND,
    env: { ...process.env, DB_NAME: 'restora_test', PORT: '3000' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  procesos.push(proceso);
  proceso.stderr.on('data', (d) => process.stderr.write(`[backend] ${d}`));

  for (let i = 0; i < 50; i++) {
    try { await fetch('http://localhost:3000/'); return; } catch { await esperar(100); }
  }
  throw new Error('El backend no arrancó');
}

/* ---------------- Cliente DevTools mínimo ---------------- */

async function abrirNavegador() {
  const ejecutable = NAVEGADORES.find((p) => fs.existsSync(p));
  if (!ejecutable) throw new Error('No se encontró Chrome ni Edge (defina CHROME_PATH)');

  const perfil = fs.mkdtempSync(path.join(os.tmpdir(), 'restora-chrome-'));
  const proceso = spawn(ejecutable, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${PUERTO_CDP}`, `--user-data-dir=${perfil}`,
    '--window-size=1366,900', 'about:blank'
  ], { stdio: 'ignore' });
  procesos.push(proceso);

  let objetivo;
  for (let i = 0; i < 100 && !objetivo; i++) {
    try {
      const lista = await (await fetch(`http://127.0.0.1:${PUERTO_CDP}/json/list`)).json();
      objetivo = lista.find((t) => t.type === 'page');
    } catch { /* aún arrancando */ }
    if (!objetivo) await esperar(100);
  }
  if (!objetivo) throw new Error('El navegador no respondió');

  const ws = new WebSocket(objetivo.webSocketDebuggerUrl);
  await new Promise((r, f) => { ws.onopen = r; ws.onerror = f; });

  let siguienteId = 0;
  const pendientes = new Map();
  const erroresConsola = [];

  ws.onmessage = ({ data }) => {
    const mensaje = JSON.parse(data);
    if (mensaje.id && pendientes.has(mensaje.id)) {
      const { resolver, rechazar } = pendientes.get(mensaje.id);
      pendientes.delete(mensaje.id);
      mensaje.error ? rechazar(new Error(mensaje.error.message)) : resolver(mensaje.result);
    } else if (mensaje.method === 'Runtime.exceptionThrown') {
      erroresConsola.push(mensaje.params.exceptionDetails.exception?.description || 'excepción');
    }
  };

  const enviar = (method, params = {}) => new Promise((resolver, rechazar) => {
    const id = ++siguienteId;
    pendientes.set(id, { resolver, rechazar });
    ws.send(JSON.stringify({ id, method, params }));
  });

  await enviar('Page.enable');
  await enviar('Runtime.enable');

  const evaluar = async (expresion) => {
    const r = await enviar('Runtime.evaluate', { expression: expresion, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`Error en página: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
    return r.result.value;
  };

  const esperarQue = async (expresion, descripcion, ms = 8000) => {
    const limite = Date.now() + ms;
    while (Date.now() < limite) {
      try { if (await evaluar(expresion)) return; } catch { /* página recargando */ }
      await esperar(100);
    }
    throw new Error(`Tiempo agotado esperando: ${descripcion}`);
  };

  const ir = async (pagina) => {
    await enviar('Page.navigate', { url: `http://127.0.0.1:${PUERTO_FRONT}/${pagina}` });
    await esperarQue(`location.pathname.endsWith('${pagina}') && document.readyState === 'complete'`, `cargar ${pagina}`);
    // Por si quedara algún confirm()/alert() nativo: se aceptan sin bloquear
    await evaluar('window.confirm = () => true; window.alert = () => {}');
  };

  const capturar = async (nombre) => {
    fs.mkdirSync(CAPTURAS, { recursive: true });
    const { data } = await enviar('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    const archivo = path.join(CAPTURAS, `${nombre}.png`);
    fs.writeFileSync(archivo, Buffer.from(data, 'base64'));
    return archivo;
  };

  return { enviar, evaluar, esperarQue, ir, capturar, erroresConsola, cerrar: () => ws.close() };
}


/* ---------------- Escenario ---------------- */

// Asigna un valor a un input y dispara los eventos que escucha la página
const poner = (id, valor) => `(() => {
  const e = document.getElementById(${JSON.stringify(id)});
  e.value = ${JSON.stringify(String(valor))};
  e.dispatchEvent(new Event('input', { bubbles: true }));
  e.dispatchEvent(new Event('change', { bubbles: true }));
})()`;

const clicEnBoton = (contenedor, texto) => `(() => {
  const b = [...document.querySelectorAll(${JSON.stringify(contenedor + ' button')})]
    .find((x) => x.textContent.trim() === ${JSON.stringify(texto)});
  if (!b) throw new Error('No existe el botón ' + ${JSON.stringify(texto)});
  b.click();
})()`;

const textoTarjetas = `[...document.querySelectorAll('#listaReservas .reservation-card')].map((c) => c.querySelector('h3').textContent)`;

// La API exige sesión: se inicia una vez y se reutiliza la cookie
let cookieApi = null;
async function cookieDeApi() {
  if (cookieApi) return cookieApi;
  const r = await fetch(`${API}/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'e2e@restora.test', password: 'clave-e2e' })
  });
  assert.equal(r.status, 200, 'login por API');
  cookieApi = r.headers.get('set-cookie').split(';')[0];
  return cookieApi;
}

async function crearPorApi(datos) {
  const r = await fetch(`${API}/reservas`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: await cookieDeApi() },
    body: JSON.stringify(datos)
  });
  assert.equal(r.status, 201, `crear por API: ${JSON.stringify(await r.clone().json())}`);
  return (await r.json()).reserva;
}

async function escenario(nav, bd) {
  const { evaluar, esperarQue, ir, capturar } = nav;
  const capturas = [];

  // Las acciones destructivas piden confirmación en la ventana propia de RESTORA
  const aceptarDialogo = async () => {
    const selector = ".modal.dialogo:not(.hidden) [data-dialogo-aceptar]";
    await esperarQue(`!!document.querySelector(${JSON.stringify(selector)})`, "ventana de confirmación");
    await evaluar(`document.querySelector(${JSON.stringify(selector)}).click()`);
  };

  // 1. Login real
  await ir('login.html');
  await evaluar(poner('email', 'e2e@restora.test'));
  await evaluar(poner('password', 'clave-e2e'));
  await evaluar(`document.getElementById('loginForm').requestSubmit()`);
  await esperarQue(`location.pathname.endsWith('dashboard.html')`, 'redirección al dashboard');
  paso('Inicio de sesión con usuario real y redirección al dashboard');

  // 2. Página de reservas vacía y configuración cargada
  await ir('reservas.html');
  await esperarQue(`document.getElementById('descripcionHorario').textContent.includes('11:00 a 21:00')`, 'configuración');
  await esperarQue(`document.getElementById('listaReservas').textContent.includes('No existen reservas')`, 'lista vacía');
  paso('Reservas carga la configuración del backend (horario 11:00 a 21:00, 120 min) y la lista vacía');

  // 3. Validación en el navegador
  await evaluar(`document.getElementById('btnNuevaReserva').click()`);
  await evaluar(`document.getElementById('formReserva').requestSubmit()`);
  const errores = await evaluar(`[...document.querySelectorAll('#formReserva .field-error')].filter((e) => e.textContent).length`);
  assert.ok(errores >= 6, `se esperaban al menos 6 errores de campo, hubo ${errores}`);
  const [[{ n: sinGuardar }]] = await bd.query('SELECT COUNT(*) n FROM reservas');
  assert.equal(sinGuardar, 0);
  paso(`Formulario vacío: ${errores} errores por campo y nada enviado al servidor`);

  // 4. Selector de mesas según disponibilidad y capacidad
  const nombreXss = '<img src=x onerror="window.__xss=1">';
  await evaluar(poner('clienteReserva', nombreXss));
  await evaluar(poner('telefonoReserva', '809-555-0101'));
  await evaluar(poner('personasReserva', 3));
  await evaluar(poner('fechaReserva', FECHA));
  await evaluar(poner('horaReserva', '19:00'));
  await esperarQue(`!document.getElementById('mesaReserva').disabled && document.getElementById('mesaReserva').options.length === 5`, 'mesas disponibles');
  const mesa1 = await evaluar(`(() => { const o = document.querySelector('#mesaReserva option[value="1"]'); return { disabled: o.disabled, texto: o.textContent }; })()`);
  assert.equal(mesa1.disabled, true);
  assert.match(mesa1.texto, /Capacidad insuficiente/);
  paso('El selector de mesas consulta la disponibilidad y deshabilita la mesa con capacidad insuficiente');

  // 5. Crear reserva (con nombre malicioso) y comprobar que se muestra como texto
  await evaluar(poner('mesaReserva', 2));
  await evaluar(poner('notasReserva', 'Cumpleaños'));
  await evaluar(`document.getElementById('formReserva').requestSubmit()`);
  await esperarQue(`document.getElementById('avisoReservas').classList.contains('aviso-exito')`, 'aviso de éxito');
  await esperarQue(`document.querySelectorAll('#listaReservas .reservation-card').length === 1`, 'tarjeta creada');
  assert.deepEqual(await evaluar(textoTarjetas), [nombreXss]);
  assert.equal(await evaluar(`document.querySelectorAll('#listaReservas img').length`), 0);
  assert.equal(await evaluar('window.__xss'), undefined);
  assert.equal(await evaluar(`document.getElementById('formularioReserva').classList.contains('hidden')`), true);
  const [[guardada]] = await bd.query("SELECT cliente, mesa_id, personas, notas, estado FROM reservas");
  assert.deepEqual({ ...guardada }, { cliente: nombreXss, mesa_id: 2, personas: 3, notas: 'Cumpleaños', estado: 'Pendiente' });
  capturas.push(await capturar('01-reserva-creada'));
  paso('Reserva creada desde el formulario, guardada en MariaDB y mostrada como texto (sin ejecutar HTML)');

  // 6. Mesas ocupadas en el horario aparecen deshabilitadas con el motivo
  await crearPorApi({ cliente: 'Otro Cliente', telefono: '809-555-0202', fecha: FECHA, hora: '20:00', personas: 2, mesa_id: 4 });
  await evaluar(`document.getElementById('btnNuevaReserva').click()`);
  await evaluar(poner('clienteReserva', 'Carla Méndez'));
  await evaluar(poner('telefonoReserva', '809-555-0303'));
  await evaluar(poner('personasReserva', 2));
  await evaluar(poner('fechaReserva', FECHA));
  await evaluar(poner('horaReserva', '19:30'));
  await esperarQue(`document.getElementById('ayudaMesa').textContent.includes('19:30 a 21:30')`, 'disponibilidad 19:30');
  const ocupadas = await evaluar(`[...document.querySelectorAll('#mesaReserva option:disabled')].map((o) => o.textContent)`);
  assert.equal(ocupadas.length, 2);
  assert.ok(ocupadas.some((t) => t.includes('Mesa 2') && t.includes('Reservada de 19:00 a 21:00')));
  assert.ok(ocupadas.some((t) => t.includes('Mesa 4') && t.includes('Reservada de 20:00 a 22:00')));
  capturas.push(await capturar('02-disponibilidad'));
  paso('Mesas con reservas solapadas aparecen deshabilitadas con el motivo ("Reservada de 19:00 a 21:00")');

  // 7. Conflicto en el último momento: otra persona reserva la misma mesa antes de guardar
  await evaluar(poner('mesaReserva', 3));
  await crearPorApi({ cliente: 'Se adelantó', telefono: '809-555-0404', fecha: FECHA, hora: '19:00', personas: 2, mesa_id: 3 });
  await evaluar(`document.getElementById('formReserva').requestSubmit()`);
  await esperarQue(`!document.getElementById('errorFormularioReserva').classList.contains('hidden')`, 'error de conflicto');
  assert.match(await evaluar(`document.getElementById('errorFormularioReserva').textContent`), /Mesa 3 ya tiene una reserva de 19:00 a 21:00/);
  await esperarQue(`document.querySelector('#mesaReserva option[value="3"]').disabled === true`, 'mesa 3 deshabilitada tras refrescar');
  paso('Conflicto simultáneo: el servidor responde 409, se muestra el motivo y el selector se actualiza');

  await evaluar(`document.getElementById('btnCancelarReserva').click()`);
  await evaluar(`document.getElementById('btnLimpiarFiltros').click()`);
  await esperarQue(`document.querySelectorAll('#listaReservas .reservation-card').length === 3`, 'tres reservas');

  // 8. Detalle y confirmación
  await evaluar(`(() => {
    const t = [...document.querySelectorAll('#listaReservas .reservation-card')].find((c) => c.querySelector('h3').textContent.startsWith('<img'));
    [...t.querySelectorAll('button')].find((b) => b.textContent === 'Ver detalle').click();
  })()`);
  await esperarQue(`!document.getElementById('detalleReserva').classList.contains('hidden')`, 'detalle visible');
  const detalle = await evaluar(`document.getElementById('contenidoDetalle').textContent`);
  assert.match(detalle, /Cumpleaños/);
  assert.match(detalle, /19:00 – 21:00 \(120 min\)/);
  await evaluar(clicEnBoton('#accionesDetalle', 'Confirmar'));
  await esperarQue(`document.getElementById('avisoReservas').textContent.includes('Confirmada')`, 'aviso confirmada');
  await esperarQue(`document.querySelector('#contenidoDetalle .reservation-status').textContent === 'Confirmada'`, 'detalle actualizado');
  const botonesDetalle = await evaluar(`[...document.querySelectorAll('#accionesDetalle button')].map((b) => b.textContent)`);
  assert.ok(!botonesDetalle.includes('Eliminar'), 'una reserva confirmada no se elimina directamente');
  assert.ok(!botonesDetalle.includes('Marcar completada'), 'aún no llegó la hora');
  capturas.push(await capturar('03-detalle-confirmada'));
  paso('Detalle completo; Pendiente -> Confirmada; "Eliminar" y "Completada" no se ofrecen todavía');

  // 9. Edición
  await evaluar(clicEnBoton('#accionesDetalle', 'Editar datos'));
  await esperarQue(`document.getElementById('tituloFormularioReserva').textContent.startsWith('Editar reserva')`, 'formulario de edición');
  await esperarQue(`document.getElementById('mesaReserva').value === '2'`, 'mesa actual seleccionada');
  assert.equal(await evaluar(`document.getElementById('grupoEstadoReserva').classList.contains('hidden')`), true);
  await evaluar(poner('clienteReserva', 'Cliente Editado'));
  await evaluar(poner('personasReserva', 4));
  await evaluar(`document.getElementById('formReserva').requestSubmit()`);
  await esperarQue(`${textoTarjetas}.includes('Cliente Editado')`, 'tarjeta editada');
  const [[editada]] = await bd.query("SELECT cliente, personas, estado FROM reservas WHERE cliente = 'Cliente Editado'");
  assert.deepEqual({ ...editada }, { cliente: 'Cliente Editado', personas: 4, estado: 'Confirmada' });
  paso('Edición guardada en la base de datos sin alterar el estado');

  // 10. Cancelar y eliminar
  await evaluar(`(() => {
    const t = [...document.querySelectorAll('#listaReservas .reservation-card')].find((c) => c.querySelector('h3').textContent === 'Cliente Editado');
    [...t.querySelectorAll('button')].find((b) => b.textContent === 'Ver detalle').click();
  })()`);
  await esperarQue(`document.getElementById('contenidoDetalle').textContent.includes('Cliente Editado')`, 'detalle editado');
  await evaluar(clicEnBoton('#accionesDetalle', 'Cancelar reserva'));
  await aceptarDialogo();
  await esperarQue(`document.querySelector('#contenidoDetalle .reservation-status')?.textContent === 'Cancelada'`, 'cancelada');
  await evaluar(clicEnBoton('#accionesDetalle', 'Eliminar'));
  await aceptarDialogo();
  await esperarQue(`!${textoTarjetas}.includes('Cliente Editado')`, 'tarjeta eliminada');
  assert.equal(await evaluar(`document.getElementById('detalleReserva').classList.contains('hidden')`), true);
  const [[{ n: restantes }]] = await bd.query('SELECT COUNT(*) n FROM reservas');
  assert.equal(restantes, 2);
  paso('Confirmada -> Cancelada -> eliminada (también desaparece de la base de datos)');

  // 11. Filtros
  await evaluar(poner('filtroTexto', 'adelant'));
  await esperarQue(`JSON.stringify(${textoTarjetas}) === JSON.stringify(['Se adelantó'])`, 'búsqueda por texto');
  await evaluar(`document.getElementById('btnLimpiarFiltros').click()`);
  await evaluar(poner('filtroEstado', 'Confirmada'));
  await esperarQue(`document.getElementById('listaReservas').textContent.includes('No hay reservas que coincidan')`, 'filtro por estado');
  paso('Filtros por texto y por estado');

  // 12. Persistencia tras recargar
  await ir('reservas.html');
  await esperarQue(`document.querySelectorAll('#listaReservas .reservation-card').length === 2`, 'reservas tras recargar');
  assert.deepEqual((await evaluar(textoTarjetas)).sort(), ['Otro Cliente', 'Se adelantó']);
  paso('Tras recargar la página las reservas siguen ahí (vienen de MariaDB)');

  // 13. Posible duplicado por teléfono: advertencia con datos, "No registrar" y confirmación
  const contar = async () => (await bd.query('SELECT COUNT(*) n FROM reservas'))[0][0].n;
  const antesDuplicado = await contar();

  await evaluar(`document.getElementById('btnNuevaReserva').click()`);
  await evaluar(poner('clienteReserva', 'Familia de Otro Cliente'));
  await evaluar(poner('telefonoReserva', '+1 (809) 555-0202'));   // mismo número que "Otro Cliente"
  await evaluar(poner('personasReserva', 4));
  await evaluar(poner('fechaReserva', FECHA));
  await evaluar(poner('horaReserva', '19:30'));
  await esperarQue(`document.querySelector('#mesaReserva option[value="2"]') && !document.querySelector('#mesaReserva option[value="2"]').disabled`, 'mesa 2 libre');
  await evaluar(poner('mesaReserva', 2));
  await evaluar(`document.getElementById('formReserva').requestSubmit()`);
  await esperarQue(`!document.getElementById('advertenciaDuplicado').classList.contains('hidden')`, 'advertencia de duplicado');
  const textoAdvertencia = await evaluar(`document.getElementById('advertenciaDuplicado').textContent`);
  assert.match(textoAdvertencia, /Otro Cliente/);
  assert.match(textoAdvertencia, /20:00–22:00/);
  assert.match(textoAdvertencia, /Mesa 4/);
  assert.equal(await contar(), antesDuplicado, 'la advertencia no guarda nada');
  capturas.push(await capturar('04-advertencia-duplicado'));

  await evaluar(`document.getElementById('btnDescartarDuplicado').click()`);
  await esperarQue(`document.getElementById('advertenciaDuplicado').classList.contains('hidden')`, 'advertencia oculta');
  assert.match(await evaluar(`document.getElementById('errorFormularioReserva').textContent`), /no se registró/);
  assert.equal(await contar(), antesDuplicado);

  // Volver a guardar y confirmar con DOBLE CLIC
  await evaluar(`document.getElementById('formReserva').requestSubmit()`);
  await esperarQue(`!document.getElementById('advertenciaDuplicado').classList.contains('hidden')`, 'advertencia otra vez');
  await evaluar(`(() => { const b = document.getElementById('btnConfirmarDuplicado'); b.click(); b.click(); })()`);
  await esperarQue(`document.getElementById('avisoReservas').textContent.includes('Familia de Otro Cliente')`, 'reserva confirmada registrada');
  await esperar(500);   // margen por si un segundo envío llegara tarde
  assert.equal(await contar(), antesDuplicado + 1, 'el doble clic no debe crear dos reservas');
  paso('Duplicado por teléfono: muestra la reserva existente; "No registrar" no guarda; confirmar con doble clic crea una sola');

  // 14. Reservas por cerrar
  await bd.query(`INSERT INTO reservas (cliente, telefono, fecha, hora, personas, mesa_id, estado) VALUES
    ('Cena de Ayer', '809-555-0505', ?, '20:00:00', 2, 1, 'Confirmada'),
    ('Nunca Confirmó', '809-555-0606', ?, '13:00:00', 2, 2, 'Pendiente')`,
    [sumarDias(fechaLocal(), -1), sumarDias(fechaLocal(), -2)]);
  await ir('reservas.html');
  await esperarQue(`!document.getElementById('panelPorCerrar').classList.contains('hidden')`, 'panel por cerrar');
  assert.match(await evaluar(`document.getElementById('resumenPorCerrar').textContent`), /^2 reservas por cerrar/);
  await evaluar(`document.getElementById('btnVerPorCerrar').click()`);
  await esperarQue(`document.querySelectorAll('#listaPorCerrar .por-cerrar-fila').length === 2`, 'filas por cerrar');

  const botonesFila = (cliente) => `[...document.querySelectorAll('#listaPorCerrar .por-cerrar-fila')]
    .find((f) => f.querySelector('strong').textContent === ${JSON.stringify(cliente)})`;
  const accionesConfirmada = await evaluar(`[...${botonesFila('Cena de Ayer')}.querySelectorAll('button')].map((b) => b.textContent)`);
  assert.deepEqual(accionesConfirmada, ['Completada', 'No asistió', 'Cancelar', 'Ver detalle']);
  const accionesPendiente = await evaluar(`[...${botonesFila('Nunca Confirmó')}.querySelectorAll('button')].map((b) => b.textContent)`);
  assert.deepEqual(accionesPendiente, ['Confirmar', 'Cancelar', 'Ver detalle']);
  capturas.push(await capturar('05-por-cerrar'));

  await evaluar(`[...${botonesFila('Cena de Ayer')}.querySelectorAll('button')].find((b) => b.textContent === 'Completada').click()`);
  await esperarQue(`document.getElementById('resumenPorCerrar').textContent.startsWith('1 reserva por cerrar')`, 'queda una');
  await evaluar(`[...${botonesFila('Nunca Confirmó')}.querySelectorAll('button')].find((b) => b.textContent === 'Cancelar').click()`);
  await aceptarDialogo();
  await esperarQue(`document.getElementById('panelPorCerrar').classList.contains('hidden')`, 'panel oculto');
  const [cerradas] = await bd.query("SELECT cliente, estado FROM reservas WHERE cliente IN ('Cena de Ayer', 'Nunca Confirmó') ORDER BY cliente");
  assert.deepEqual(cerradas.map((r) => `${r.cliente}:${r.estado}`), ['Cena de Ayer:Completada', 'Nunca Confirmó:Cancelada']);
  paso('Reservas por cerrar: indicador, acciones según las reglas de transición y cierre manual');

  // 15. Mesas: estado físico y reservas del día por separado, con alertas
  const minutos = aMinutos(horaLocal());
  const hayHorario = minutos >= 30 && minutos + 20 < 24 * 60;
  if (hayHorario) {
    await bd.query(`INSERT INTO reservas (cliente, telefono, fecha, hora, personas, mesa_id, estado) VALUES
      ('Llega Pronto', '809-555-0707', ?, ?, 2, 1, 'Confirmada'),
      ('Ya Sentado', '809-555-0808', ?, ?, 2, 3, 'Confirmada')`,
      [fechaLocal(), deMinutos(minutos + 20), fechaLocal(), deMinutos(minutos - 30)]);
  }

  await ir('mesas.html');
  await esperarQue(`document.querySelectorAll('#listaMesas .table-card').length === 4`, 'tarjetas de mesas');
  const opcionesEstado = await evaluar(`[...document.querySelectorAll('#estadoMesa option')].map((o) => o.value)`);
  assert.deepEqual(opcionesEstado, ['Disponible', 'Ocupada']);

  const tarjeta = (n) => `[...document.querySelectorAll('#listaMesas .table-card')].find((t) => t.querySelector('h3').textContent === 'Mesa ${n}')`;

  if (hayHorario) {
    const mesa1 = await evaluar(`(() => { const t = ${tarjeta(1)}; return {
      fisico: t.querySelector('.mesa-estado-fisico span').textContent,
      reservas: t.querySelector('.mesa-reservas').textContent,
      alerta: t.querySelector('.mesa-alerta')?.className + ' | ' + t.querySelector('.mesa-alerta')?.textContent }; })()`);
    assert.equal(mesa1.fisico, 'Disponible');
    assert.match(mesa1.reservas, /Llega Pronto · 2 pers\. · Confirmada \(próxima\)/);
    assert.match(mesa1.alerta, /alerta-aviso \| Reserva en (19|20) min: Llega Pronto/);

    const mesa3 = await evaluar(`(() => { const t = ${tarjeta(3)}; return {
      fisico: t.querySelector('.mesa-estado-fisico span').textContent,
      alerta: t.querySelector('.mesa-alerta')?.className + ' | ' + t.querySelector('.mesa-alerta')?.textContent }; })()`);
    assert.equal(mesa3.fisico, 'Ocupada');
    assert.match(mesa3.alerta, /alerta-conflicto \| Ocupada con reserva en curso de Ya Sentado/);
  }

  const mesa2 = await evaluar(`(() => { const t = ${tarjeta(2)}; return { reservas: t.querySelector('.mesa-reservas').textContent, alerta: !!t.querySelector('.mesa-alerta') }; })()`);
  assert.match(mesa2.reservas, /Sin reservas pendientes hoy/, 'una reserva de otro día no aparece');
  assert.equal(mesa2.alerta, false);
  capturas.push(await capturar('06-mesas-reservas-del-dia'));

  const [mesasFisicas] = await bd.query('SELECT estado FROM mesas ORDER BY id');
  assert.deepEqual(mesasFisicas.map((m) => m.estado), ['Disponible', 'Disponible', 'Ocupada', 'Disponible'],
    'las reservas no modificaron el estado físico de ninguna mesa');
  paso(hayHorario
    ? 'Mesas: estado físico ("Ahora") y reservas de hoy por separado; aviso de próxima y conflicto si está ocupada'
    : 'Mesas: estado físico y reservas de hoy por separado (alertas no probadas: fuera de horario)');

  // 16. El CRUD de Mesas sigue funcionando desde la interfaz
  await evaluar(`[...${tarjeta(2)}.querySelectorAll('button')].find((b) => b.textContent === 'Editar').click()`);
  await esperarQue(`!document.getElementById('formularioMesa').classList.contains('hidden')`, 'formulario de mesa');
  assert.equal(await evaluar(`document.getElementById('capacidadMesa').value`), '4');
  await evaluar(poner('capacidadMesa', 5));
  await evaluar(`document.getElementById('formMesa').requestSubmit()`);
  await esperarQue(`${tarjeta(2)}?.textContent.includes('Capacidad: 5 personas')`, 'mesa editada');
  const [[mesaEditada]] = await bd.query('SELECT capacidad, estado FROM mesas WHERE id = 2');
  assert.deepEqual({ ...mesaEditada }, { capacidad: 5, estado: 'Disponible' });
  paso('Edición de una mesa desde la interfaz: el CRUD de Mesas sigue funcionando');

  assert.deepEqual(nav.erroresConsola, [], `errores de JavaScript en la página: ${nav.erroresConsola.join(' | ')}`);
  paso('Sin errores de JavaScript en la consola del navegador');

  return capturas;
}


/* ---------------- Ejecución ---------------- */

(async () => {
  let nav;
  let bd;
  let codigo = 0;

  try {
    console.log('Prueba E2E del módulo de reservas (base restora_test)\n');
    bd = await prepararBase();
    await iniciarBackend();
    nav = await abrirNavegador();

    const capturas = await escenario(nav, bd);
    console.log(`\nE2E OK: ${pasos} pasos superados.`);
    console.log(`Capturas: ${capturas.join(', ')}`);

  } catch (error) {
    codigo = 1;
    console.error(`\n✖ E2E FALLÓ en el paso ${pasos + 1}: ${error.message}`);
    if (nav) {
      try { console.error(`Captura del fallo: ${await nav.capturar('fallo')}`); } catch { /* sin captura */ }
    }

  } finally {
    if (nav) {
      try { await nav.enviar('Browser.close'); } catch { /* ya cerrado */ }
      nav.cerrar();
    }
    if (bd) await bd.end();
    for (const p of procesos) { try { p.kill(); } catch { /* terminado */ } }
    process.exit(codigo);
  }
})();

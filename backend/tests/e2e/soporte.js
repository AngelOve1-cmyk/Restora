/*
  Soporte para las pruebas de extremo a extremo (navegador real):
  base restora_test, backend en el puerto 3000 y un cliente mínimo
  del protocolo DevTools de Chrome/Edge (WebSocket nativo de Node 22+,
  sin dependencias).

  Además de lo que hace la prueba de reservas, registra:
  - excepciones de JavaScript de la página;
  - infracciones de la política de seguridad de contenidos (CSP),
    escuchando el evento "securitypolicyviolation" en cada página.
*/
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const mysql = require('mysql2/promise');

const BACKEND = path.join(__dirname, '..', '..');
const BASE_PRUEBAS = 'restora_test';
const PUERTO = 3000;
const PUERTO_CDP = 9333;
const URL_BASE = `http://127.0.0.1:${PUERTO}`;

const NAVEGADORES = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome'
].filter(Boolean);

const procesos = [];
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

// Recrea restora_test desde database/restora.sql y devuelve una conexión a ella
async function prepararBase() {
  const r = spawnSync(process.execPath, ['scripts/prepararBaseTest.js'], { cwd: BACKEND, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`No se pudo preparar ${BASE_PRUEBAS}: ${r.stderr || r.stdout}`);

  const conexion = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD,
    database: BASE_PRUEBAS
  });
  const [[{ base }]] = await conexion.query('SELECT DATABASE() AS base');
  if (base !== BASE_PRUEBAS) throw new Error(`Conectado a ${base}: la prueba E2E solo usa ${BASE_PRUEBAS}`);
  return conexion;
}

async function iniciarBackend() {
  try {
    await fetch(`${URL_BASE}/`);
    throw new Error(`El puerto ${PUERTO} ya está en uso: detenga el backend antes de ejecutar la prueba E2E`);
  } catch (error) {
    if (error.message.includes('ya está en uso')) throw error;
  }

  const proceso = spawn(process.execPath, ['app.js'], {
    cwd: BACKEND,
    env: { ...process.env, DB_NAME: BASE_PRUEBAS, PORT: String(PUERTO) },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  procesos.push(proceso);
  proceso.stderr.on('data', (d) => process.stderr.write(`[backend] ${d}`));

  for (let i = 0; i < 50; i++) {
    try { await fetch(`${URL_BASE}/`); return; } catch { await esperar(100); }
  }
  throw new Error('El backend no arrancó');
}

// Se ejecuta en cada documento antes que sus scripts (no lo limita la CSP de la página)
const OBSERVADOR_CSP = `
  window.__infraccionesCsp = [];
  document.addEventListener('securitypolicyviolation', (e) => {
    window.__infraccionesCsp.push(e.violatedDirective + ' -> ' + (e.blockedURI || 'inline'));
  });
`;

async function abrirNavegador({ ancho = 1366, alto = 900, capturas } = {}) {
  const ejecutable = NAVEGADORES.find((p) => fs.existsSync(p));
  if (!ejecutable) throw new Error('No se encontró Chrome ni Edge (defina CHROME_PATH)');

  const perfil = fs.mkdtempSync(path.join(os.tmpdir(), 'restora-chrome-'));
  const proceso = spawn(ejecutable, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${PUERTO_CDP}`, `--user-data-dir=${perfil}`,
    `--window-size=${ancho},${alto}`, 'about:blank'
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
  const erroresJs = [];
  const infraccionesCsp = [];

  ws.onmessage = ({ data }) => {
    const mensaje = JSON.parse(data);
    if (mensaje.id && pendientes.has(mensaje.id)) {
      const { resolver, rechazar } = pendientes.get(mensaje.id);
      pendientes.delete(mensaje.id);
      mensaje.error ? rechazar(new Error(mensaje.error.message)) : resolver(mensaje.result);
    } else if (mensaje.method === 'Runtime.exceptionThrown') {
      erroresJs.push(mensaje.params.exceptionDetails.exception?.description || mensaje.params.exceptionDetails.text || 'excepción');
    } else if (mensaje.method === 'Log.entryAdded' && /Content Security Policy/i.test(mensaje.params.entry.text)) {
      infraccionesCsp.push(mensaje.params.entry.text);
    }
  };

  const enviar = (method, params = {}) => new Promise((resolver, rechazar) => {
    const id = ++siguienteId;
    pendientes.set(id, { resolver, rechazar });
    ws.send(JSON.stringify({ id, method, params }));
  });

  await enviar('Page.enable');
  await enviar('Runtime.enable');
  await enviar('Log.enable');
  await enviar('Page.addScriptToEvaluateOnNewDocument', { source: OBSERVADOR_CSP });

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

  // Recoge las infracciones de CSP de la página actual antes de salir de ella
  const recogerCsp = async () => {
    try {
      const lista = await evaluar('window.__infraccionesCsp || []');
      infraccionesCsp.push(...lista);
    } catch { /* sin página */ }
  };

  const ir = async (pagina) => {
    await recogerCsp();
    await enviar('Page.navigate', { url: `${URL_BASE}/${pagina}` });
    const nombre = pagina.split('?')[0];
    await esperarQue(`location.pathname.endsWith('${nombre}') && document.readyState === 'complete'`, `cargar ${pagina}`);
  };

  const tamano = (anchoNuevo, altoNuevo = alto, movil = false) => enviar('Emulation.setDeviceMetricsOverride', {
    width: anchoNuevo, height: altoNuevo, deviceScaleFactor: 1, mobile: movil
  });

  const capturar = async (nombre) => {
    const carpeta = capturas || path.join(os.tmpdir(), 'restora-e2e');
    fs.mkdirSync(carpeta, { recursive: true });
    const { data } = await enviar('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    const archivo = path.join(carpeta, `${nombre}.png`);
    fs.writeFileSync(archivo, Buffer.from(data, 'base64'));
    return archivo;
  };

  return {
    enviar, evaluar, esperarQue, ir, tamano, capturar, recogerCsp, erroresJs, infraccionesCsp,
    cerrar: () => ws.close()
  };
}

// Asigna un valor a un campo y dispara los eventos que escucha la página
const poner = (id, valor) => `(() => {
  const e = document.getElementById(${JSON.stringify(id)});
  if (!e) throw new Error('No existe el campo ' + ${JSON.stringify(id)});
  e.value = ${JSON.stringify(String(valor))};
  e.dispatchEvent(new Event('input', { bubbles: true }));
  e.dispatchEvent(new Event('change', { bubbles: true }));
})()`;

function terminarProcesos() {
  for (const p of procesos) { try { p.kill(); } catch { /* terminado */ } }
}

module.exports = {
  URL_BASE, prepararBase, iniciarBackend, abrirNavegador, poner, esperar, terminarProcesos
};

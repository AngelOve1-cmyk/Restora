/*
  Límite de intentos fallidos de inicio de sesión (en memoria).
  Tras LOGIN_MAX_INTENTOS fallos con la misma IP y el mismo correo,
  se rechazan nuevos intentos durante LOGIN_BLOQUEO_MIN minutos.
  Un inicio de sesión correcto reinicia el contador.
*/
const cfg = require('../config/seguridad');

const intentos = new Map();   // clave -> { fallos, desde, bloqueadoHasta }

const clave = (ip, email) => `${ip}|${email}`;

function segundosDeBloqueo(ip, email) {
  const registro = intentos.get(clave(ip, email));
  if (!registro || !registro.bloqueadoHasta) return 0;
  const restante = Math.ceil((registro.bloqueadoHasta - Date.now()) / 1000);
  if (restante <= 0) {
    intentos.delete(clave(ip, email));
    return 0;
  }
  return restante;
}

function registrarFallo(ip, email) {
  const ahora = Date.now();
  const ventana = cfg.LOGIN_BLOQUEO_MIN * 60 * 1000;
  const k = clave(ip, email);
  let registro = intentos.get(k);
  if (!registro || ahora - registro.desde > ventana) registro = { fallos: 0, desde: ahora, bloqueadoHasta: 0 };
  registro.fallos += 1;
  if (registro.fallos >= cfg.LOGIN_MAX_INTENTOS) registro.bloqueadoHasta = ahora + ventana;
  intentos.set(k, registro);

  // Evita que el mapa crezca sin límite
  if (intentos.size > 10000) {
    for (const [k2, r] of intentos) if (ahora - r.desde > ventana && r.bloqueadoHasta < ahora) intentos.delete(k2);
  }
}

function registrarExito(ip, email) {
  intentos.delete(clave(ip, email));
}

function reiniciar() {
  intentos.clear();
}

module.exports = { segundosDeBloqueo, registrarFallo, registrarExito, reiniciar };

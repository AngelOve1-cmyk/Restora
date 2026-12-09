/*
  Sesiones del servidor.

  - Al iniciar sesión se genera un token aleatorio de 256 bits. El
    navegador lo recibe en una cookie HttpOnly (JavaScript no puede
    leerla) y SameSite=Strict (no se envía desde otros sitios).
  - En la base de datos solo se guarda el hash SHA-256 del token.
  - Una sesión es válida mientras el usuario siga activo, no se haya
    superado el tiempo de inactividad y no se haya superado la
    duración máxima. Cerrar sesión borra la fila: el token deja de
    servir de inmediato, aunque alguien lo hubiera copiado.
*/
const crypto = require('crypto');
const pool = require('../config/database');
const cfg = require('../config/seguridad');

const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

async function crearSesion(usuarioId, req) {
  const token = crypto.randomBytes(32).toString('base64url');
  await pool.query(
    'INSERT INTO sesiones (usuario_id, token_hash, ip, agente) VALUES (?, ?, ?, ?)',
    [usuarioId, hashToken(token), (req.ip || '').slice(0, 45), (req.get('user-agent') || '').slice(0, 255)]
  );
  // Limpieza de sesiones caducadas (de cualquier usuario)
  await pool.query(
    `DELETE FROM sesiones
      WHERE ultimo_uso < NOW() - INTERVAL ? MINUTE OR creado_en < NOW() - INTERVAL ? HOUR`,
    [cfg.SESION_INACTIVIDAD_MIN, cfg.SESION_MAX_HORAS]
  );
  return token;
}

// Devuelve { sesion_id, token_hash, usuario } o null si no es válida
async function buscarSesion(token) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 100) return null;
  const tokenHash = hashToken(token);

  const [filas] = await pool.query(
    `SELECT s.id AS sesion_id, s.ultimo_uso < NOW() - INTERVAL 1 MINUTE AS renovar,
            u.id, u.nombre, u.email, u.rol
       FROM sesiones s JOIN usuarios u ON u.id = s.usuario_id
      WHERE s.token_hash = ?
        AND u.activo = 1
        AND s.ultimo_uso >= NOW() - INTERVAL ? MINUTE
        AND s.creado_en >= NOW() - INTERVAL ? HOUR`,
    [tokenHash, cfg.SESION_INACTIVIDAD_MIN, cfg.SESION_MAX_HORAS]
  );
  if (filas.length === 0) return null;

  const fila = filas[0];
  // Actualiza la actividad como mucho una vez por minuto
  if (fila.renovar) await pool.query('UPDATE sesiones SET ultimo_uso = NOW() WHERE id = ?', [fila.sesion_id]);

  return {
    sesion_id: fila.sesion_id,
    token_hash: tokenHash,
    usuario: { id: fila.id, nombre: fila.nombre, email: fila.email, rol: fila.rol }
  };
}

async function cerrarSesion(token) {
  if (typeof token !== 'string') return;
  await pool.query('DELETE FROM sesiones WHERE token_hash = ?', [hashToken(token)]);
}

// Cierra todas las sesiones de un usuario (opcionalmente salvo una)
async function cerrarSesionesDeUsuario(conexion, usuarioId, exceptoSesionId = null) {
  await conexion.query(
    'DELETE FROM sesiones WHERE usuario_id = ? AND id <> ?',
    [usuarioId, exceptoSesionId ?? 0]
  );
}

/* ---------------- Cookies ---------------- */

function leerCookie(req, nombre) {
  const cabecera = req.headers.cookie;
  if (!cabecera) return null;
  for (const parte of cabecera.split(';')) {
    const i = parte.indexOf('=');
    if (i > 0 && parte.slice(0, i).trim() === nombre) {
      try { return decodeURIComponent(parte.slice(i + 1).trim()); } catch { return null; }
    }
  }
  return null;
}

function atributosCookie(maxAge) {
  return [
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${maxAge}`,
    cfg.COOKIE_SEGURA ? 'Secure' : null
  ].filter(Boolean).join('; ');
}

function enviarCookieSesion(res, token) {
  res.append('Set-Cookie', `${cfg.NOMBRE_COOKIE}=${token}; ${atributosCookie(cfg.SESION_MAX_HORAS * 3600)}`);
}

function borrarCookieSesion(res) {
  res.append('Set-Cookie', `${cfg.NOMBRE_COOKIE}=; ${atributosCookie(0)}`);
}

const tokenDeLaPeticion = (req) => leerCookie(req, cfg.NOMBRE_COOKIE);

module.exports = {
  crearSesion, buscarSesion, cerrarSesion, cerrarSesionesDeUsuario,
  enviarCookieSesion, borrarCookieSesion, tokenDeLaPeticion
};

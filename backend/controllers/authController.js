/*
  Autenticación: inicio y cierre de sesión, sesión actual y cambio
  de la propia contraseña. Ver docs/seguridad.md.
*/
const bcrypt = require('bcryptjs');
const pool = require('../config/database');
const cfg = require('../config/seguridad');
const limitador = require('../utils/limitadorLogin');
const { conTransaccion } = require('../utils/transaccion');
const { ErrorHttp, responderError } = require('../utils/errores');
const { validarPassword } = require('../validators/usuariosValidator');
const {
  crearSesion, cerrarSesion, cerrarSesionesDeUsuario, enviarCookieSesion, borrarCookieSesion, tokenDeLaPeticion
} = require('../utils/sesiones');

// Hash de una contraseña cualquiera: se compara cuando el correo no
// existe, para que la respuesta tarde lo mismo y no revele qué correos
// están registrados.
const HASH_FICTICIO = bcrypt.hashSync('restora-usuario-inexistente', 10);

const CREDENCIALES_INCORRECTAS = 'Correo o contraseña incorrectos';

const login = async (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
      return res.status(400).json({ mensaje: 'Correo y contraseña son obligatorios' });
    }
    if (email.length > 150 || password.length > 200) {
      return res.status(401).json({ mensaje: CREDENCIALES_INCORRECTAS });
    }

    const correo = email.trim().toLowerCase();
    const ip = req.ip || '';

    const espera = limitador.segundosDeBloqueo(ip, correo);
    if (espera > 0) {
      res.set('Retry-After', String(espera));
      return res.status(429).json({
        mensaje: `Demasiados intentos fallidos. Intente de nuevo en ${Math.ceil(espera / 60)} minuto(s).`,
        codigo: 'demasiados_intentos'
      });
    }

    const [filas] = await pool.query(
      'SELECT id, nombre, email, password, rol, activo FROM usuarios WHERE email = ?', [correo]
    );
    const usuario = filas[0];
    const coincide = await bcrypt.compare(password, usuario ? usuario.password : HASH_FICTICIO);

    if (!usuario || !coincide) {
      limitador.registrarFallo(ip, correo);
      return res.status(401).json({ mensaje: CREDENCIALES_INCORRECTAS });
    }
    if (!usuario.activo) {
      // Solo se informa de que está desactivada si la contraseña es correcta
      return res.status(403).json({ mensaje: 'La cuenta está desactivada. Consulte con el administrador.', codigo: 'cuenta_inactiva' });
    }

    limitador.registrarExito(ip, correo);
    const token = await crearSesion(usuario.id, req);
    await pool.query('UPDATE usuarios SET ultimo_acceso = NOW() WHERE id = ?', [usuario.id]);

    enviarCookieSesion(res, token);
    res.json({
      mensaje: 'Inicio de sesión correcto',
      usuario: { id: usuario.id, nombre: usuario.nombre, email: usuario.email, rol: usuario.rol },
      sesion: { inactividad_minutos: cfg.SESION_INACTIVIDAD_MIN, duracion_maxima_horas: cfg.SESION_MAX_HORAS }
    });
  } catch (error) {
    responderError(res, error, 'Error al iniciar sesión');
  }
};

const logout = async (req, res) => {
  try {
    await cerrarSesion(tokenDeLaPeticion(req));
    borrarCookieSesion(res);
    res.json({ mensaje: 'Sesión cerrada' });
  } catch (error) {
    responderError(res, error, 'Error al cerrar sesión');
  }
};

// Requiere sesión (lo comprueba el middleware)
const sesionActual = (req, res) => {
  res.json({
    usuario: req.usuario,
    sesion: { inactividad_minutos: cfg.SESION_INACTIVIDAD_MIN, duracion_maxima_horas: cfg.SESION_MAX_HORAS }
  });
};

/*
  Cambio de la propia contraseña. Exige la contraseña actual y cierra
  las demás sesiones del usuario (la actual sigue abierta).
*/
const cambiarMiPassword = async (req, res) => {
  try {
    const { actual, nueva } = req.body || {};
    if (typeof actual !== 'string' || !actual) {
      throw new ErrorHttp(400, 'Indique su contraseña actual', { errores: { actual: 'Indique su contraseña actual' } });
    }
    const errores = validarPassword(nueva, 'nueva');
    if (Object.keys(errores).length) throw new ErrorHttp(400, Object.values(errores)[0], { errores });
    if (actual === nueva) {
      throw new ErrorHttp(400, 'La nueva contraseña debe ser distinta de la actual', { errores: { nueva: 'Debe ser distinta de la actual' } });
    }

    const [[usuario]] = await pool.query('SELECT password FROM usuarios WHERE id = ?', [req.usuario.id]);
    if (!usuario || !(await bcrypt.compare(actual, usuario.password))) {
      throw new ErrorHttp(400, 'La contraseña actual no es correcta', { errores: { actual: 'La contraseña actual no es correcta' } });
    }

    const hash = await bcrypt.hash(nueva, cfg.BCRYPT_COSTE);
    await conTransaccion(async (conexion) => {
      await conexion.query('UPDATE usuarios SET password = ? WHERE id = ?', [hash, req.usuario.id]);
      await cerrarSesionesDeUsuario(conexion, req.usuario.id, req.sesion.id);
    });
    res.json({ mensaje: 'Contraseña actualizada. Se cerraron sus otras sesiones abiertas.' });
  } catch (error) {
    responderError(res, error, 'Error al cambiar la contraseña');
  }
};

module.exports = { login, logout, sesionActual, cambiarMiPassword };

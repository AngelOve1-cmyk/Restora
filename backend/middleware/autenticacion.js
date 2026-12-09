/*
  Protección de la API.
  - requiereSesion: exige una sesión válida (401 si no la hay) y deja
    el usuario en req.usuario.
  - soloRoles(...roles): exige uno de los roles indicados (403).
*/
const { buscarSesion, tokenDeLaPeticion, borrarCookieSesion } = require('../utils/sesiones');
const { ROL_ADMINISTRADOR } = require('../config/seguridad');

async function requiereSesion(req, res, next) {
  try {
    const token = tokenDeLaPeticion(req);
    const sesion = token ? await buscarSesion(token) : null;
    if (!sesion) {
      // Con cookie pero inválida: caducó o se cerró (en otra pestaña, por
      // desactivación o por cambio de contraseña)
      if (token) {
        borrarCookieSesion(res);
        return res.status(401).json({ mensaje: 'Su sesión ha caducado. Inicie sesión de nuevo.', codigo: 'sesion_expirada' });
      }
      return res.status(401).json({ mensaje: 'Debe iniciar sesión para continuar', codigo: 'sesion_requerida' });
    }
    req.usuario = sesion.usuario;
    req.sesion = { id: sesion.sesion_id };
    next();
  } catch (error) {
    next(error);
  }
}

function soloRoles(...roles) {
  return (req, res, next) => {
    if (!req.usuario || !roles.includes(req.usuario.rol)) {
      return res.status(403).json({ mensaje: 'No tiene permisos para realizar esta operación', codigo: 'sin_permiso' });
    }
    next();
  };
}

const soloAdministrador = soloRoles(ROL_ADMINISTRADOR);

module.exports = { requiereSesion, soloRoles, soloAdministrador };

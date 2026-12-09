const { texto } = require('./comunes');
const { ROLES } = require('../config/seguridad');

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/*
  Política de contraseñas: 8 a 72 caracteres (bcrypt solo usa los
  primeros 72 bytes), con al menos una letra y un número.
*/
function validarPassword(password, campo = 'password') {
  if (typeof password !== 'string' || password.length === 0) return { [campo]: 'La contraseña es obligatoria' };
  if (password.length < 8) return { [campo]: 'La contraseña debe tener al menos 8 caracteres' };
  if (Buffer.byteLength(password, 'utf8') > 72) return { [campo]: 'La contraseña es demasiado larga (máximo 72 caracteres)' };
  if (!/[A-Za-zÁÉÍÓÚÑáéíóúñ]/.test(password) || !/\d/.test(password)) {
    return { [campo]: 'La contraseña debe incluir al menos una letra y un número' };
  }
  return {};
}

/*
  Datos de un usuario. Al crear se exige la contraseña; al editar no
  se acepta (se cambia con su propio endpoint).
*/
function validarUsuario(body = {}, { creando }) {
  const errores = {};
  const datos = {};

  const nombre = texto(body.nombre, { nombre: 'El nombre', max: 100, obligatorio: true });
  if (nombre.error) errores.nombre = nombre.error; else datos.nombre = nombre.valor;

  if (typeof body.email !== 'string' || !EMAIL.test(body.email.trim()) || body.email.trim().length > 150) {
    errores.email = 'Correo electrónico no válido';
  } else {
    datos.email = body.email.trim().toLowerCase();
  }

  if (!ROLES.includes(body.rol)) errores.rol = `El rol debe ser: ${ROLES.join(' o ')}`;
  else datos.rol = body.rol;

  if (body.activo === undefined) {
    datos.activo = creando ? true : undefined;
  } else if (typeof body.activo !== 'boolean') {
    errores.activo = 'El campo activo debe ser verdadero o falso';
  } else {
    datos.activo = body.activo;
  }

  if (creando) Object.assign(errores, validarPassword(body.password));
  else if (body.password !== undefined) errores.password = 'La contraseña se cambia desde "Cambiar contraseña"';

  return { errores, datos };
}

module.exports = { validarUsuario, validarPassword, EMAIL };

/*
  Configuración de autenticación y sesiones.
  Valores por defecto seguros; se pueden ajustar en backend/.env.
*/

const ROLES = ['Administrador', 'Empleado'];
const ROL_ADMINISTRADOR = 'Administrador';

function numero(nombre, porDefecto, min, max) {
  const valor = process.env[nombre] === undefined ? porDefecto : Number(process.env[nombre]);
  if (!Number.isInteger(valor) || valor < min || valor > max) {
    throw new Error(`${nombre} debe ser un entero entre ${min} y ${max}`);
  }
  return valor;
}

module.exports = {
  ROLES,
  ROL_ADMINISTRADOR,

  // La sesión caduca tras este tiempo SIN actividad...
  SESION_INACTIVIDAD_MIN: numero('SESION_INACTIVIDAD_MIN', 120, 5, 24 * 60),
  // ...y, en cualquier caso, este tiempo después de iniciar sesión.
  SESION_MAX_HORAS: numero('SESION_MAX_HORAS', 12, 1, 24 * 7),

  NOMBRE_COOKIE: 'restora_sesion',
  // true solo si la aplicación se sirve por HTTPS
  COOKIE_SEGURA: process.env.COOKIE_SECURE === 'true',

  BCRYPT_COSTE: numero('BCRYPT_COSTE', 12, 10, 15),

  // Intentos fallidos de inicio de sesión por IP y correo
  LOGIN_MAX_INTENTOS: numero('LOGIN_MAX_INTENTOS', 5, 1, 100),
  LOGIN_BLOQUEO_MIN: numero('LOGIN_BLOQUEO_MIN', 15, 1, 24 * 60)
};

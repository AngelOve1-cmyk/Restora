/*
  Administración de usuarios (solo Administrador).
  No hay registro público ni borrado de cuentas: las cuentas se
  desactivan. Nunca se devuelve el hash de la contraseña.
*/
const bcrypt = require('bcryptjs');
const pool = require('../config/database');
const cfg = require('../config/seguridad');
const { conTransaccion } = require('../utils/transaccion');
const { ErrorHttp, responderError } = require('../utils/errores');
const { cerrarSesionesDeUsuario } = require('../utils/sesiones');
const { idValido } = require('../validators/comunes');
const { validarUsuario, validarPassword } = require('../validators/usuariosValidator');

const CAMPOS = `u.id, u.nombre, u.email, u.rol, u.activo, u.ultimo_acceso, u.creado_en, u.actualizado_en,
  (SELECT COUNT(*) FROM sesiones s WHERE s.usuario_id = u.id
     AND s.ultimo_uso >= NOW() - INTERVAL ? MINUTE AND s.creado_en >= NOW() - INTERVAL ? HOUR) AS sesiones_activas`;
const parametrosSesion = () => [cfg.SESION_INACTIVIDAD_MIN, cfg.SESION_MAX_HORAS];

const presentar = (u) => ({ ...u, activo: Boolean(u.activo), sesiones_activas: Number(u.sesiones_activas || 0) });

async function buscarUsuario(conexion, id) {
  const [filas] = await conexion.query(`SELECT ${CAMPOS} FROM usuarios u WHERE u.id = ?`, [...parametrosSesion(), id]);
  return filas[0] ? presentar(filas[0]) : null;
}

const errorValidacion = (errores) => new ErrorHttp(400, Object.values(errores)[0], { errores });

function errorCorreoDuplicado(error) {
  if (error.code === 'ER_DUP_ENTRY') {
    return new ErrorHttp(409, 'Ya existe un usuario con ese correo', { errores: { email: 'Ya existe un usuario con ese correo' } });
  }
  return error;
}

const obtenerUsuarios = async (req, res) => {
  try {
    const [filas] = await pool.query(`SELECT ${CAMPOS} FROM usuarios u ORDER BY u.activo DESC, u.nombre`, parametrosSesion());
    res.json(filas.map(presentar));
  } catch (error) {
    responderError(res, error, 'Error al obtener los usuarios');
  }
};

const obtenerUsuarioPorId = async (req, res) => {
  try {
    const id = idValido(req.params.id);
    const usuario = id && await buscarUsuario(pool, id);
    if (!usuario) throw new ErrorHttp(404, 'Usuario no encontrado');
    res.json(usuario);
  } catch (error) {
    responderError(res, error, 'Error al obtener el usuario');
  }
};

const crearUsuario = async (req, res) => {
  try {
    const { errores, datos } = validarUsuario(req.body, { creando: true });
    if (Object.keys(errores).length) throw errorValidacion(errores);

    const hash = await bcrypt.hash(req.body.password, cfg.BCRYPT_COSTE);
    const [r] = await pool.query(
      'INSERT INTO usuarios (nombre, email, password, rol, activo) VALUES (?, ?, ?, ?, ?)',
      [datos.nombre, datos.email, hash, datos.rol, datos.activo ? 1 : 0]
    ).catch((e) => { throw errorCorreoDuplicado(e); });

    res.status(201).json({ mensaje: 'Usuario creado correctamente', usuario: await buscarUsuario(pool, r.insertId) });
  } catch (error) {
    responderError(res, error, 'Error al crear el usuario');
  }
};

/*
  Editar nombre, correo, rol y estado.
  Reglas: un administrador no puede quitarse su propio rol ni
  desactivar su propia cuenta, y siempre debe quedar al menos un
  administrador activo. Desactivar una cuenta cierra sus sesiones.
*/
const actualizarUsuario = async (req, res) => {
  try {
    const id = idValido(req.params.id);
    if (!id) throw new ErrorHttp(404, 'Usuario no encontrado');
    const { errores, datos } = validarUsuario(req.body, { creando: false });
    if (Object.keys(errores).length) throw errorValidacion(errores);

    const usuario = await conTransaccion(async (conexion) => {
      // Bloquea a los administradores activos para que dos cambios
      // simultáneos no dejen el sistema sin ninguno
      const [admins] = await conexion.query(
        "SELECT id FROM usuarios WHERE rol = 'Administrador' AND activo = 1 FOR UPDATE"
      );
      const [[actual]] = await conexion.query('SELECT id, rol, activo FROM usuarios WHERE id = ? FOR UPDATE', [id]);
      if (!actual) throw new ErrorHttp(404, 'Usuario no encontrado');

      const activo = datos.activo === undefined ? Boolean(actual.activo) : datos.activo;
      const esPropia = id === req.usuario.id;

      if (esPropia && datos.rol !== actual.rol) throw new ErrorHttp(409, 'No puede cambiar su propio rol', { codigo: 'propia_cuenta' });
      if (esPropia && !activo) throw new ErrorHttp(409, 'No puede desactivar su propia cuenta', { codigo: 'propia_cuenta' });

      const eraAdminActivo = actual.rol === 'Administrador' && actual.activo;
      const seguiraAdminActivo = datos.rol === 'Administrador' && activo;
      if (eraAdminActivo && !seguiraAdminActivo && admins.length <= 1) {
        throw new ErrorHttp(409, 'Debe quedar al menos un administrador activo', { codigo: 'ultimo_administrador' });
      }

      await conexion.query(
        'UPDATE usuarios SET nombre = ?, email = ?, rol = ?, activo = ? WHERE id = ?',
        [datos.nombre, datos.email, datos.rol, activo ? 1 : 0, id]
      ).catch((e) => { throw errorCorreoDuplicado(e); });

      if (!activo) await cerrarSesionesDeUsuario(conexion, id);
      return buscarUsuario(conexion, id);
    });

    res.json({ mensaje: 'Usuario actualizado correctamente', usuario });
  } catch (error) {
    responderError(res, error, 'Error al actualizar el usuario');
  }
};

/*
  El administrador asigna una nueva contraseña a otra cuenta (por
  ejemplo, si el empleado la olvidó). Se cierran las sesiones de esa
  cuenta. Para la propia contraseña se usa PATCH /api/auth/password,
  que exige la contraseña actual.
*/
const cambiarPasswordUsuario = async (req, res) => {
  try {
    const id = idValido(req.params.id);
    if (!id) throw new ErrorHttp(404, 'Usuario no encontrado');
    if (id === req.usuario.id) {
      throw new ErrorHttp(409, 'Para cambiar su propia contraseña use "Mi cuenta"', { codigo: 'propia_cuenta' });
    }
    const errores = validarPassword(req.body?.password);
    if (Object.keys(errores).length) throw errorValidacion(errores);

    const hash = await bcrypt.hash(req.body.password, cfg.BCRYPT_COSTE);
    await conTransaccion(async (conexion) => {
      const [r] = await conexion.query('UPDATE usuarios SET password = ? WHERE id = ?', [hash, id]);
      if (r.affectedRows === 0) throw new ErrorHttp(404, 'Usuario no encontrado');
      await cerrarSesionesDeUsuario(conexion, id);
    });
    res.json({ mensaje: 'Contraseña actualizada. Se cerraron las sesiones abiertas de ese usuario.' });
  } catch (error) {
    responderError(res, error, 'Error al cambiar la contraseña');
  }
};

module.exports = { obtenerUsuarios, obtenerUsuarioPorId, crearUsuario, actualizarUsuario, cambiarPasswordUsuario };

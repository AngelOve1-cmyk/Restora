/*
  Crea un usuario desde la línea de comandos. Sirve sobre todo para
  crear el PRIMER administrador de una base nueva (no hay registro
  público). Después, los usuarios se gestionan desde la página Usuarios.

  Uso: node scripts/crearUsuario.js "Nombre" correo@ejemplo.com contraseña [Administrador|Empleado]
*/
require('dotenv').config({ quiet: true });

const bcrypt = require('bcryptjs');
const pool = require('../config/database');
const { BCRYPT_COSTE } = require('../config/seguridad');
const { validarUsuario } = require('../validators/usuariosValidator');

async function crearUsuario() {
  const [nombre, email, password, rol = 'Administrador'] = process.argv.slice(2);

  if (!nombre || !email || !password) {
    console.log('Uso: node scripts/crearUsuario.js "Nombre" correo@ejemplo.com contraseña [Administrador|Empleado]');
    process.exit(1);
  }

  const { errores, datos } = validarUsuario({ nombre, email, password, rol }, { creando: true });
  if (Object.keys(errores).length) {
    console.log('Datos no válidos:', Object.values(errores).join('; '));
    await pool.end();
    process.exit(1);
  }

  try {
    const hash = await bcrypt.hash(password, BCRYPT_COSTE);
    await pool.query(
      'INSERT INTO usuarios (nombre, email, password, rol) VALUES (?, ?, ?, ?)',
      [datos.nombre, datos.email, hash, datos.rol]
    );
    console.log(`Usuario creado: ${datos.email} (${datos.rol})`);
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') console.log('Ya existe un usuario con ese correo');
    else console.error('Error:', error.code || error.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

crearUsuario();

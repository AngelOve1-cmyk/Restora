const pool = require('../config/database');

// Bloqueos con nombre (GET_LOCK) tomados por cada conexión
const bloqueosPorConexion = new WeakMap();

/*
  Ejecuta `trabajo(conexion)` dentro de una transacción.
  - COMMIT si termina bien; ROLLBACK si lanza cualquier error.
  - Libera los bloqueos con nombre tomados con obtenerBloqueo()
    DESPUÉS del COMMIT, para que quien espera vea los datos ya
    confirmados.
  - La conexión siempre se devuelve al pool (o se descarta si no se
    pudo liberar algún bloqueo, para no dejarlo retenido).

  Se usa READ COMMITTED como protección adicional: después de esperar
  un bloqueo (SELECT ... FOR UPDATE), cada consulta ve lo que la otra
  transacción acaba de confirmar. Con REPEATABLE READ, InnoDB fija
  una "foto" de los datos en la primera lectura normal; hoy todos los
  controladores bloquean ANTES de leer, así que también funcionaría,
  pero bastaría con añadir una lectura antes del bloqueo para dejar
  pasar reservas solapadas sin que nadie lo note.
*/
async function conTransaccion(trabajo) {
  const conexion = await pool.getConnection();
  bloqueosPorConexion.set(conexion, []);

  try {
    await conexion.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
    await conexion.beginTransaction();

    const resultado = await trabajo(conexion);

    await conexion.commit();
    return resultado;

  } catch (error) {
    try {
      await conexion.rollback();
    } catch (errorRollback) {
      console.error('Error al hacer ROLLBACK:', errorRollback);
    }
    throw error;

  } finally {
    const liberada = await liberarBloqueos(conexion);
    bloqueosPorConexion.delete(conexion);

    if (liberada) {
      conexion.release();
    } else {
      conexion.destroy();
    }
  }
}

/*
  Bloqueo con nombre a nivel de servidor (MariaDB/MySQL GET_LOCK).
  Sirve para poner en fila operaciones que no comparten ninguna fila
  que se pueda bloquear con FOR UPDATE (por ejemplo, dos reservas del
  mismo teléfono en mesas distintas).

  Solo puede usarse dentro de conTransaccion(), que lo libera al final.
  Devuelve false si no se obtuvo dentro del tiempo de espera.
*/
async function obtenerBloqueo(conexion, nombre, segundos = 10) {
  const lista = bloqueosPorConexion.get(conexion);
  if (!lista) {
    throw new Error('obtenerBloqueo() solo puede usarse dentro de conTransaccion()');
  }

  // GET_LOCK admite nombres de hasta 64 caracteres
  const nombreSeguro = nombre.substring(0, 64);
  const [[{ obtenido }]] = await conexion.query('SELECT GET_LOCK(?, ?) AS obtenido', [nombreSeguro, segundos]);

  if (obtenido !== 1) return false;

  lista.push(nombreSeguro);
  return true;
}

// MariaDB 10.4 no tiene RELEASE_ALL_LOCKS(): se liberan uno por uno
async function liberarBloqueos(conexion) {
  const lista = bloqueosPorConexion.get(conexion) || [];
  let todoBien = true;

  for (const nombre of lista.reverse()) {
    try {
      await conexion.query('SELECT RELEASE_LOCK(?)', [nombre]);
    } catch (error) {
      console.error(`No se pudo liberar el bloqueo ${nombre}:`, error);
      todoBien = false;
    }
  }

  return todoBien;
}

module.exports = { conTransaccion, obtenerBloqueo };

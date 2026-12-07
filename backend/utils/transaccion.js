const pool = require('../config/database');

/*
  Ejecuta `trabajo(conexion)` dentro de una transacción.
  - COMMIT si termina bien; ROLLBACK si lanza cualquier error.
  - La conexión siempre se devuelve al pool.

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
    conexion.release();
  }
}

module.exports = { conTransaccion };

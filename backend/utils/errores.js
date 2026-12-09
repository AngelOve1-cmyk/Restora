/*
  Error con código HTTP. Los controladores lo lanzan dentro de una
  transacción (se hace ROLLBACK) y responderError lo convierte en
  la respuesta JSON correspondiente.
*/
class ErrorHttp extends Error {
  constructor(status, mensaje, extra = {}) {
    super(mensaje);
    this.status = status;
    this.extra = extra;
  }
}

/*
  ¿El error es una restricción CHECK incumplida?
  - MySQL 8: ER_CHECK_CONSTRAINT_VIOLATED (errno 3819).
  - MariaDB: errno 4025 (ER_CONSTRAINT_FAILED), SQLSTATE 23000. mysql2
    usa la tabla de códigos de MySQL, donde 4025 es otro error
    (ER_INNODB_AUTOEXTEND_SIZE_OUT_OF_RANGE, SQLSTATE HY000), así que
    error.code no sirve: se comprueban errno y SQLSTATE juntos para no
    confundirlo con ese error de MySQL.
*/
function esViolacionCheck(error) {
  if (!error) return false;
  if (error.code === 'ER_CONSTRAINT_FAILED' || error.code === 'ER_CHECK_CONSTRAINT_VIOLATED') return true;
  if (error.errno === 3819) return true;
  return error.errno === 4025 && error.sqlState === '23000';
}

function responderError(res, error, mensajePorDefecto) {
  if (error instanceof ErrorHttp) {
    return res.status(error.status).json({ mensaje: error.message, ...error.extra });
  }

  // Restricción CHECK de la base de datos (última línea de defensa)
  if (esViolacionCheck(error)) {
    return res.status(400).json({ mensaje: 'Los datos no cumplen las reglas de la base de datos' });
  }

  console.error(error);
  return res.status(500).json({ mensaje: mensajePorDefecto });
}

module.exports = { ErrorHttp, responderError, esViolacionCheck };

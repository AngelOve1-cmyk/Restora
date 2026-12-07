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

function responderError(res, error, mensajePorDefecto) {
  if (error instanceof ErrorHttp) {
    return res.status(error.status).json({ mensaje: error.message, ...error.extra });
  }

  // Restricción CHECK de la base de datos (última línea de defensa)
  if (error.code === 'ER_CONSTRAINT_FAILED' || error.code === 'ER_CHECK_CONSTRAINT_VIOLATED') {
    return res.status(400).json({ mensaje: 'Los datos no cumplen las reglas de la base de datos' });
  }

  console.error(error);
  return res.status(500).json({ mensaje: mensajePorDefecto });
}

module.exports = { ErrorHttp, responderError };

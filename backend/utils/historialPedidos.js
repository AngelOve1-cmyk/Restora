/*
  Historial de estados de los pedidos (tabla pedido_estados).

  Se escribe SIEMPRE con la misma conexión y dentro de la misma
  transacción que cambia el pedido (conTransaccion): si algo falla
  después, el ROLLBACK también deshace el registro del historial.

  Duplicados: el cambio de estado bloquea antes el pedido
  (SELECT ... FOR UPDATE) y rechaza repetir el estado actual, de modo
  que dos peticiones simultáneas no pueden registrar la misma
  transición. Además, la clave única (pedido_id, estado_nuevo) lo
  impide en la base de datos: como los estados de un pedido no tienen
  ciclos, cada estado se alcanza como mucho una vez.
*/
const { ErrorHttp } = require('./errores');

/*
  anterior: estado previo, o null al registrar el pedido.
  usuarioId: usuario de la sesión que hace el cambio (obligatorio).
*/
async function registrarEstadoPedido(conexion, { pedidoId, anterior = null, nuevo, usuarioId }) {
  if (!usuarioId) throw new Error('registrarEstadoPedido() requiere el usuario que hace el cambio');
  try {
    await conexion.query(
      'INSERT INTO pedido_estados (pedido_id, estado_anterior, estado_nuevo, usuario_id) VALUES (?, ?, ?, ?)',
      [pedidoId, anterior, nuevo, usuarioId]
    );
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      throw new ErrorHttp(409, `El pedido #${pedidoId} ya pasó por el estado "${nuevo}"`, { codigo: 'transicion_duplicada' });
    }
    throw error;
  }
}

// Historial en orden cronológico, con el nombre de quien hizo cada cambio
async function obtenerHistorialPedido(conexion, pedidoId) {
  const [filas] = await conexion.query(
    `SELECT h.estado_anterior, h.estado_nuevo, h.usuario_id, u.nombre AS usuario, h.creado_en
       FROM pedido_estados h LEFT JOIN usuarios u ON u.id = h.usuario_id
      WHERE h.pedido_id = ? ORDER BY h.creado_en, h.id`,
    [pedidoId]
  );
  return filas;
}

module.exports = { registrarEstadoPedido, obtenerHistorialPedido };

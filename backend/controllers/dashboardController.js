/*
  Resumen del Dashboard: datos reales de todos los módulos.
*/
const pool = require('../config/database');
const { responderError } = require('../utils/errores');
const { fechaLocal, horaLocal, sumarDias } = require('../utils/tiempo');
const { ESTADOS_ACTIVOS: RESERVAS_ACTIVAS, DURACION_MINUTOS } = require('../config/reservas');
const { ESTADOS_ACTIVOS: PEDIDOS_ACTIVOS } = require('../config/pedidos');

const obtenerResumen = async (req, res) => {
  try {
    const hoy = fechaLocal();
    const desde = `${hoy} 00:00:00`;
    const hasta = `${sumarDias(hoy, 1)} 00:00:00`;

    const [[pedidos]] = await pool.query(
      `SELECT COUNT(*) AS hoy,
              COALESCE(SUM(estado IN (?)), 0) AS activos
         FROM pedidos WHERE creado_en >= ? AND creado_en < ? AND estado <> 'Cancelado'`,
      [PEDIDOS_ACTIVOS, desde, hasta]
    );
    // Ventas de hoy = pedidos entregados hoy (mismo criterio que Reportes)
    const [[{ ventas }]] = await pool.query(
      `SELECT COALESCE(SUM(total), 0) AS ventas
         FROM pedidos WHERE estado = 'Entregado' AND entregado_en >= ? AND entregado_en < ?`,
      [desde, hasta]
    );
    const [[{ reservas }]] = await pool.query(
      'SELECT COUNT(*) AS reservas FROM reservas WHERE fecha = ? AND estado IN (?)', [hoy, RESERVAS_ACTIVAS]
    );
    const [[mesas]] = await pool.query(
      "SELECT COUNT(*) AS total, COALESCE(SUM(estado = 'Ocupada'), 0) AS ocupadas FROM mesas"
    );
    const [alertas] = await pool.query(
      `SELECT id, nombre, cantidad, stock_minimo FROM productos
        WHERE activo = 1 AND cantidad <= stock_minimo ORDER BY cantidad = 0 DESC, nombre`
    );

    // Reservas activas cuyo horario ya terminó (mismo criterio que /api/reservas/por-cerrar)
    const [[{ porCerrar }]] = await pool.query(
      `SELECT COUNT(*) AS porCerrar FROM reservas
        WHERE estado IN (?)
          AND (fecha < ? OR (fecha = ? AND ADDTIME(hora, SEC_TO_TIME(? * 60)) <= CAST(? AS TIME)))`,
      [RESERVAS_ACTIVAS, hoy, hoy, DURACION_MINUTOS, horaLocal()]
    );

    const [actividad] = await pool.query(
      `(SELECT 'pedido' AS tipo, id AS referencia, CONCAT('Pedido #', id, ' · ', estado) AS descripcion, actualizado_en AS momento
          FROM pedidos ORDER BY actualizado_en DESC LIMIT 6)
       UNION ALL
       (SELECT 'reserva', id, CONCAT('Reserva de ', cliente, ' · ', estado), actualizado_en
          FROM reservas ORDER BY actualizado_en DESC LIMIT 6)
       UNION ALL
       (SELECT 'inventario', m.id, CONCAT(m.tipo, ' de ', m.cantidad, ' · ', p.nombre), m.creado_en
          FROM movimientos_inventario m JOIN productos p ON p.id = m.producto_id ORDER BY m.creado_en DESC, m.id DESC LIMIT 6)
       ORDER BY momento DESC LIMIT 8`
    );

    res.json({
      fecha: hoy,
      pedidos_hoy: Number(pedidos.hoy),
      pedidos_activos: Number(pedidos.activos),
      ventas_hoy: Number(ventas),
      reservas_hoy: Number(reservas),
      reservas_por_cerrar: Number(porCerrar),
      mesas_ocupadas: Number(mesas.ocupadas),
      mesas_total: Number(mesas.total),
      alertas_inventario: alertas,
      actividad
    });
  } catch (error) {
    responderError(res, error, 'Error al obtener el resumen');
  }
};

module.exports = { obtenerResumen };

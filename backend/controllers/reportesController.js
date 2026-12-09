/* =========================================================
   REPORTES Y ESTADÍSTICAS (solo Administrador)

   Criterio de venta:
   - Solo cuentan los pedidos en estado "Entregado". Los
     cancelados y los que siguen en curso NO son ventas.
   - La fecha de la venta es el momento de la entrega:
     `entregado_en`, que se fija al pasar a "Entregado" y no
     cambia después (migración 004). Antes se usaba
     `actualizado_en`; la migración rellenó `entregado_en` con ese
     mismo valor, así que los resultados históricos no cambian.
   - El importe de cada producto es el subtotal guardado en
     pedido_detalle (precio del momento del pedido), por lo que
     los reportes no cambian si después se modifica un precio.

   La distribución por estado usa en cambio la fecha de
   creación: "pedidos registrados en el período y su estado actual".

   Los importes se suman en la base y se convierten a centavos
   para calcular promedios y variaciones sin errores de redondeo.
========================================================= */

const pool = require('../config/database');
const { responderError, ErrorHttp } = require('../utils/errores');
const { entero, aCentavos } = require('../validators/comunes');
const { resolverPeriodo, limitesSql, clavesDeSerie } = require('../utils/periodos');
const { ESTADOS } = require('../config/pedidos');

const ESTADO_VENTA = 'Entregado';

// Expresiones de agrupación permitidas (nunca se interpola texto del usuario)
const AGRUPACIONES_SQL = {
  hora: "DATE_FORMAT(entregado_en, '%H')",
  dia: "DATE_FORMAT(entregado_en, '%Y-%m-%d')",
  mes: "DATE_FORMAT(entregado_en, '%Y-%m')"
};

const ORDENES_PRODUCTOS = {
  cantidad: 'cantidad DESC, ingresos DESC, pr.nombre',
  ingresos: 'ingresos DESC, cantidad DESC, pr.nombre'
};

function periodoDeLaConsulta(query) {
  const { valor, error, campo } = resolverPeriodo(query);
  if (error) throw new ErrorHttp(400, error, { errores: { [campo]: error } });
  return valor;
}

const aDinero = (centavos) => centavos / 100;
const ticket = (centavos, pedidos) => (pedidos > 0 ? Math.round(centavos / pedidos) : 0);

// Variación porcentual con un decimal; null si no hay base de comparación
function variacion(actual, anterior) {
  if (anterior === 0) return null;
  return Math.round(((actual - anterior) / anterior) * 1000) / 10;
}

/*
  GET /api/reportes/ventas
  Resumen del período, comparación con el período anterior,
  evolución (serie) y distribución de pedidos por estado.
*/
const reporteVentas = async (req, res) => {
  try {
    const periodo = periodoDeLaConsulta(req.query);
    const [inicio, fin] = limitesSql(periodo);
    const [inicioAnterior] = limitesSql(periodo.anterior);

    // Totales del período actual y del anterior (contiguos) en una sola consulta
    const totalesSql = pool.query(
      `SELECT entregado_en >= ? AS actual, COUNT(*) AS pedidos, COALESCE(SUM(total), 0) AS ingresos
         FROM pedidos
        WHERE estado = ? AND entregado_en >= ? AND entregado_en < ?
        GROUP BY actual`,
      [inicio, ESTADO_VENTA, inicioAnterior, fin]
    );

    // Evolución de ambos períodos (misma agrupación) para compararlos en el gráfico
    const serieSql = pool.query(
      `SELECT entregado_en >= ? AS actual, ${AGRUPACIONES_SQL[periodo.agrupacion]} AS clave,
              COUNT(*) AS pedidos, SUM(total) AS ingresos
         FROM pedidos
        WHERE estado = ? AND entregado_en >= ? AND entregado_en < ?
        GROUP BY actual, clave`,
      [inicio, ESTADO_VENTA, inicioAnterior, fin]
    );

    const unidadesSql = pool.query(
      `SELECT COALESCE(SUM(d.cantidad), 0) AS unidades
         FROM pedidos pe JOIN pedido_detalle d ON d.pedido_id = pe.id
        WHERE pe.estado = ? AND pe.entregado_en >= ? AND pe.entregado_en < ?`,
      [ESTADO_VENTA, inicio, fin]
    );

    const estadosSql = pool.query(
      `SELECT estado, COUNT(*) AS cantidad, COALESCE(SUM(total), 0) AS importe
         FROM pedidos
        WHERE creado_en >= ? AND creado_en < ?
        GROUP BY estado`,
      [inicio, fin]
    );

    const [[totales], [serie], [[{ unidades }]], [estados]] = await Promise.all([totalesSql, serieSql, unidadesSql, estadosSql]);

    const actual = { pedidos: 0, centavos: 0 };
    const anterior = { pedidos: 0, centavos: 0 };
    for (const fila of totales) {
      const destino = Number(fila.actual) ? actual : anterior;
      destino.pedidos = Number(fila.pedidos);
      destino.centavos = aCentavos(fila.ingresos);
    }

    const filasSerie = { 1: new Map(), 0: new Map() };
    for (const f of serie) filasSerie[Number(f.actual)].set(f.clave, f);
    const puntos = (claves, filas) => claves.map((clave) => {
      const fila = filas.get(clave);
      return {
        clave,
        pedidos: fila ? Number(fila.pedidos) : 0,
        ingresos: fila ? aDinero(aCentavos(fila.ingresos)) : 0
      };
    });

    const porEstado = new Map(estados.map((f) => [f.estado, f]));
    const distribucion = ESTADOS.map((estado) => ({
      estado,
      cantidad: Number(porEstado.get(estado)?.cantidad || 0),
      importe: aDinero(aCentavos(porEstado.get(estado)?.importe || 0))
    }));
    const cancelados = distribucion.find((e) => e.estado === 'Cancelado');

    res.json({
      periodo,
      resumen: {
        pedidos_entregados: actual.pedidos,
        ingresos: aDinero(actual.centavos),
        ticket_promedio: aDinero(ticket(actual.centavos, actual.pedidos)),
        unidades_vendidas: Number(unidades),
        pedidos_registrados: distribucion.reduce((s, e) => s + e.cantidad, 0),
        pedidos_cancelados: cancelados.cantidad,
        importe_cancelado: cancelados.importe
      },
      anterior: {
        desde: periodo.anterior.desde,
        hasta: periodo.anterior.hasta,
        pedidos_entregados: anterior.pedidos,
        ingresos: aDinero(anterior.centavos),
        ticket_promedio: aDinero(ticket(anterior.centavos, anterior.pedidos)),
        serie: puntos(clavesDeSerie({ ...periodo.anterior, agrupacion: periodo.agrupacion }), filasSerie[0])
      },
      variacion: {
        ingresos: variacion(actual.centavos, anterior.centavos),
        pedidos_entregados: variacion(actual.pedidos, anterior.pedidos),
        ticket_promedio: variacion(ticket(actual.centavos, actual.pedidos), ticket(anterior.centavos, anterior.pedidos))
      },
      serie: puntos(clavesDeSerie(periodo), filasSerie[1]),
      estados: distribucion
    });
  } catch (error) {
    responderError(res, error, 'Error al generar el reporte de ventas');
  }
};

/*
  GET /api/reportes/productos?limite=10&orden=cantidad|ingresos
  Productos vendidos (pedidos entregados) en el período.
*/
const reporteProductos = async (req, res) => {
  try {
    const periodo = periodoDeLaConsulta(req.query);
    const [inicio, fin] = limitesSql(periodo);

    const orden = req.query.orden || 'cantidad';
    if (!ORDENES_PRODUCTOS[orden]) {
      throw new ErrorHttp(400, 'Orden no válido. Use: cantidad o ingresos', { errores: { orden: 'Orden no válido' } });
    }
    const limite = entero(req.query.limite ?? 10, { nombre: 'El límite', min: 1, max: 50 });
    if (limite.error) throw new ErrorHttp(400, limite.error, { errores: { limite: limite.error } });

    const filtro = [ESTADO_VENTA, inicio, fin];

    const productosSql = pool.query(
      `SELECT pr.id, pr.nombre, c.nombre AS categoria, pr.activo,
              SUM(d.cantidad) AS cantidad, SUM(d.subtotal) AS ingresos, COUNT(*) AS pedidos
         FROM pedidos pe
         JOIN pedido_detalle d ON d.pedido_id = pe.id
         JOIN productos pr ON pr.id = d.producto_id
         LEFT JOIN categorias c ON c.id = pr.categoria_id
        WHERE pe.estado = ? AND pe.entregado_en >= ? AND pe.entregado_en < ?
        GROUP BY pr.id, pr.nombre, c.nombre, pr.activo
        ORDER BY ${ORDENES_PRODUCTOS[orden]}
        LIMIT ?`,
      [...filtro, limite.valor]
    );

    // Totales de TODOS los productos vendidos (no solo los mostrados), para los porcentajes
    const totalesSql = pool.query(
      `SELECT COALESCE(SUM(d.cantidad), 0) AS cantidad, COALESCE(SUM(d.subtotal), 0) AS ingresos,
              COUNT(DISTINCT d.producto_id) AS productos
         FROM pedidos pe JOIN pedido_detalle d ON d.pedido_id = pe.id
        WHERE pe.estado = ? AND pe.entregado_en >= ? AND pe.entregado_en < ?`,
      filtro
    );

    const [[filas], [[totales]]] = await Promise.all([productosSql, totalesSql]);

    const totalUnidades = Number(totales.cantidad);
    const totalCentavos = aCentavos(totales.ingresos);
    const porcentaje = (parte, total) => (total > 0 ? Math.round((parte / total) * 1000) / 10 : 0);

    res.json({
      periodo,
      orden,
      limite: limite.valor,
      totales: {
        productos_distintos: Number(totales.productos),
        unidades: totalUnidades,
        ingresos: aDinero(totalCentavos)
      },
      productos: filas.map((f, i) => {
        const centavos = aCentavos(f.ingresos);
        const unidades = Number(f.cantidad);
        return {
          posicion: i + 1,
          id: f.id,
          nombre: f.nombre,
          categoria: f.categoria,
          activo: Boolean(f.activo),
          cantidad: unidades,
          ingresos: aDinero(centavos),
          pedidos: Number(f.pedidos),
          precio_promedio: aDinero(unidades > 0 ? Math.round(centavos / unidades) : 0),
          porcentaje_unidades: porcentaje(unidades, totalUnidades),
          porcentaje_ingresos: porcentaje(centavos, totalCentavos)
        };
      })
    });
  } catch (error) {
    responderError(res, error, 'Error al generar el reporte de productos');
  }
};

module.exports = { reporteVentas, reporteProductos };

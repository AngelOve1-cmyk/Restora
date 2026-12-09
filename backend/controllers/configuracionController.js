/*
  Configuración del restaurante.
  - GET: cualquier usuario con sesión (los documentos imprimibles de
    las próximas fases la necesitarán también para el Empleado).
  - PUT: solo Administrador (se aplica en routes/configuracionRoutes.js).
*/
const pool = require('../config/database');
const { conTransaccion } = require('../utils/transaccion');
const { ErrorHttp, responderError } = require('../utils/errores');
const { validarConfiguracion } = require('../validators/configuracionValidator');
const { ID_CONFIGURACION, VALORES_INICIALES } = require('../config/restaurante');

const SELECT_CONFIGURACION = `
  SELECT c.nombre, c.rnc, c.direccion, c.telefono, c.moneda, c.itbis_porcentaje, c.servicio_porcentaje,
         c.precios_incluyen_impuestos, c.pie_documentos, c.actualizado_en,
         c.actualizado_por, u.nombre AS actualizado_por_nombre
    FROM configuracion_restaurante c
    LEFT JOIN usuarios u ON u.id = c.actualizado_por
   WHERE c.id = ?`;

function decorar(fila) {
  // Sin fila (base recién creada sin el INSERT inicial): valores iniciales
  if (!fila) return { ...VALORES_INICIALES, actualizado_en: null, actualizado_por: null };
  return {
    nombre: fila.nombre,
    rnc: fila.rnc,
    direccion: fila.direccion,
    telefono: fila.telefono,
    moneda: fila.moneda,
    itbis_porcentaje: Number(fila.itbis_porcentaje),
    servicio_porcentaje: Number(fila.servicio_porcentaje),
    precios_incluyen_impuestos: Boolean(fila.precios_incluyen_impuestos),
    pie_documentos: fila.pie_documentos,
    actualizado_en: fila.actualizado_por ? fila.actualizado_en : null,
    actualizado_por: fila.actualizado_por ? { id: fila.actualizado_por, nombre: fila.actualizado_por_nombre } : null
  };
}

async function leerConfiguracion(conexion) {
  const [filas] = await conexion.query(SELECT_CONFIGURACION, [ID_CONFIGURACION]);
  return decorar(filas[0]);
}

const obtenerConfiguracion = async (req, res) => {
  try {
    res.json(await leerConfiguracion(pool));
  } catch (error) {
    responderError(res, error, 'Error al obtener la configuración del restaurante');
  }
};

const actualizarConfiguracion = async (req, res) => {
  try {
    const { errores, datos } = validarConfiguracion(req.body);
    if (Object.keys(errores).length > 0) throw new ErrorHttp(400, Object.values(errores)[0], { errores });

    const configuracion = await conTransaccion(async (conexion) => {
      const valores = [
        datos.nombre, datos.rnc, datos.direccion, datos.telefono, datos.moneda,
        datos.itbis_porcentaje.toFixed(2), datos.servicio_porcentaje.toFixed(2),
        datos.precios_incluyen_impuestos ? 1 : 0, datos.pie_documentos, req.usuario.id
      ];
      // Una sola fila: se crea si faltara y, si existe, se actualiza
      await conexion.query(
        `INSERT INTO configuracion_restaurante
           (id, nombre, rnc, direccion, telefono, moneda, itbis_porcentaje, servicio_porcentaje,
            precios_incluyen_impuestos, pie_documentos, actualizado_por)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           nombre = VALUES(nombre), rnc = VALUES(rnc), direccion = VALUES(direccion),
           telefono = VALUES(telefono), moneda = VALUES(moneda),
           itbis_porcentaje = VALUES(itbis_porcentaje), servicio_porcentaje = VALUES(servicio_porcentaje),
           precios_incluyen_impuestos = VALUES(precios_incluyen_impuestos),
           pie_documentos = VALUES(pie_documentos), actualizado_por = VALUES(actualizado_por),
           actualizado_en = CURRENT_TIMESTAMP`,
        [ID_CONFIGURACION, ...valores]
      );
      return leerConfiguracion(conexion);
    });

    res.json({ mensaje: 'Configuración del restaurante guardada', configuracion });
  } catch (error) {
    responderError(res, error, 'Error al guardar la configuración del restaurante');
  }
};

module.exports = { obtenerConfiguracion, actualizarConfiguracion, leerConfiguracion };

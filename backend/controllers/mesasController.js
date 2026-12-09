const pool = require('../config/database');
const configReservas = require('../config/reservas');
const { fechaLocal, horaLocal } = require('../utils/tiempo');
const { resumirReservasDelDia } = require('../utils/ocupacion');

/*
  Estado FÍSICO actual de la mesa. "Reservada" ya no se guarda:
  la disponibilidad por horario se calcula desde las reservas
  (GET /api/reservas/disponibilidad).
*/
const ESTADOS_MESA = ['Disponible', 'Ocupada'];

function validarEstadoMesa(estado) {
  return ESTADOS_MESA.includes(estado);
}

// Número de mesa (1-9999) y capacidad (1-50) como enteros positivos
function errorNumeroCapacidad(numero, capacidad) {
  const entero = (v, max) => {
    const n = typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v) : v;
    return Number.isInteger(n) && n >= 1 && n <= max;
  };
  if (!entero(numero, 9999)) return 'El número de mesa debe ser un entero entre 1 y 9999';
  if (!entero(capacidad, 50)) return 'La capacidad debe ser un entero entre 1 y 50';
  return null;
}


/* =========================================
   OBTENER TODAS LAS MESAS

   Además de los campos de la tabla (sin cambios), cada mesa
   incluye dos campos CALCULADOS a partir de las reservas:
     reservas_hoy: reservas activas de hoy que aún no terminaron
     alerta:       reserva en curso o próxima (ver utils/ocupacion.js)
   El estado físico (`estado`) no se modifica.
========================================= */

const obtenerMesas = async (req, res) => {
  try {

    const [mesas] = await pool.query(
      'SELECT * FROM mesas ORDER BY numero ASC'
    );

    const ahoraFecha = new Date();
    const ahora = { fecha: fechaLocal(ahoraFecha), hora: horaLocal(ahoraFecha) };
    const duracion = Number(configReservas.DURACION_MINUTOS);

    const [reservasHoy] = await pool.query(`
      SELECT
        id,
        mesa_id,
        cliente,
        personas,
        estado,
        TIME_FORMAT(hora, '%H:%i') AS hora,
        TIME_FORMAT(ADDTIME(hora, SEC_TO_TIME(${duracion} * 60)), '%H:%i') AS hora_fin
      FROM reservas
      WHERE fecha = ?
        AND estado IN (?)
      ORDER BY hora ASC
    `, [ahora.fecha, configReservas.ESTADOS_ACTIVOS]);

    const resultado = mesas.map((mesa) => ({
      ...mesa,
      ...resumirReservasDelDia(
        reservasHoy
          .filter((r) => r.mesa_id === mesa.id)
          .map(({ mesa_id, ...r }) => r),
        ahora,
        { minutosAviso: configReservas.MINUTOS_AVISO_PROXIMA, estadoFisico: mesa.estado }
      )
    }));

    res.json(resultado);

  } catch (error) {

    console.error(error);

    res.status(500).json({
      mensaje: 'Error al obtener las mesas'
    });

  }
};


/* =========================================
   OBTENER UNA MESA POR ID
========================================= */

const obtenerMesaPorId = async (req, res) => {
  try {

    const id = req.params.id;

    const [mesas] = await pool.query(
      'SELECT * FROM mesas WHERE id = ?',
      [id]
    );

    if (mesas.length === 0) {
      return res.status(404).json({
        mensaje: 'Mesa no encontrada'
      });
    }

    res.json(mesas[0]);

  } catch (error) {

    console.error(error);

    res.status(500).json({
      mensaje: 'Error al obtener la mesa'
    });

  }
};


/* =========================================
   CREAR UNA MESA
========================================= */

const crearMesa = async (req, res) => {
  try {

    const { numero, capacidad, estado } = req.body;

    if (!numero || !capacidad || !estado) {
      return res.status(400).json({
        mensaje: 'Todos los campos son obligatorios'
      });
    }

    const errorDatos = errorNumeroCapacidad(numero, capacidad);
    if (errorDatos) {
      return res.status(400).json({ mensaje: errorDatos });
    }

    if (!validarEstadoMesa(estado)) {
      return res.status(400).json({
        mensaje: `Estado de mesa no válido. Valores permitidos: ${ESTADOS_MESA.join(', ')}`
      });
    }

    const [resultado] = await pool.query(
      `INSERT INTO mesas
      (numero, capacidad, estado)
      VALUES (?, ?, ?)`,
      [numero, capacidad, estado]
    );

    const nuevaMesa = {
      id: resultado.insertId,
      numero,
      capacidad,
      estado
    };

    res.status(201).json({
      mensaje: 'Mesa creada correctamente',
      mesa: nuevaMesa
    });

  } catch (error) {

    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(400).json({
        mensaje: 'Ya existe una mesa con ese número'
      });
    }

    console.error(error);

    res.status(500).json({
      mensaje: 'Error al crear la mesa'
    });

  }
};


/* =========================================
   ACTUALIZAR UNA MESA
========================================= */

const actualizarMesa = async (req, res) => {
  try {

    const id = req.params.id;

    const { numero, capacidad, estado } = req.body;

    if (!numero || !capacidad || !estado) {
      return res.status(400).json({
        mensaje: 'Todos los campos son obligatorios'
      });
    }

    const errorDatos = errorNumeroCapacidad(numero, capacidad);
    if (errorDatos) {
      return res.status(400).json({ mensaje: errorDatos });
    }

    if (!validarEstadoMesa(estado)) {
      return res.status(400).json({
        mensaje: `Estado de mesa no válido. Valores permitidos: ${ESTADOS_MESA.join(', ')}`
      });
    }

    const [mesaExistente] = await pool.query(
      'SELECT * FROM mesas WHERE id = ?',
      [id]
    );

    if (mesaExistente.length === 0) {
      return res.status(404).json({
        mensaje: 'Mesa no encontrada'
      });
    }

    await pool.query(
      `UPDATE mesas
       SET numero = ?, capacidad = ?, estado = ?
       WHERE id = ?`,
      [numero, capacidad, estado, id]
    );

    res.json({
      mensaje: 'Mesa actualizada correctamente',
      mesa: {
        id: Number(id),
        numero,
        capacidad,
        estado
      }
    });

  } catch (error) {

    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(400).json({
        mensaje: 'Ya existe otra mesa con ese número'
      });
    }

    console.error(error);

    res.status(500).json({
      mensaje: 'Error al actualizar la mesa'
    });

  }
};


/* =========================================
   ELIMINAR UNA MESA
========================================= */

const eliminarMesa = async (req, res) => {
  try {

    const id = req.params.id;

    const [resultado] = await pool.query(
      'DELETE FROM mesas WHERE id = ?',
      [id]
    );

    if (resultado.affectedRows === 0) {
      return res.status(404).json({
        mensaje: 'Mesa no encontrada'
      });
    }

    res.json({
      mensaje: 'Mesa eliminada correctamente'
    });

  } catch (error) {

    // Las claves foráneas de reservas y pedidos son ON DELETE RESTRICT:
    // no se borra una mesa que tenga reservas o pedidos registrados.
    if (error.code === 'ER_ROW_IS_REFERENCED_2' || error.code === 'ER_ROW_IS_REFERENCED') {
      return res.status(409).json({
        mensaje: 'No se puede eliminar la mesa porque tiene reservas o pedidos registrados. ' +
          'Mueva o elimine esas reservas primero; los pedidos se conservan como historial.'
      });
    }

    console.error(error);

    res.status(500).json({
      mensaje: 'Error al eliminar la mesa'
    });

  }
};


/* =========================================
   CAMBIAR SOLO EL ESTADO FÍSICO (Disponible / Ocupada)
   Lo usan también los empleados, que no pueden modificar
   número ni capacidad.
========================================= */

const cambiarEstadoMesa = async (req, res) => {
  try {
    const { estado } = req.body || {};
    if (!validarEstadoMesa(estado)) {
      return res.status(400).json({
        mensaje: `Estado de mesa no válido. Valores permitidos: ${ESTADOS_MESA.join(', ')}`
      });
    }
    const [resultado] = await pool.query('UPDATE mesas SET estado = ? WHERE id = ?', [estado, req.params.id]);
    if (resultado.affectedRows === 0) {
      return res.status(404).json({ mensaje: 'Mesa no encontrada' });
    }
    const [[mesa]] = await pool.query('SELECT * FROM mesas WHERE id = ?', [req.params.id]);
    res.json({ mensaje: `Mesa ${mesa.numero}: ${estado}`, mesa });
  } catch (error) {
    console.error(error);
    res.status(500).json({ mensaje: 'Error al cambiar el estado de la mesa' });
  }
};


/* =========================================
   EXPORTAR FUNCIONES
========================================= */

module.exports = {
  obtenerMesas,
  obtenerMesaPorId,
  crearMesa,
  actualizarMesa,
  cambiarEstadoMesa,
  eliminarMesa
};
const pool = require('../config/database');
const config = require('../config/reservas');
const { conTransaccion, obtenerBloqueo } = require('../utils/transaccion');
const { ErrorHttp, responderError } = require('../utils/errores');
const { fechaLocal, horaLocal, compararMomentos, aMinutos, deMinutos } = require('../utils/tiempo');
const {
  validarDatosReserva,
  validarTransicion,
  validarEstado,
  validarConsultaDisponibilidad,
  validarFiltros,
  ultimaHoraInicio,
  claveTelefono,
  validarConfirmacionDuplicados
} = require('../validators/reservasValidator');


/* =========================================================
   CONSULTAS Y AYUDANTES COMUNES
========================================================= */

const DURACION = Number(config.DURACION_MINUTOS);

const SELECT_RESERVA = `
  SELECT
    r.id,
    r.cliente,
    r.telefono,
    r.fecha,
    TIME_FORMAT(r.hora, '%H:%i') AS hora,
    TIME_FORMAT(ADDTIME(r.hora, SEC_TO_TIME(${DURACION} * 60)), '%H:%i') AS hora_fin,
    r.personas,
    r.estado,
    r.notas,
    r.creado_en,
    r.actualizado_en,
    r.mesa_id,
    m.numero AS mesa_numero,
    m.capacidad AS mesa_capacidad
  FROM reservas r
  INNER JOIN mesas m ON m.id = r.mesa_id
`;

function ahoraServidor() {
  const ahora = new Date();
  return { fecha: fechaLocal(ahora), hora: horaLocal(ahora) };
}

function horaCumplida(reserva, ahora) {
  return compararMomentos(reserva.fecha, reserva.hora, ahora.fecha, ahora.hora) <= 0;
}

/*
  Añade a la reserva las acciones que la interfaz puede ofrecer,
  calculadas con las mismas reglas que aplica el backend.
*/
function decorarReserva(reserva, ahora = ahoraServidor()) {
  const cumplida = horaCumplida(reserva, ahora);
  const activa = config.ESTADOS_ACTIVOS.includes(reserva.estado);

  const transiciones = (config.TRANSICIONES[reserva.estado] || []).filter(
    (estado) => cumplida || !config.ESTADOS_REQUIEREN_HORA_CUMPLIDA.includes(estado)
  );

  return {
    ...reserva,
    duracion_minutos: DURACION,
    activa,
    editable: activa,
    eliminable: !config.ESTADOS_NO_ELIMINABLES.includes(reserva.estado),
    // Sigue Pendiente/Confirmada pero su horario ya terminó: alguien
    // debe cerrarla (Completada, No asistió o Cancelada).
    por_cerrar: activa && compararMomentos(reserva.fecha, reserva.hora_fin, ahora.fecha, ahora.hora) <= 0,
    transiciones_permitidas: transiciones
  };
}

function leerId(valor) {
  const id = Number(valor);
  if (!Number.isInteger(id) || id < 1) {
    throw new ErrorHttp(400, 'El identificador de la reserva no es válido');
  }
  return id;
}

function errorValidacion(errores) {
  return new ErrorHttp(400, 'Hay datos inválidos en la reserva', { errores });
}

async function obtenerReservaCompleta(conexion, id) {
  const [filas] = await conexion.query(`${SELECT_RESERVA} WHERE r.id = ?`, [id]);
  return filas[0] || null;
}

/*
  Reservas activas que se solapan con [hora, hora + DURACION) en
  esa fecha. Si mesaId es null, busca en todas las mesas.
*/
async function buscarSolapamientos(conexion, { fecha, hora, mesaId = null, excluirId = 0 }) {
  const parametros = [config.ESTADOS_ACTIVOS, fecha, excluirId, hora, hora];
  let filtroMesa = '';

  if (mesaId !== null) {
    filtroMesa = 'AND r.mesa_id = ?';
    parametros.push(mesaId);
  }

  const [filas] = await conexion.query(`
    SELECT
      r.id,
      r.mesa_id,
      r.cliente,
      r.estado,
      TIME_FORMAT(r.hora, '%H:%i') AS hora,
      TIME_FORMAT(ADDTIME(r.hora, SEC_TO_TIME(${DURACION} * 60)), '%H:%i') AS hora_fin
    FROM reservas r
    WHERE r.estado IN (?)
      AND r.fecha = ?
      AND r.id <> ?
      AND r.hora < ADDTIME(CAST(? AS TIME), SEC_TO_TIME(${DURACION} * 60))
      AND ADDTIME(r.hora, SEC_TO_TIME(${DURACION} * 60)) > CAST(? AS TIME)
      ${filtroMesa}
    ORDER BY r.hora
  `, parametros);

  return filas;
}

/*
  Otras reservas activas del mismo teléfono (ver claveTelefono) que
  se solapan en la misma fecha, en cualquier mesa.
*/
async function buscarDuplicadosTelefono(conexion, { telefono, fecha, hora, excluirId = 0 }) {
  const [filas] = await conexion.query(`
    SELECT
      r.id,
      r.cliente,
      r.telefono,
      r.fecha,
      TIME_FORMAT(r.hora, '%H:%i') AS hora,
      TIME_FORMAT(ADDTIME(r.hora, SEC_TO_TIME(${DURACION} * 60)), '%H:%i') AS hora_fin,
      r.personas,
      r.estado,
      m.numero AS mesa_numero
    FROM reservas r
    INNER JOIN mesas m ON m.id = r.mesa_id
    WHERE r.estado IN (?)
      AND r.fecha = ?
      AND r.id <> ?
      AND RIGHT(REGEXP_REPLACE(r.telefono, '[^0-9]', ''), 10) = ?
      AND r.hora < ADDTIME(CAST(? AS TIME), SEC_TO_TIME(${DURACION} * 60))
      AND ADDTIME(r.hora, SEC_TO_TIME(${DURACION} * 60)) > CAST(? AS TIME)
    ORDER BY r.hora, r.id
  `, [config.ESTADOS_ACTIVOS, fecha, excluirId, claveTelefono(telefono), hora, hora]);

  return filas;
}

/*
  Pone en fila las operaciones sobre un mismo teléfono. Dos reservas
  del mismo cliente en mesas DISTINTAS no comparten ninguna fila que
  se pueda bloquear con FOR UPDATE; sin este bloqueo, si llegan a la
  vez, ninguna vería a la otra al buscar duplicados.

  Orden de bloqueos en todo el módulo (evita interbloqueos):
    reserva (FOR UPDATE) -> teléfono (GET_LOCK) -> mesa (FOR UPDATE)
*/
async function bloquearTelefono(conexion, telefono) {
  if (config.DUPLICADOS_TELEFONO === 'desactivar') return;

  const base = process.env.DB_NAME || 'restora';
  const obtenido = await obtenerBloqueo(conexion, `${base}:tel:${claveTelefono(telefono)}`);

  if (!obtenido) {
    throw new ErrorHttp(503,
      'Hay otra operación en curso para este mismo teléfono. Intente de nuevo en unos segundos.');
  }
}

/*
  Bloquea la fila de la mesa (SELECT ... FOR UPDATE) hasta el final
  de la transacción. Todas las operaciones que crean o mueven una
  reserva a esta mesa quedan en fila: la segunda espera a que la
  primera confirme y entonces ve su reserva al buscar solapamientos.
*/
async function bloquearMesa(conexion, mesaId) {
  const [mesas] = await conexion.query(
    'SELECT id, numero, capacidad FROM mesas WHERE id = ? FOR UPDATE',
    [mesaId]
  );

  if (mesas.length === 0) {
    throw new ErrorHttp(404, 'La mesa seleccionada no existe', {
      errores: { mesa_id: 'La mesa seleccionada no existe' }
    });
  }

  return mesas[0];
}

async function bloquearReserva(conexion, id) {
  const [filas] = await conexion.query(
    `SELECT id, fecha, TIME_FORMAT(hora, '%H:%i') AS hora, estado, mesa_id
     FROM reservas WHERE id = ? FOR UPDATE`,
    [id]
  );

  if (filas.length === 0) {
    throw new ErrorHttp(404, 'Reserva no encontrada');
  }

  return filas[0];
}

/*
  Reglas que dependen de datos guardados. Se ejecutan con el teléfono
  y la mesa ya bloqueados.

  duplicadosConfirmados: ids que el empleado aceptó en la advertencia.
  La confirmación solo cubre ESAS reservas: si aparece otra nueva
  (por ejemplo, la creada por un reenvío accidental), se vuelve a
  advertir en lugar de registrar un duplicado más.
*/
async function comprobarReglasDeMesa(conexion, mesa, datos, excluirId = 0, duplicadosConfirmados = []) {
  if (datos.personas > mesa.capacidad) {
    throw errorValidacion({
      personas: `La Mesa ${mesa.numero} tiene capacidad para ${mesa.capacidad} personas`
    });
  }

  const solapadas = await buscarSolapamientos(conexion, {
    fecha: datos.fecha,
    hora: datos.hora,
    mesaId: mesa.id,
    excluirId
  });

  if (solapadas.length > 0) {
    const otra = solapadas[0];
    throw new ErrorHttp(409,
      `La Mesa ${mesa.numero} ya tiene una reserva de ${otra.hora} a ${otra.hora_fin} ese día`,
      {
        codigo: 'mesa_ocupada',
        conflicto: { reserva_id: otra.id, hora: otra.hora, hora_fin: otra.hora_fin, estado: otra.estado }
      }
    );
  }

  const modo = config.DUPLICADOS_TELEFONO;
  if (modo === 'desactivar') return;

  const duplicados = await buscarDuplicadosTelefono(conexion, {
    telefono: datos.telefono,
    fecha: datos.fecha,
    hora: datos.hora,
    excluirId
  });

  if (duplicados.length === 0) return;

  const primera = duplicados[0];
  const descripcion = `${primera.cliente}, ${primera.hora} a ${primera.hora_fin} en la Mesa ${primera.mesa_numero} (${primera.estado})`;

  if (modo === 'bloquear') {
    throw new ErrorHttp(409,
      `Este teléfono ya tiene una reserva que se solapa ese día: ${descripcion}`,
      { codigo: 'telefono_duplicado', duplicados }
    );
  }

  // modo 'advertir'
  const sinConfirmar = duplicados.filter((d) => !duplicadosConfirmados.includes(d.id));

  if (sinConfirmar.length > 0) {
    throw new ErrorHttp(409,
      duplicados.length === 1
        ? `Este teléfono ya tiene una reserva que se solapa ese día: ${descripcion}. ¿Registrar otra?`
        : `Este teléfono ya tiene ${duplicados.length} reservas que se solapan ese día. ¿Registrar otra?`,
      { codigo: 'posible_duplicado', requiere_confirmacion: true, duplicados }
    );
  }
}


/* =========================================================
   CONFIGURACIÓN (para el frontend)
   GET /api/reservas/configuracion
========================================================= */

const obtenerConfiguracion = (req, res) => {
  const ahora = ahoraServidor();

  res.json({
    duracion_minutos: DURACION,
    hora_apertura: config.HORA_APERTURA,
    hora_cierre: config.HORA_CIERRE,
    ultima_hora_inicio: ultimaHoraInicio(),
    dias_maximos_anticipacion: config.DIAS_MAXIMOS_ANTICIPACION,
    personas_maximo: config.PERSONAS_MAXIMO,
    estados: config.ESTADOS,
    estados_activos: config.ESTADOS_ACTIVOS,
    estados_iniciales: config.ESTADOS_INICIALES,
    transiciones: config.TRANSICIONES,
    duplicados_telefono: config.DUPLICADOS_TELEFONO,
    minutos_aviso_proxima: config.MINUTOS_AVISO_PROXIMA,
    hoy: ahora.fecha,
    hora_actual: ahora.hora
  });
};


/* =========================================================
   RESERVAS POR CERRAR
   GET /api/reservas/por-cerrar
   Pendientes o Confirmadas cuyo horario (hora + duración) ya
   terminó. No se cambia ningún estado automáticamente.
========================================================= */

const obtenerPorCerrar = async (req, res) => {
  try {
    const ahora = ahoraServidor();

    const [reservas] = await pool.query(`
      ${SELECT_RESERVA}
      WHERE r.estado IN (?)
        AND (
          r.fecha < ?
          OR (r.fecha = ? AND ADDTIME(r.hora, SEC_TO_TIME(${DURACION} * 60)) <= CAST(? AS TIME))
        )
      ORDER BY r.fecha ASC, r.hora ASC, m.numero ASC
      LIMIT 200
    `, [config.ESTADOS_ACTIVOS, ahora.fecha, ahora.fecha, ahora.hora]);

    res.json(reservas.map((reserva) => decorarReserva(reserva, ahora)));

  } catch (error) {
    responderError(res, error, 'Error al obtener las reservas por cerrar');
  }
};


/* =========================================================
   LISTAR RESERVAS
   GET /api/reservas?fecha=&desde=&hasta=&estado=&mesa_id=&q=
========================================================= */

const obtenerReservas = async (req, res) => {
  try {
    const filtros = req.query || {};
    const errores = validarFiltros(filtros);

    if (Object.keys(errores).length > 0) {
      throw new ErrorHttp(400, 'Filtros no válidos', { errores });
    }

    const condiciones = [];
    const parametros = [];

    if (filtros.fecha) {
      condiciones.push('r.fecha = ?');
      parametros.push(filtros.fecha);
    }
    if (filtros.desde) {
      condiciones.push('r.fecha >= ?');
      parametros.push(filtros.desde);
    }
    if (filtros.hasta) {
      condiciones.push('r.fecha <= ?');
      parametros.push(filtros.hasta);
    }
    if (filtros.estado) {
      condiciones.push('r.estado = ?');
      parametros.push(filtros.estado);
    }
    if (filtros.mesa_id) {
      condiciones.push('r.mesa_id = ?');
      parametros.push(Number(filtros.mesa_id));
    }
    if (filtros.q && String(filtros.q).trim() !== '') {
      const texto = `%${String(filtros.q).trim().replace(/[\\%_]/g, '\\$&')}%`;
      condiciones.push('(r.cliente LIKE ? OR r.telefono LIKE ?)');
      parametros.push(texto, texto);
    }

    const where = condiciones.length > 0 ? `WHERE ${condiciones.join(' AND ')}` : '';

    const [reservas] = await pool.query(
      `${SELECT_RESERVA} ${where} ORDER BY r.fecha ASC, r.hora ASC, m.numero ASC LIMIT 500`,
      parametros
    );

    const ahora = ahoraServidor();
    res.json(reservas.map((reserva) => decorarReserva(reserva, ahora)));

  } catch (error) {
    responderError(res, error, 'Error al obtener las reservas');
  }
};


/* =========================================================
   DISPONIBILIDAD DE MESAS
   GET /api/reservas/disponibilidad?fecha=&hora=&personas=&excluir=
========================================================= */

const obtenerDisponibilidad = async (req, res) => {
  try {
    const consulta = req.query || {};
    const errores = validarConsultaDisponibilidad(consulta);

    if (Object.keys(errores).length > 0) {
      throw new ErrorHttp(400, 'Parámetros de disponibilidad no válidos', { errores });
    }

    const hora = consulta.hora.substring(0, 5);
    const personas = consulta.personas ? Number(consulta.personas) : null;
    const excluirId = consulta.excluir ? Number(consulta.excluir) : 0;

    const [mesas] = await pool.query(
      'SELECT id, numero, capacidad, estado FROM mesas ORDER BY numero ASC'
    );

    const solapadas = await buscarSolapamientos(pool, {
      fecha: consulta.fecha,
      hora,
      excluirId
    });

    const resultado = mesas.map((mesa) => {
      const conflicto = solapadas.find((r) => r.mesa_id === mesa.id) || null;
      let motivo = null;

      if (conflicto) {
        motivo = `Reservada de ${conflicto.hora} a ${conflicto.hora_fin}`;
      } else if (personas !== null && personas > mesa.capacidad) {
        motivo = `Capacidad insuficiente (${mesa.capacidad} personas)`;
      }

      return {
        id: mesa.id,
        numero: mesa.numero,
        capacidad: mesa.capacidad,
        estado_fisico: mesa.estado,
        disponible: motivo === null,
        motivo,
        conflicto: conflicto
          ? { reserva_id: conflicto.id, hora: conflicto.hora, hora_fin: conflicto.hora_fin }
          : null
      };
    });

    res.json({
      fecha: consulta.fecha,
      hora,
      hora_fin: deMinutos(aMinutos(hora) + DURACION),
      duracion_minutos: DURACION,
      personas,
      mesas: resultado
    });

  } catch (error) {
    responderError(res, error, 'Error al consultar la disponibilidad');
  }
};


/* =========================================================
   OBTENER RESERVA POR ID
   GET /api/reservas/:id
========================================================= */

const obtenerReservaPorId = async (req, res) => {
  try {
    const id = leerId(req.params.id);
    const reserva = await obtenerReservaCompleta(pool, id);

    if (!reserva) {
      throw new ErrorHttp(404, 'Reserva no encontrada');
    }

    res.json(decorarReserva(reserva));

  } catch (error) {
    responderError(res, error, 'Error al obtener la reserva');
  }
};


/* =========================================================
   CREAR RESERVA
   POST /api/reservas
========================================================= */

const crearReserva = async (req, res) => {
  try {
    const { errores, datos } = validarDatosReserva(req.body, { ahora: ahoraServidor() });
    const confirmacion = validarConfirmacionDuplicados((req.body || {}).confirmar_duplicados);

    if (confirmacion.error) errores.confirmar_duplicados = confirmacion.error;

    if (Object.keys(errores).length > 0) {
      throw errorValidacion(errores);
    }

    const reserva = await conTransaccion(async (conexion) => {
      await bloquearTelefono(conexion, datos.telefono);
      const mesa = await bloquearMesa(conexion, datos.mesa_id);

      await comprobarReglasDeMesa(conexion, mesa, datos, 0, confirmacion.ids);

      const [resultado] = await conexion.query(`
        INSERT INTO reservas
          (cliente, telefono, fecha, hora, personas, mesa_id, estado, notas)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `, [
        datos.cliente,
        datos.telefono,
        datos.fecha,
        datos.hora,
        datos.personas,
        datos.mesa_id,
        datos.estado,
        datos.notas
      ]);

      return obtenerReservaCompleta(conexion, resultado.insertId);
    });

    res.status(201).json({
      mensaje: 'Reserva creada correctamente',
      reserva: decorarReserva(reserva)
    });

  } catch (error) {
    responderError(res, error, 'Error al crear la reserva');
  }
};


/* =========================================================
   EDITAR DATOS DE UNA RESERVA
   PUT /api/reservas/:id
   El estado NO se cambia aquí (usar PATCH /:id/estado).
========================================================= */

const actualizarReserva = async (req, res) => {
  try {
    const id = leerId(req.params.id);

    const reserva = await conTransaccion(async (conexion) => {
      // 1. Bloquear la reserva: nadie más puede cambiarla mientras tanto
      const original = await bloquearReserva(conexion, id);

      if (!config.ESTADOS_ACTIVOS.includes(original.estado)) {
        throw new ErrorHttp(409,
          `No se puede editar una reserva en estado ${original.estado}`);
      }

      const { errores, datos } = validarDatosReserva(req.body, {
        ahora: ahoraServidor(),
        original
      });
      const confirmacion = validarConfirmacionDuplicados((req.body || {}).confirmar_duplicados);

      if (confirmacion.error) errores.confirmar_duplicados = confirmacion.error;

      if (Object.keys(errores).length > 0) {
        throw errorValidacion(errores);
      }

      // 2. Bloquear el teléfono y la mesa de destino. La mesa anterior
      //    no necesita bloqueo: al salir de ella no se crea conflicto.
      await bloquearTelefono(conexion, datos.telefono);
      const mesa = await bloquearMesa(conexion, datos.mesa_id);

      // 3. Reglas, ignorando la propia reserva
      await comprobarReglasDeMesa(conexion, mesa, datos, id, confirmacion.ids);

      await conexion.query(`
        UPDATE reservas
        SET cliente = ?, telefono = ?, fecha = ?, hora = ?,
            personas = ?, mesa_id = ?, notas = ?
        WHERE id = ?
      `, [
        datos.cliente,
        datos.telefono,
        datos.fecha,
        datos.hora,
        datos.personas,
        datos.mesa_id,
        datos.notas,
        id
      ]);

      return obtenerReservaCompleta(conexion, id);
    });

    res.json({
      mensaje: 'Reserva actualizada correctamente',
      reserva: decorarReserva(reserva)
    });

  } catch (error) {
    responderError(res, error, 'Error al actualizar la reserva');
  }
};


/* =========================================================
   CAMBIAR ESTADO
   PATCH /api/reservas/:id/estado   { "estado": "Confirmada" }
========================================================= */

const cambiarEstadoReserva = async (req, res) => {
  try {
    const id = leerId(req.params.id);
    const estadoNuevo = (req.body || {}).estado;

    const mensajeEstado = validarEstado(estadoNuevo);
    if (mensajeEstado) {
      throw errorValidacion({ estado: mensajeEstado });
    }

    const reserva = await conTransaccion(async (conexion) => {
      const actual = await bloquearReserva(conexion, id);

      if (actual.estado === estadoNuevo) {
        throw new ErrorHttp(409, `La reserva ya está en estado ${estadoNuevo}`);
      }

      const mensajeTransicion = validarTransicion(actual.estado, estadoNuevo);
      if (mensajeTransicion) {
        throw new ErrorHttp(409, mensajeTransicion);
      }

      if (
        config.ESTADOS_REQUIEREN_HORA_CUMPLIDA.includes(estadoNuevo) &&
        !horaCumplida(actual, ahoraServidor())
      ) {
        throw new ErrorHttp(409,
          `Solo se puede marcar como ${estadoNuevo} cuando haya llegado la hora de la reserva`);
      }

      // Pasar entre Pendiente y Confirmada no cambia la ocupación
      // (ambos son activos) y los estados finales liberan el horario,
      // así que no hace falta volver a comprobar solapamientos.
      await conexion.query(
        'UPDATE reservas SET estado = ? WHERE id = ?',
        [estadoNuevo, id]
      );

      return obtenerReservaCompleta(conexion, id);
    });

    res.json({
      mensaje: `Reserva marcada como ${estadoNuevo}`,
      reserva: decorarReserva(reserva)
    });

  } catch (error) {
    responderError(res, error, 'Error al cambiar el estado de la reserva');
  }
};


/* =========================================================
   ELIMINAR RESERVA
   DELETE /api/reservas/:id
   Una reserva Confirmada debe cancelarse antes.
   No modifica la mesa: su estado físico es independiente.
========================================================= */

const eliminarReserva = async (req, res) => {
  try {
    const id = leerId(req.params.id);

    await conTransaccion(async (conexion) => {
      const reserva = await bloquearReserva(conexion, id);

      if (config.ESTADOS_NO_ELIMINABLES.includes(reserva.estado)) {
        throw new ErrorHttp(409,
          `Una reserva ${reserva.estado.toLowerCase()} debe cancelarse antes de eliminarla`);
      }

      await conexion.query('DELETE FROM reservas WHERE id = ?', [id]);
    });

    res.json({ mensaje: 'Reserva eliminada correctamente' });

  } catch (error) {
    responderError(res, error, 'Error al eliminar la reserva');
  }
};


module.exports = {
  obtenerConfiguracion,
  obtenerPorCerrar,
  obtenerReservas,
  obtenerDisponibilidad,
  obtenerReservaPorId,
  crearReserva,
  actualizarReserva,
  cambiarEstadoReserva,
  eliminarReserva
};

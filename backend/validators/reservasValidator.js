/* =========================================================
   VALIDACIÓN DE RESERVAS
   Funciones puras (sin base de datos). La validación que
   depende de datos guardados (capacidad de la mesa,
   solapamientos) se hace en el controlador, dentro de la
   transacción.
========================================================= */

const config = require('../config/reservas');
const {
  esFechaValida,
  esHoraValida,
  normalizarHora,
  aMinutos,
  deMinutos,
  sumarDias,
  compararMomentos
} = require('../utils/tiempo');

const REGEX_TELEFONO = /^[0-9+\-\s().]+$/;

function ultimaHoraInicio() {
  return deMinutos(aMinutos(config.HORA_CIERRE) - config.DURACION_MINUTOS);
}

function esEntero(valor) {
  if (valor === null || valor === undefined || valor === '') return false;
  const numero = Number(valor);
  return Number.isInteger(numero);
}

function soloDigitos(texto) {
  return String(texto).replace(/\D/g, '');
}

/*
  Clave para comparar teléfonos: solo dígitos y, si hay más de 10,
  los 10 últimos. Así '+1 (809) 555-1234', '1-809-555-1234' y
  '809.555.1234' se consideran el mismo número.
*/
function claveTelefono(texto) {
  return soloDigitos(texto).slice(-10);
}

/*
  Campo opcional `confirmar_duplicados`: ids de las reservas del mismo
  teléfono que el empleado vio en la advertencia y aceptó.
  Devuelve { error, ids }.
*/
function validarConfirmacionDuplicados(valor) {
  if (valor === undefined || valor === null) return { error: null, ids: [] };

  const valido = Array.isArray(valor) &&
    valor.length <= 20 &&
    valor.every((id) => esEntero(id) && Number(id) >= 1);

  if (!valido) {
    return { error: 'confirmar_duplicados debe ser una lista de ids de reservas', ids: [] };
  }

  return { error: null, ids: valor.map(Number) };
}

/* ---------- Campos individuales (devuelven mensaje o null) ---------- */

function validarCliente(valor) {
  if (typeof valor !== 'string' || valor.trim() === '') return 'El nombre del cliente es obligatorio';
  const limpio = valor.trim().replace(/\s+/g, ' ');
  if (limpio.length < 2) return 'El nombre debe tener al menos 2 caracteres';
  if (limpio.length > 100) return 'El nombre no puede superar 100 caracteres';
  return null;
}

function validarTelefono(valor) {
  if (typeof valor !== 'string' || valor.trim() === '') return 'El teléfono es obligatorio';
  const limpio = valor.trim();
  if (limpio.length > 30) return 'El teléfono no puede superar 30 caracteres';
  if (!REGEX_TELEFONO.test(limpio)) return 'El teléfono solo puede contener números, espacios, +, -, ( ) y puntos';
  const digitos = soloDigitos(limpio).length;
  if (digitos < 7 || digitos > 15) return 'El teléfono debe tener entre 7 y 15 dígitos';
  return null;
}

function validarFormatoFecha(valor) {
  if (!valor) return 'La fecha es obligatoria';
  if (!esFechaValida(valor)) return 'La fecha no es válida (formato AAAA-MM-DD)';
  return null;
}

function validarFormatoHora(valor) {
  if (!valor) return 'La hora es obligatoria';
  if (!esHoraValida(valor)) return 'La hora no es válida (formato HH:MM)';
  const minutos = aMinutos(valor);
  if (minutos < aMinutos(config.HORA_APERTURA) || minutos > aMinutos(ultimaHoraInicio())) {
    return `La hora debe estar entre ${config.HORA_APERTURA} y ${ultimaHoraInicio()} ` +
      `(el restaurante cierra a las ${config.HORA_CIERRE} y cada reserva dura ${config.DURACION_MINUTOS} minutos)`;
  }
  return null;
}

function validarPersonas(valor) {
  if (!esEntero(valor)) return 'La cantidad de personas debe ser un número entero';
  const n = Number(valor);
  if (n < 1) return 'Debe haber al menos 1 persona';
  if (n > config.PERSONAS_MAXIMO) return `No se aceptan reservas de más de ${config.PERSONAS_MAXIMO} personas`;
  return null;
}

function validarMesaId(valor) {
  if (!esEntero(valor) || Number(valor) < 1) return 'Debe seleccionar una mesa válida';
  return null;
}

function validarNotas(valor) {
  if (valor === undefined || valor === null || valor === '') return null;
  if (typeof valor !== 'string') return 'Las notas deben ser texto';
  if (valor.trim().length > 255) return 'Las notas no pueden superar 255 caracteres';
  return null;
}

function validarEstado(valor, permitidos = config.ESTADOS) {
  if (!valor) return 'El estado es obligatorio';
  if (!permitidos.includes(valor)) return `Estado no válido. Valores permitidos: ${permitidos.join(', ')}`;
  return null;
}

/* =========================================================
   VALIDAR DATOS COMPLETOS DE UNA RESERVA

   opciones.ahora    { fecha, hora } del servidor
   opciones.original reserva guardada (solo al editar)

   Devuelve { errores, datos }. Si `errores` está vacío,
   `datos` contiene los valores normalizados.
========================================================= */

function validarDatosReserva(cuerpo, { ahora, original = null } = {}) {
  const errores = {};
  const body = cuerpo || {};
  const esEdicion = original !== null;

  const revisar = (campo, mensaje) => {
    if (mensaje) errores[campo] = mensaje;
  };

  revisar('cliente', validarCliente(body.cliente));
  revisar('telefono', validarTelefono(body.telefono));
  revisar('fecha', validarFormatoFecha(body.fecha));
  revisar('hora', validarFormatoHora(body.hora));
  revisar('personas', validarPersonas(body.personas));
  revisar('mesa_id', validarMesaId(body.mesa_id));
  revisar('notas', validarNotas(body.notas));

  if (!esEdicion) {
    revisar('estado', validarEstado(body.estado || 'Pendiente', config.ESTADOS_INICIALES));
  }

  // Reglas sobre el momento (solo si fecha y hora tienen formato correcto)
  if (!errores.fecha && !errores.hora) {
    const hora = normalizarHora(body.hora);

    const cambioMomento = !esEdicion ||
      original.fecha !== body.fecha ||
      normalizarHora(original.hora) !== hora;

    // Al editar sin mover la reserva no se exige que siga en el futuro
    // (permite, por ejemplo, corregir el teléfono de una reserva de hoy).
    if (cambioMomento) {
      if (compararMomentos(body.fecha, hora, ahora.fecha, ahora.hora) <= 0) {
        errores.fecha = 'La reserva debe ser para una fecha y hora futuras';
      } else if (body.fecha > sumarDias(ahora.fecha, config.DIAS_MAXIMOS_ANTICIPACION)) {
        errores.fecha = `Solo se aceptan reservas con hasta ${config.DIAS_MAXIMOS_ANTICIPACION} días de anticipación`;
      }
    }
  }

  if (Object.keys(errores).length > 0) {
    return { errores, datos: null };
  }

  const notas = typeof body.notas === 'string' && body.notas.trim() !== '' ? body.notas.trim() : null;

  return {
    errores,
    datos: {
      cliente: body.cliente.trim().replace(/\s+/g, ' '),
      telefono: body.telefono.trim(),
      fecha: body.fecha,
      hora: normalizarHora(body.hora),
      personas: Number(body.personas),
      mesa_id: Number(body.mesa_id),
      notas,
      ...(esEdicion ? {} : { estado: body.estado || 'Pendiente' })
    }
  };
}

/* =========================================================
   VALIDAR CAMBIO DE ESTADO
   Devuelve un mensaje de error o null.
========================================================= */

function validarTransicion(estadoActual, estadoNuevo) {
  const permitidos = config.TRANSICIONES[estadoActual] || [];

  if (!permitidos.includes(estadoNuevo)) {
    if (permitidos.length === 0) {
      return `Una reserva ${estadoActual.toLowerCase()} ya no puede cambiar de estado`;
    }
    return `No se puede pasar de ${estadoActual} a ${estadoNuevo}. Opciones: ${permitidos.join(', ')}`;
  }

  return null;
}

/* =========================================================
   VALIDAR PARÁMETROS DE DISPONIBILIDAD
========================================================= */

function validarConsultaDisponibilidad(query) {
  const errores = {};
  const fecha = validarFormatoFecha(query.fecha);
  const hora = validarFormatoHora(query.hora);
  if (fecha) errores.fecha = fecha;
  if (hora) errores.hora = hora;

  if (query.personas !== undefined && query.personas !== '') {
    const personas = validarPersonas(query.personas);
    if (personas) errores.personas = personas;
  }

  if (query.excluir !== undefined && query.excluir !== '' && (!esEntero(query.excluir) || Number(query.excluir) < 1)) {
    errores.excluir = 'El parámetro excluir debe ser el id de una reserva';
  }

  return errores;
}

/* =========================================================
   VALIDAR FILTROS DEL LISTADO
========================================================= */

function validarFiltros(query) {
  const errores = {};

  for (const campo of ['fecha', 'desde', 'hasta']) {
    if (query[campo] && !esFechaValida(query[campo])) {
      errores[campo] = 'Fecha no válida (formato AAAA-MM-DD)';
    }
  }

  if (query.estado) {
    const mensaje = validarEstado(query.estado);
    if (mensaje) errores.estado = mensaje;
  }

  if (query.mesa_id && (!esEntero(query.mesa_id) || Number(query.mesa_id) < 1)) {
    errores.mesa_id = 'Mesa no válida';
  }

  if (query.q && String(query.q).length > 100) {
    errores.q = 'La búsqueda no puede superar 100 caracteres';
  }

  return errores;
}

module.exports = {
  validarDatosReserva,
  validarTransicion,
  validarEstado,
  validarConsultaDisponibilidad,
  validarFiltros,
  ultimaHoraInicio,
  soloDigitos,
  claveTelefono,
  validarTelefono,
  validarConfirmacionDuplicados
};

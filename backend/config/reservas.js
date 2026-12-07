/* =========================================================
   REGLAS DE NEGOCIO DEL MÓDULO DE RESERVAS
   Única fuente de verdad: el frontend las obtiene de
   GET /api/reservas/configuracion.
========================================================= */

const DURACION_MINUTOS = Number(process.env.RESERVA_DURACION_MIN) || 120;
const HORA_APERTURA = process.env.RESERVA_HORA_APERTURA || '11:00';
const HORA_CIERRE = process.env.RESERVA_HORA_CIERRE || '23:00';

const ESTADOS = ['Pendiente', 'Confirmada', 'Cancelada', 'Completada', 'No asistió'];

// Estados que ocupan la mesa en su horario
const ESTADOS_ACTIVOS = ['Pendiente', 'Confirmada'];

// Estados permitidos al crear una reserva
const ESTADOS_INICIALES = ['Pendiente', 'Confirmada'];

// Cambios de estado permitidos (los finales no tienen salida)
const TRANSICIONES = {
  'Pendiente': ['Confirmada', 'Cancelada'],
  'Confirmada': ['Pendiente', 'Completada', 'No asistió', 'Cancelada'],
  'Cancelada': [],
  'Completada': [],
  'No asistió': []
};

// Solo se pueden marcar cuando la hora de la reserva ya llegó
const ESTADOS_REQUIEREN_HORA_CUMPLIDA = ['Completada', 'No asistió'];

// Una reserva confirmada debe cancelarse antes de poder eliminarse
const ESTADOS_NO_ELIMINABLES = ['Confirmada'];

/*
  Mismo teléfono con dos reservas activas que se solapan (en
  cualquier mesa):
    'advertir'   -> 409 con los datos de la reserva existente; el
                    empleado puede confirmar y registrar igualmente.
    'bloquear'   -> 409 sin opción de confirmar.
    'desactivar' -> no se comprueba.
*/
const MODOS_DUPLICADOS_TELEFONO = ['advertir', 'bloquear', 'desactivar'];
const DUPLICADOS_TELEFONO = process.env.RESERVA_DUPLICADOS_TELEFONO || 'advertir';

if (!MODOS_DUPLICADOS_TELEFONO.includes(DUPLICADOS_TELEFONO)) {
  throw new Error(
    `RESERVA_DUPLICADOS_TELEFONO="${DUPLICADOS_TELEFONO}" no es válido. ` +
    `Valores permitidos: ${MODOS_DUPLICADOS_TELEFONO.join(', ')}`
  );
}

// Minutos antes del inicio en que una reserva se considera "próxima"
// y la página de Mesas muestra un aviso.
const MINUTOS_AVISO_PROXIMA = Number(process.env.RESERVA_AVISO_MIN) || 30;

module.exports = {
  DURACION_MINUTOS,
  HORA_APERTURA,
  HORA_CIERRE,
  DIAS_MAXIMOS_ANTICIPACION: 90,
  PERSONAS_MAXIMO: 50,
  ESTADOS,
  ESTADOS_ACTIVOS,
  ESTADOS_INICIALES,
  TRANSICIONES,
  ESTADOS_REQUIEREN_HORA_CUMPLIDA,
  ESTADOS_NO_ELIMINABLES,
  MODOS_DUPLICADOS_TELEFONO,
  // Se lee en cada petición (las pruebas pueden cambiarlo en caliente)
  DUPLICADOS_TELEFONO,
  MINUTOS_AVISO_PROXIMA
};

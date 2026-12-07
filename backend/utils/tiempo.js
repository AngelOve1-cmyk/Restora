/* =========================================================
   UTILIDADES DE FECHA Y HORA
   Fechas como texto 'YYYY-MM-DD' y horas como 'HH:MM'.
   "Ahora" se toma de la hora local del servidor (la zona
   horaria del restaurante).
========================================================= */

const REGEX_FECHA = /^\d{4}-\d{2}-\d{2}$/;
const REGEX_HORA = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

const dosDigitos = (n) => String(n).padStart(2, '0');

function esFechaValida(texto) {
  if (typeof texto !== 'string' || !REGEX_FECHA.test(texto)) return false;
  const [a, m, d] = texto.split('-').map(Number);
  const fecha = new Date(a, m - 1, d);
  return fecha.getFullYear() === a && fecha.getMonth() === m - 1 && fecha.getDate() === d;
}

function esHoraValida(texto) {
  return typeof texto === 'string' && REGEX_HORA.test(texto);
}

// '19:30' o '19:30:00' -> 1170
function aMinutos(hora) {
  const [h, m] = hora.split(':').map(Number);
  return h * 60 + m;
}

// 1170 -> '19:30'
function deMinutos(minutos) {
  return `${dosDigitos(Math.floor(minutos / 60))}:${dosDigitos(minutos % 60)}`;
}

function normalizarHora(hora) {
  return hora.substring(0, 5);
}

function fechaLocal(fecha = new Date()) {
  return `${fecha.getFullYear()}-${dosDigitos(fecha.getMonth() + 1)}-${dosDigitos(fecha.getDate())}`;
}

function horaLocal(fecha = new Date()) {
  return `${dosDigitos(fecha.getHours())}:${dosDigitos(fecha.getMinutes())}`;
}

function sumarDias(fechaTexto, dias) {
  const [a, m, d] = fechaTexto.split('-').map(Number);
  return fechaLocal(new Date(a, m - 1, d + dias));
}

// Compara (fecha, hora) con (fecha, hora); devuelve <0, 0 o >0
function compararMomentos(fechaA, horaA, fechaB, horaB) {
  if (fechaA !== fechaB) return fechaA < fechaB ? -1 : 1;
  return aMinutos(horaA) - aMinutos(horaB);
}

/*
  Dos reservas de la misma duración se solapan si cada una empieza
  antes de que termine la otra. Terminar exactamente cuando empieza
  la siguiente NO es solapamiento (19:30-21:30 y 21:30-23:30).
*/
function haySolapamiento(horaA, horaB, duracionMinutos) {
  const a = aMinutos(horaA);
  const b = aMinutos(horaB);
  return a < b + duracionMinutos && b < a + duracionMinutos;
}

module.exports = {
  esFechaValida,
  esHoraValida,
  aMinutos,
  deMinutos,
  normalizarHora,
  fechaLocal,
  horaLocal,
  sumarDias,
  compararMomentos,
  haySolapamiento
};

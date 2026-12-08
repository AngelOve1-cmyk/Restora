/*
  Validaciones básicas compartidas por Inventario y Pedidos.
*/

// Texto obligatorio u opcional, recortado. Devuelve { valor, error }.
function texto(valor, { nombre, max, obligatorio = false }) {
  if (valor === undefined || valor === null || (typeof valor === 'string' && valor.trim() === '')) {
    return obligatorio ? { error: `${nombre} es obligatorio` } : { valor: null };
  }
  if (typeof valor !== 'string') return { error: `${nombre} debe ser texto` };
  const limpio = valor.trim();
  if (limpio.length > max) return { error: `${nombre} admite como máximo ${max} caracteres` };
  return { valor: limpio };
}

// Entero dentro de [min, max]. Acepta número o texto con solo dígitos.
function entero(valor, { nombre, min = 0, max = 1000000, obligatorio = true }) {
  if (valor === undefined || valor === null || valor === '') {
    return obligatorio ? { error: `${nombre} es obligatorio` } : { valor: null };
  }
  const n = typeof valor === 'string' && /^-?\d+$/.test(valor.trim()) ? Number(valor) : valor;
  if (typeof n !== 'number' || !Number.isInteger(n)) return { error: `${nombre} debe ser un número entero` };
  if (n < min || n > max) return { error: `${nombre} debe estar entre ${min} y ${max}` };
  return { valor: n };
}

// Importe con hasta 2 decimales. Devuelve el valor en CENTAVOS (entero).
function importe(valor, { nombre, max = 99999999 }) {
  if (valor === undefined || valor === null || valor === '') return { error: `${nombre} es obligatorio` };
  const textoValor = typeof valor === 'number' ? String(valor) : valor;
  if (typeof textoValor !== 'string' || !/^\d{1,8}(\.\d{1,2})?$/.test(textoValor.trim())) {
    return { error: `${nombre} debe ser un número positivo con hasta 2 decimales` };
  }
  const [enteros, decimales = ''] = textoValor.trim().split('.');
  const centavos = Number(enteros) * 100 + Number(decimales.padEnd(2, '0'));
  if (centavos > max) return { error: `${nombre} es demasiado alto` };
  return { valor: centavos };
}

function idValido(valor) {
  const n = Number(valor);
  return Number.isInteger(n) && n > 0 && n <= 2147483647 && String(valor).trim() !== '' ? n : null;
}

// Centavos <-> texto decimal para SQL y JSON
const aDecimal = (centavos) => (centavos / 100).toFixed(2);
const aCentavos = (decimal) => Math.round(Number(decimal) * 100);

module.exports = { texto, entero, importe, idValido, aDecimal, aCentavos };

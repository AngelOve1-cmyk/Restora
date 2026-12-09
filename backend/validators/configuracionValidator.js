/*
  Validación de la configuración del restaurante (PUT completo:
  se envían todos los campos). Funciones puras, sin base de datos.
*/
const { texto, importe } = require('./comunes');
const { validarTelefono, soloDigitos } = require('./reservasValidator');
const { LIMITES } = require('../config/restaurante');

// Letras, símbolos de moneda, "$" y punto: RD$, US$, €, DOP...
const REGEX_MONEDA = /^[\p{L}\p{Sc}$.]+$/u;
const REGEX_RNC = /^[0-9\-\s]+$/;

// Porcentaje de 0 a 100 con hasta 2 decimales. Devuelve { valor } (número) o { error }.
function porcentaje(valor, nombre) {
  const r = importe(valor, { nombre, max: Number.MAX_SAFE_INTEGER });
  if (r.error) return { error: `${nombre} debe ser un número de 0 a ${LIMITES.porcentaje_max} con hasta 2 decimales` };
  if (r.valor > LIMITES.porcentaje_max * 100) return { error: `${nombre} debe estar entre 0 y ${LIMITES.porcentaje_max}` };
  return { valor: r.valor / 100 };
}

/*
  RNC opcional: 9 dígitos (empresa) u 11 (cédula), con o sin guiones.
  Devuelve { valor } (solo dígitos, o null si está vacío) o { error }.
  También lo usan las facturas (RNC del cliente).
*/
function validarRnc(valor, nombre = 'El RNC') {
  const rnc = texto(valor, { nombre, max: 20 });
  if (rnc.error) return rnc;
  if (rnc.valor === null) return { valor: null };
  if (!REGEX_RNC.test(rnc.valor) || ![9, 11].includes(soloDigitos(rnc.valor).length)) {
    return { error: `${nombre} debe tener 9 u 11 dígitos (puede incluir guiones)` };
  }
  return { valor: soloDigitos(rnc.valor) };
}

function validarConfiguracion(body) {
  const errores = {};
  const datos = {};
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { errores: { general: 'Datos no válidos' }, datos };
  }

  const nombre = texto(body.nombre, { nombre: 'El nombre del restaurante', max: LIMITES.nombre.max, obligatorio: true });
  if (nombre.error) errores.nombre = nombre.error;
  else if (nombre.valor.length < LIMITES.nombre.min) errores.nombre = `El nombre debe tener al menos ${LIMITES.nombre.min} caracteres`;
  else datos.nombre = nombre.valor;

  // RNC opcional: 9 dígitos (empresa) u 11 (cédula). Se guarda solo con dígitos.
  const rnc = validarRnc(body.rnc);
  if (rnc.error) errores.rnc = rnc.error; else datos.rnc = rnc.valor;

  const direccion = texto(body.direccion, { nombre: 'La dirección', max: LIMITES.direccion });
  if (direccion.error) errores.direccion = direccion.error; else datos.direccion = direccion.valor;

  const telefono = texto(body.telefono, { nombre: 'El teléfono', max: 30 });
  if (telefono.error) errores.telefono = telefono.error;
  else if (telefono.valor === null) datos.telefono = null;
  else {
    const error = validarTelefono(telefono.valor);
    if (error) errores.telefono = error; else datos.telefono = telefono.valor;
  }

  const moneda = texto(body.moneda, { nombre: 'La moneda', max: LIMITES.moneda, obligatorio: true });
  if (moneda.error) errores.moneda = moneda.error;
  else if (!REGEX_MONEDA.test(moneda.valor)) errores.moneda = 'La moneda solo admite letras y símbolos (por ejemplo RD$)';
  else datos.moneda = moneda.valor;

  const itbis = porcentaje(body.itbis_porcentaje, 'El ITBIS');
  if (itbis.error) errores.itbis_porcentaje = itbis.error; else datos.itbis_porcentaje = itbis.valor;

  const servicio = porcentaje(body.servicio_porcentaje, 'El cargo por servicio');
  if (servicio.error) errores.servicio_porcentaje = servicio.error; else datos.servicio_porcentaje = servicio.valor;

  if (typeof body.precios_incluyen_impuestos !== 'boolean') {
    errores.precios_incluyen_impuestos = 'Indique si los precios incluyen impuestos (sí o no)';
  } else datos.precios_incluyen_impuestos = body.precios_incluyen_impuestos;

  const pie = texto(body.pie_documentos, { nombre: 'El texto al pie', max: LIMITES.pie_documentos });
  if (pie.error) errores.pie_documentos = pie.error; else datos.pie_documentos = pie.valor;

  return { errores, datos };
}

module.exports = { validarConfiguracion, validarRnc };

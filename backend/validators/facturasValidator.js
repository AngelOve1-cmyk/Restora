/*
  Validación de las peticiones de facturación. Funciones puras.
*/
const { texto, idValido } = require('./comunes');
const { validarRnc } = require('./configuracionValidator');
const { METODOS_PAGO, MAX_PEDIDOS_FACTURA, LIMITES } = require('../config/facturacion');

// Lista de pedidos: enteros positivos, sin repetir, entre 1 y el máximo
function validarPedidos(valor) {
  if (!Array.isArray(valor) || valor.length === 0) return { error: 'Seleccione al menos un pedido' };
  if (valor.length > MAX_PEDIDOS_FACTURA) return { error: `Una factura admite como máximo ${MAX_PEDIDOS_FACTURA} pedidos` };
  const ids = valor.map((v) => (typeof v === 'number' || typeof v === 'string' ? idValido(v) : null));
  if (ids.some((id) => !id)) return { error: 'Hay un pedido no válido en la selección' };
  if (new Set(ids).size !== ids.length) return { error: 'Un pedido aparece repetido en la selección' };
  return { valor: ids.sort((a, b) => a - b) };
}

// Vista previa: solo los pedidos
function validarVistaPrevia(body) {
  const errores = {};
  const datos = {};
  const pedidos = validarPedidos(body?.pedido_ids);
  if (pedidos.error) errores.pedido_ids = pedidos.error; else datos.pedido_ids = pedidos.valor;
  return { errores, datos };
}

// Emisión: pedidos, cliente (opcional), RNC del cliente (opcional) y método de pago
function validarFactura(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { errores: { general: 'Datos no válidos' }, datos: {} };
  const { errores, datos } = validarVistaPrevia(body);

  const cliente = texto(body.cliente_nombre, { nombre: 'El nombre del cliente', max: LIMITES.cliente_nombre });
  if (cliente.error) errores.cliente_nombre = cliente.error; else datos.cliente_nombre = cliente.valor;

  const rnc = validarRnc(body.cliente_rnc, 'El RNC o cédula del cliente');
  if (rnc.error) errores.cliente_rnc = rnc.error; else datos.cliente_rnc = rnc.valor;

  if (!METODOS_PAGO.includes(body.metodo_pago)) {
    errores.metodo_pago = `Seleccione el método de pago (${METODOS_PAGO.join(', ')})`;
  } else datos.metodo_pago = body.metodo_pago;

  return { errores, datos };
}

function validarAnulacion(body) {
  const errores = {};
  const datos = {};
  const { min, max } = LIMITES.motivo_anulacion;
  const motivo = texto(body?.motivo, { nombre: 'El motivo de la anulación', max, obligatorio: true });
  if (motivo.error) errores.motivo = motivo.error;
  else if (motivo.valor.length < min) errores.motivo = `El motivo debe tener al menos ${min} caracteres`;
  else datos.motivo = motivo.valor;
  return { errores, datos };
}

module.exports = { validarFactura, validarVistaPrevia, validarAnulacion };

/*
  Reglas de los pedidos.

  Existencias:
  - Un pedido "Pendiente" NO descuenta inventario (solo se comprueba
    que haya existencias suficientes al crearlo o editarlo).
  - Al pasar a "En preparación" (confirmar) se descuentan las
    existencias de todos sus productos en una sola transacción.
    Si falta alguno, no se descuenta ninguno.
  - Si un pedido con existencias descontadas se cancela, se devuelven.
  - "Entregado" y "Cancelado" son estados finales.
*/

const ESTADOS = ['Pendiente', 'En preparación', 'Listo', 'Entregado', 'Cancelado'];

const ESTADOS_ACTIVOS = ['Pendiente', 'En preparación', 'Listo'];

const TRANSICIONES = {
  'Pendiente': ['En preparación', 'Cancelado'],
  'En preparación': ['Listo', 'Cancelado'],
  'Listo': ['Entregado', 'Cancelado'],
  'Entregado': [],
  'Cancelado': []
};

// Estado que descuenta las existencias al entrar en él
const ESTADO_DESCUENTA = 'En preparación';

const ESTADO_CANCELADO = 'Cancelado';

// Al pasar a este estado se registra la fecha de la venta (pedidos.entregado_en)
const ESTADO_ENTREGADO = 'Entregado';

// Solo se pueden modificar los productos de un pedido en estos estados
const ESTADOS_EDITABLES = ['Pendiente'];

const MAX_LINEAS = 50;
const MAX_CANTIDAD_LINEA = 999;

module.exports = {
  ESTADOS,
  ESTADOS_ACTIVOS,
  TRANSICIONES,
  ESTADO_DESCUENTA,
  ESTADO_CANCELADO,
  ESTADO_ENTREGADO,
  ESTADOS_EDITABLES,
  MAX_LINEAS,
  MAX_CANTIDAD_LINEA
};

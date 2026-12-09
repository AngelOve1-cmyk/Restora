/*
  Reglas de la facturación interna (segunda etapa, Fase 3).

  - Factura INTERNA, sin valor fiscal (no es un NCF / e-CF de la DGII).
  - Se factura uno o varios pedidos Entregados. Si son varios, deben
    ser de la misma mesa (la "cuenta de mesa"). Un pedido sin mesa
    solo se factura por separado.
  - Un pedido solo puede estar en una factura vigente (Emitida).
  - Las facturas no se borran: el Administrador las anula con un
    motivo, y sus pedidos vuelven a poder facturarse.
  - ITBIS, cargo por servicio, moneda y si los precios incluyen
    impuestos salen de configuracion_restaurante y se copian en la
    factura al emitirla.
*/

const ESTADOS_FACTURA = ['Emitida', 'Anulada'];
const ESTADO_EMITIDA = 'Emitida';
const ESTADO_ANULADA = 'Anulada';

const METODOS_PAGO = ['Efectivo', 'Tarjeta', 'Transferencia', 'Otro'];

// Solo se facturan pedidos en este estado
const ESTADO_FACTURABLE = 'Entregado';

const MAX_PEDIDOS_FACTURA = 50;

const LIMITES = {
  cliente_nombre: 100,
  motivo_anulacion: { min: 5, max: 255 }
};

// Número visible: F-000001
const formatoNumero = (numero) => `F-${String(numero).padStart(6, '0')}`;

const LEYENDA = 'Documento interno · no válido como comprobante fiscal';

module.exports = {
  ESTADOS_FACTURA, ESTADO_EMITIDA, ESTADO_ANULADA, METODOS_PAGO, ESTADO_FACTURABLE,
  MAX_PEDIDOS_FACTURA, LIMITES, formatoNumero, LEYENDA
};

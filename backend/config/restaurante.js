/*
  Configuración del restaurante (tabla configuracion_restaurante,
  una sola fila con id = 1). Datos que usarán los documentos
  imprimibles de las próximas fases (facturas internas y comandas).

  No es configuración fiscal: RESTORA no emite todavía comprobantes
  fiscales (NCF / e-CF). Los porcentajes empiezan en 0 % y solo los
  cambia el Administrador.
*/

const ID_CONFIGURACION = 1;

// Valores iniciales (los mismos que los DEFAULT de la tabla)
const VALORES_INICIALES = Object.freeze({
  nombre: 'RESTORA',
  rnc: null,
  direccion: null,
  telefono: null,
  moneda: 'RD$',
  itbis_porcentaje: 0,
  servicio_porcentaje: 0,
  // 1 = los precios de los productos ya son el importe final
  precios_incluyen_impuestos: true,
  pie_documentos: null
});

const LIMITES = Object.freeze({
  nombre: { min: 2, max: 100 },
  direccion: 255,
  moneda: 8,
  pie_documentos: 255,
  porcentaje_max: 100
});

module.exports = { ID_CONFIGURACION, VALORES_INICIALES, LIMITES };

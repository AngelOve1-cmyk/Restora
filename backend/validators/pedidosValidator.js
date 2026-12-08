const { texto, entero, idValido } = require('./comunes');
const { MAX_LINEAS, MAX_CANTIDAD_LINEA } = require('../config/pedidos');

/*
  Datos de un pedido: { mesa_id?, cliente?, notas?, productos: [{ producto_id, cantidad }] }
  Si un producto aparece varias veces, sus cantidades se suman.
*/
function validarPedido(body = {}) {
  const errores = {};
  const datos = {};

  if (body.mesa_id === undefined || body.mesa_id === null || body.mesa_id === '') {
    datos.mesa_id = null;
  } else if (!idValido(body.mesa_id)) {
    errores.mesa_id = 'Mesa no válida';
  } else {
    datos.mesa_id = Number(body.mesa_id);
  }

  const cliente = texto(body.cliente, { nombre: 'El cliente', max: 100 });
  if (cliente.error) errores.cliente = cliente.error; else datos.cliente = cliente.valor;

  const notas = texto(body.notas, { nombre: 'Las notas', max: 255 });
  if (notas.error) errores.notas = notas.error; else datos.notas = notas.valor;

  if (!Array.isArray(body.productos) || body.productos.length === 0) {
    errores.productos = 'El pedido debe tener al menos un producto';
  } else if (body.productos.length > MAX_LINEAS) {
    errores.productos = `Un pedido admite como máximo ${MAX_LINEAS} líneas`;
  } else {
    const cantidades = new Map();
    for (const [i, linea] of body.productos.entries()) {
      const id = idValido(linea?.producto_id);
      const cantidad = entero(linea?.cantidad, { nombre: 'La cantidad', min: 1, max: MAX_CANTIDAD_LINEA });
      if (!id) { errores.productos = `Línea ${i + 1}: producto no válido`; break; }
      if (cantidad.error) { errores.productos = `Línea ${i + 1}: ${cantidad.error}`; break; }
      cantidades.set(id, (cantidades.get(id) || 0) + cantidad.valor);
    }
    if (!errores.productos) {
      for (const total of cantidades.values()) {
        if (total > MAX_CANTIDAD_LINEA) errores.productos = `La cantidad de un producto no puede superar ${MAX_CANTIDAD_LINEA}`;
      }
      // Ordenadas por id: los productos se bloquean siempre en el mismo orden
      datos.lineas = [...cantidades.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([producto_id, cantidad]) => ({ producto_id, cantidad }));
    }
  }

  if (datos.mesa_id === null && !datos.cliente && !errores.cliente) {
    errores.cliente = 'Indique una mesa o el nombre del cliente';
  }

  return { errores, datos };
}

module.exports = { validarPedido };

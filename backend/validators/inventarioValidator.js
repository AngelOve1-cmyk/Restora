const { texto, entero, importe, idValido } = require('./comunes');

const TIPOS_MOVIMIENTO = ['Entrada', 'Salida'];
const CANTIDAD_MAXIMA = 1000000;

function validarCategoria(body = {}) {
  const errores = {};
  const r = texto(body.nombre, { nombre: 'El nombre', max: 60, obligatorio: true });
  if (r.error) errores.nombre = r.error;
  return { errores, datos: { nombre: r.valor } };
}

/*
  Producto. Al crear se acepta `cantidad` (existencia inicial).
  Al editar, la cantidad NO se modifica aquí: se usan movimientos,
  para que todo cambio de existencias quede en el historial.
*/
function validarProducto(body = {}, { creando }) {
  const errores = {};
  const datos = {};

  const nombre = texto(body.nombre, { nombre: 'El nombre', max: 100, obligatorio: true });
  if (nombre.error) errores.nombre = nombre.error; else datos.nombre = nombre.valor;

  const descripcion = texto(body.descripcion, { nombre: 'La descripción', max: 255 });
  if (descripcion.error) errores.descripcion = descripcion.error; else datos.descripcion = descripcion.valor;

  if (body.categoria_id === undefined || body.categoria_id === null || body.categoria_id === '') {
    datos.categoria_id = null;
  } else if (!idValido(body.categoria_id)) {
    errores.categoria_id = 'Categoría no válida';
  } else {
    datos.categoria_id = Number(body.categoria_id);
  }

  const precio = importe(body.precio, { nombre: 'El precio' });
  if (precio.error) errores.precio = precio.error; else datos.precio_centavos = precio.valor;

  const minimo = entero(body.stock_minimo ?? 0, { nombre: 'El stock mínimo', min: 0, max: CANTIDAD_MAXIMA });
  if (minimo.error) errores.stock_minimo = minimo.error; else datos.stock_minimo = minimo.valor;

  if (creando) {
    const cantidad = entero(body.cantidad ?? 0, { nombre: 'La cantidad inicial', min: 0, max: CANTIDAD_MAXIMA });
    if (cantidad.error) errores.cantidad = cantidad.error; else datos.cantidad = cantidad.valor;
  } else if (body.cantidad !== undefined) {
    errores.cantidad = 'La cantidad se modifica registrando una entrada o salida de inventario';
  }

  if (body.activo === undefined) {
    datos.activo = creando ? true : undefined;
  } else if (typeof body.activo !== 'boolean') {
    errores.activo = 'El campo activo debe ser verdadero o falso';
  } else {
    datos.activo = body.activo;
  }

  return { errores, datos };
}

function validarMovimiento(body = {}) {
  const errores = {};
  const datos = {};

  if (!TIPOS_MOVIMIENTO.includes(body.tipo)) errores.tipo = 'El tipo debe ser Entrada o Salida';
  else datos.tipo = body.tipo;

  const cantidad = entero(body.cantidad, { nombre: 'La cantidad', min: 1, max: CANTIDAD_MAXIMA });
  if (cantidad.error) errores.cantidad = cantidad.error; else datos.cantidad = cantidad.valor;

  const motivo = texto(body.motivo, { nombre: 'El motivo', max: 255 });
  if (motivo.error) errores.motivo = motivo.error; else datos.motivo = motivo.valor;

  return { errores, datos };
}

module.exports = { validarCategoria, validarProducto, validarMovimiento, TIPOS_MOVIMIENTO, CANTIDAD_MAXIMA };

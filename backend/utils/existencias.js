/*
  Cambios de existencias. ÚNICO punto del sistema que modifica
  productos.cantidad, y siempre deja un movimiento en el historial.

  Se usa dentro de conTransaccion(). Los productos deben bloquearse
  antes con bloquearProductos() (SELECT ... FOR UPDATE), siempre en
  orden de id, para que dos operaciones simultáneas sobre el mismo
  producto se pongan en fila y no se produzcan interbloqueos.
*/
const { ErrorHttp } = require('./errores');

// Bloquea y devuelve los productos indicados (Map id -> fila)
async function bloquearProductos(conexion, ids) {
  const unicos = [...new Set(ids)].sort((a, b) => a - b);
  const productos = new Map();
  if (unicos.length === 0) return productos;

  const [filas] = await conexion.query(
    `SELECT id, nombre, precio, cantidad, stock_minimo, activo
       FROM productos WHERE id IN (?) ORDER BY id FOR UPDATE`,
    [unicos]
  );
  for (const fila of filas) productos.set(fila.id, fila);
  return productos;
}

/*
  Aplica una entrada o salida sobre un producto YA bloqueado.
  Actualiza también el objeto `producto` en memoria.
  usuarioId: quién hace el movimiento (usuario de la sesión). Es
  obligatorio: ningún movimiento nuevo queda sin autor.
*/
async function moverExistencias(conexion, producto, { tipo, cantidad, motivo = null, pedidoId = null, usuarioId }) {
  if (!usuarioId) throw new Error('moverExistencias() requiere el usuario que hace el movimiento');
  const anterior = producto.cantidad;
  const nueva = tipo === 'Entrada' ? anterior + cantidad : anterior - cantidad;

  if (nueva < 0) {
    throw new ErrorHttp(409, `Existencias insuficientes de "${producto.nombre}": hay ${anterior} y se necesitan ${cantidad}`, {
      codigo: 'existencias_insuficientes',
      producto_id: producto.id,
      disponible: anterior,
      solicitado: cantidad
    });
  }

  await conexion.query('UPDATE productos SET cantidad = ? WHERE id = ?', [nueva, producto.id]);
  await conexion.query(
    `INSERT INTO movimientos_inventario
       (producto_id, tipo, cantidad, cantidad_anterior, cantidad_nueva, motivo, pedido_id, usuario_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [producto.id, tipo, cantidad, anterior, nueva, motivo, pedidoId, usuarioId]
  );

  producto.cantidad = nueva;
  return { anterior, nueva };
}

module.exports = { bloquearProductos, moverExistencias };

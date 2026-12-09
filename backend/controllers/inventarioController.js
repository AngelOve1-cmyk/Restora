/*
  Módulo de Inventario: categorías, productos y movimientos.
  Inventario es la única fuente de productos y existencias que
  usa el módulo de Pedidos.
*/
const pool = require('../config/database');
const { conTransaccion } = require('../utils/transaccion');
const { ErrorHttp, responderError } = require('../utils/errores');
const { bloquearProductos, moverExistencias } = require('../utils/existencias');
const { idValido, aDecimal } = require('../validators/comunes');
const {
  validarCategoria, validarProducto, validarMovimiento, TIPOS_MOVIMIENTO
} = require('../validators/inventarioValidator');

const hayErrores = (errores) => Object.keys(errores).length > 0;

function errorValidacion(errores) {
  return new ErrorHttp(400, Object.values(errores)[0], { errores });
}

function errorDuplicado(error, mensaje) {
  if (error.code === 'ER_DUP_ENTRY') return new ErrorHttp(409, mensaje, { errores: { nombre: mensaje } });
  return error;
}

/* ---------------------------------------------------------
   Presentación de un producto
--------------------------------------------------------- */

const SELECT_PRODUCTO = `
  SELECT p.id, p.nombre, p.descripcion, p.categoria_id, c.nombre AS categoria,
         p.precio, p.cantidad, p.stock_minimo, p.activo, p.creado_en, p.actualizado_en,
         (SELECT COUNT(*) FROM pedido_detalle d WHERE d.producto_id = p.id) AS veces_pedido
    FROM productos p
    LEFT JOIN categorias c ON c.id = p.categoria_id`;

function decorarProducto(p) {
  const cantidad = Number(p.cantidad);
  const minimo = Number(p.stock_minimo);
  return {
    ...p,
    precio: Number(p.precio),
    activo: Boolean(p.activo),
    veces_pedido: Number(p.veces_pedido || 0),
    agotado: cantidad === 0,
    bajo_stock: cantidad <= minimo,
    eliminable: Number(p.veces_pedido || 0) === 0
  };
}

async function buscarProducto(conexion, id) {
  const [filas] = await conexion.query(`${SELECT_PRODUCTO} WHERE p.id = ?`, [id]);
  return filas[0] ? decorarProducto(filas[0]) : null;
}

async function comprobarCategoria(conexion, categoriaId) {
  if (categoriaId === null) return;
  const [filas] = await conexion.query('SELECT id FROM categorias WHERE id = ?', [categoriaId]);
  if (filas.length === 0) {
    throw new ErrorHttp(400, 'La categoría seleccionada no existe', { errores: { categoria_id: 'La categoría seleccionada no existe' } });
  }
}

/* =========================================================
   CATEGORÍAS
========================================================= */

const obtenerCategorias = async (req, res) => {
  try {
    const [filas] = await pool.query(`
      SELECT c.id, c.nombre, COUNT(p.id) AS productos
        FROM categorias c LEFT JOIN productos p ON p.categoria_id = c.id
       GROUP BY c.id, c.nombre
       ORDER BY c.nombre`);
    res.json(filas.map((c) => ({ ...c, productos: Number(c.productos) })));
  } catch (error) {
    responderError(res, error, 'Error al obtener las categorías');
  }
};

const crearCategoria = async (req, res) => {
  try {
    const { errores, datos } = validarCategoria(req.body);
    if (hayErrores(errores)) throw errorValidacion(errores);

    const [r] = await pool.query('INSERT INTO categorias (nombre) VALUES (?)', [datos.nombre])
      .catch((e) => { throw errorDuplicado(e, 'Ya existe una categoría con ese nombre'); });
    res.status(201).json({ mensaje: 'Categoría creada correctamente', categoria: { id: r.insertId, nombre: datos.nombre, productos: 0 } });
  } catch (error) {
    responderError(res, error, 'Error al crear la categoría');
  }
};

const actualizarCategoria = async (req, res) => {
  try {
    const id = idValido(req.params.id);
    if (!id) throw new ErrorHttp(404, 'Categoría no encontrada');
    const { errores, datos } = validarCategoria(req.body);
    if (hayErrores(errores)) throw errorValidacion(errores);

    const [r] = await pool.query('UPDATE categorias SET nombre = ? WHERE id = ?', [datos.nombre, id])
      .catch((e) => { throw errorDuplicado(e, 'Ya existe una categoría con ese nombre'); });
    if (r.affectedRows === 0) throw new ErrorHttp(404, 'Categoría no encontrada');
    res.json({ mensaje: 'Categoría actualizada correctamente' });
  } catch (error) {
    responderError(res, error, 'Error al actualizar la categoría');
  }
};

const eliminarCategoria = async (req, res) => {
  try {
    const id = idValido(req.params.id);
    if (!id) throw new ErrorHttp(404, 'Categoría no encontrada');
    const [r] = await pool.query('DELETE FROM categorias WHERE id = ?', [id]);
    if (r.affectedRows === 0) throw new ErrorHttp(404, 'Categoría no encontrada');
    res.json({ mensaje: 'Categoría eliminada correctamente' });
  } catch (error) {
    if (error.code === 'ER_ROW_IS_REFERENCED_2' || error.code === 'ER_ROW_IS_REFERENCED') {
      return res.status(409).json({ mensaje: 'No se puede eliminar la categoría porque tiene productos. Cambie primero la categoría de esos productos.' });
    }
    responderError(res, error, 'Error al eliminar la categoría');
  }
};

/* =========================================================
   PRODUCTOS
========================================================= */

/*
  Filtros: q (nombre o descripción), categoria_id ('sin' = sin
  categoría), estado (activos | inactivos | todos; por defecto
  activos), bajo_stock=1 (cantidad <= stock mínimo).
*/
const obtenerProductos = async (req, res) => {
  try {
    const condiciones = [];
    const valores = [];
    const { q, categoria_id: categoria, estado = 'activos', bajo_stock: bajo } = req.query;

    if (typeof q === 'string' && q.trim()) {
      if (q.length > 100) throw new ErrorHttp(400, 'La búsqueda es demasiado larga');
      condiciones.push('(p.nombre LIKE ? OR p.descripcion LIKE ?)');
      const patron = `%${q.trim().replace(/[\\%_]/g, '\\$&')}%`;
      valores.push(patron, patron);
    }
    if (categoria === 'sin') {
      condiciones.push('p.categoria_id IS NULL');
    } else if (categoria !== undefined && categoria !== '') {
      const idCategoria = idValido(categoria);
      if (!idCategoria) throw new ErrorHttp(400, 'Categoría no válida');
      condiciones.push('p.categoria_id = ?');
      valores.push(idCategoria);
    }
    if (estado === 'activos') condiciones.push('p.activo = 1');
    else if (estado === 'inactivos') condiciones.push('p.activo = 0');
    else if (estado !== 'todos') throw new ErrorHttp(400, 'Estado no válido (activos, inactivos o todos)');
    if (bajo === '1' || bajo === 'true') condiciones.push('p.cantidad <= p.stock_minimo');

    const where = condiciones.length ? `WHERE ${condiciones.join(' AND ')}` : '';
    const [filas] = await pool.query(`${SELECT_PRODUCTO} ${where} ORDER BY p.nombre`, valores);
    res.json(filas.map(decorarProducto));
  } catch (error) {
    responderError(res, error, 'Error al obtener los productos');
  }
};

const obtenerProductoPorId = async (req, res) => {
  try {
    const id = idValido(req.params.id);
    const producto = id && await buscarProducto(pool, id);
    if (!producto) throw new ErrorHttp(404, 'Producto no encontrado');
    res.json(producto);
  } catch (error) {
    responderError(res, error, 'Error al obtener el producto');
  }
};

const crearProducto = async (req, res) => {
  try {
    const { errores, datos } = validarProducto(req.body, { creando: true });
    if (hayErrores(errores)) throw errorValidacion(errores);

    const producto = await conTransaccion(async (conexion) => {
      await comprobarCategoria(conexion, datos.categoria_id);

      const [r] = await conexion.query(
        `INSERT INTO productos (nombre, descripcion, categoria_id, precio, cantidad, stock_minimo, activo)
         VALUES (?, ?, ?, ?, 0, ?, ?)`,
        [datos.nombre, datos.descripcion, datos.categoria_id, aDecimal(datos.precio_centavos), datos.stock_minimo, datos.activo ? 1 : 0]
      ).catch((e) => { throw errorDuplicado(e, 'Ya existe un producto con ese nombre'); });

      // La existencia inicial queda registrada como primera entrada
      if (datos.cantidad > 0) {
        const bloqueados = await bloquearProductos(conexion, [r.insertId]);
        await moverExistencias(conexion, bloqueados.get(r.insertId), {
          tipo: 'Entrada', cantidad: datos.cantidad, motivo: 'Existencia inicial', usuarioId: req.usuario.id
        });
      }
      return buscarProducto(conexion, r.insertId);
    });

    res.status(201).json({ mensaje: 'Producto registrado correctamente', producto });
  } catch (error) {
    responderError(res, error, 'Error al registrar el producto');
  }
};

const actualizarProducto = async (req, res) => {
  try {
    const id = idValido(req.params.id);
    if (!id) throw new ErrorHttp(404, 'Producto no encontrado');
    const { errores, datos } = validarProducto(req.body, { creando: false });
    if (hayErrores(errores)) throw errorValidacion(errores);

    const producto = await conTransaccion(async (conexion) => {
      const bloqueados = await bloquearProductos(conexion, [id]);
      const actual = bloqueados.get(id);
      if (!actual) throw new ErrorHttp(404, 'Producto no encontrado');

      await comprobarCategoria(conexion, datos.categoria_id);
      const activo = datos.activo === undefined ? actual.activo : (datos.activo ? 1 : 0);

      await conexion.query(
        `UPDATE productos SET nombre = ?, descripcion = ?, categoria_id = ?, precio = ?, stock_minimo = ?, activo = ?
          WHERE id = ?`,
        [datos.nombre, datos.descripcion, datos.categoria_id, aDecimal(datos.precio_centavos), datos.stock_minimo, activo, id]
      ).catch((e) => { throw errorDuplicado(e, 'Ya existe un producto con ese nombre'); });

      return buscarProducto(conexion, id);
    });

    res.json({ mensaje: 'Producto actualizado correctamente', producto });
  } catch (error) {
    responderError(res, error, 'Error al actualizar el producto');
  }
};

/*
  Solo se elimina un producto que no aparece en ningún pedido (los
  pedidos conservan su detalle). Si ya se usó, se puede desactivar:
  deja de ofrecerse en Pedidos pero el historial se mantiene.
  Al eliminarlo se borra también su historial de movimientos.
*/
const eliminarProducto = async (req, res) => {
  try {
    const id = idValido(req.params.id);
    if (!id) throw new ErrorHttp(404, 'Producto no encontrado');

    await conTransaccion(async (conexion) => {
      const bloqueados = await bloquearProductos(conexion, [id]);
      if (!bloqueados.get(id)) throw new ErrorHttp(404, 'Producto no encontrado');

      const [[{ usos }]] = await conexion.query('SELECT COUNT(*) AS usos FROM pedido_detalle WHERE producto_id = ?', [id]);
      if (usos > 0) {
        throw new ErrorHttp(409, 'No se puede eliminar: el producto aparece en pedidos registrados. Puede desactivarlo para que deje de ofrecerse.', { codigo: 'producto_en_pedidos' });
      }
      await conexion.query('DELETE FROM productos WHERE id = ?', [id]);
    });

    res.json({ mensaje: 'Producto eliminado correctamente' });
  } catch (error) {
    if (error.code === 'ER_ROW_IS_REFERENCED_2' || error.code === 'ER_ROW_IS_REFERENCED') {
      return res.status(409).json({ mensaje: 'No se puede eliminar: el producto tiene pedidos asociados. Puede desactivarlo.' });
    }
    responderError(res, error, 'Error al eliminar el producto');
  }
};

/* =========================================================
   MOVIMIENTOS
========================================================= */

const registrarMovimiento = async (req, res) => {
  try {
    const id = idValido(req.params.id);
    if (!id) throw new ErrorHttp(404, 'Producto no encontrado');
    const { errores, datos } = validarMovimiento(req.body);
    if (hayErrores(errores)) throw errorValidacion(errores);

    const resultado = await conTransaccion(async (conexion) => {
      const bloqueados = await bloquearProductos(conexion, [id]);
      const producto = bloqueados.get(id);
      if (!producto) throw new ErrorHttp(404, 'Producto no encontrado');

      const cambio = await moverExistencias(conexion, producto, { ...datos, usuarioId: req.usuario.id });
      return { ...cambio, producto: await buscarProducto(conexion, id) };
    });

    res.status(201).json({
      mensaje: `${datos.tipo} registrada: ${resultado.anterior} → ${resultado.nueva}`,
      producto: resultado.producto
    });
  } catch (error) {
    responderError(res, error, 'Error al registrar el movimiento');
  }
};

/*
  Historial. Filtros: producto_id, tipo, limite (1-500, por defecto 100).
*/
const obtenerMovimientos = async (req, res) => {
  try {
    const condiciones = [];
    const valores = [];
    const productoId = req.params.id ?? req.query.producto_id;

    if (productoId !== undefined && productoId !== '') {
      const id = idValido(productoId);
      if (!id) throw new ErrorHttp(400, 'Producto no válido');
      condiciones.push('m.producto_id = ?');
      valores.push(id);
    }
    if (req.query.tipo) {
      if (!TIPOS_MOVIMIENTO.includes(req.query.tipo)) throw new ErrorHttp(400, 'Tipo no válido');
      condiciones.push('m.tipo = ?');
      valores.push(req.query.tipo);
    }
    const limite = Math.min(Math.max(Number.parseInt(req.query.limite, 10) || 100, 1), 500);

    const where = condiciones.length ? `WHERE ${condiciones.join(' AND ')}` : '';
    const [filas] = await pool.query(
      `SELECT m.id, m.producto_id, p.nombre AS producto, m.tipo, m.cantidad, m.cantidad_anterior,
              m.cantidad_nueva, m.motivo, m.pedido_id, m.usuario_id, u.nombre AS usuario, m.creado_en
         FROM movimientos_inventario m JOIN productos p ON p.id = m.producto_id
         LEFT JOIN usuarios u ON u.id = m.usuario_id
         ${where}
        ORDER BY m.creado_en DESC, m.id DESC
        LIMIT ?`,
      [...valores, limite]
    );
    res.json(filas);
  } catch (error) {
    responderError(res, error, 'Error al obtener los movimientos');
  }
};

// Productos activos con existencias en o por debajo del mínimo
const obtenerAlertas = async (req, res) => {
  try {
    const [filas] = await pool.query(
      `${SELECT_PRODUCTO} WHERE p.activo = 1 AND p.cantidad <= p.stock_minimo ORDER BY p.cantidad = 0 DESC, p.nombre`
    );
    res.json(filas.map(decorarProducto));
  } catch (error) {
    responderError(res, error, 'Error al obtener las alertas de inventario');
  }
};

module.exports = {
  obtenerCategorias, crearCategoria, actualizarCategoria, eliminarCategoria,
  obtenerProductos, obtenerProductoPorId, crearProducto, actualizarProducto, eliminarProducto,
  registrarMovimiento, obtenerMovimientos, obtenerAlertas
};

/*
  Módulo de Pedidos. Usa los productos y existencias de Inventario.

  Reglas (ver config/pedidos.js y docs/modulo-inventario-pedidos.md):
  - Crear / editar (solo "Pendiente"): se comprueba que cada producto
    exista, esté activo y tenga existencias suficientes en ese momento.
    Todavía no se descuenta nada.
  - Pendiente -> En preparación: se descuentan las existencias de
    todas las líneas en una transacción (todo o nada).
  - Cancelar un pedido con existencias descontadas las devuelve.
  - Bloqueos: primero el pedido (FOR UPDATE) y después sus productos
    en orden de id (FOR UPDATE). Así, dos confirmaciones simultáneas
    del mismo pedido no descuentan dos veces, y dos pedidos que piden
    el mismo producto no pueden dejar existencias negativas.
  - Trazabilidad (migración 004): el pedido guarda quién lo registró
    (usuario_id); cada cambio de estado, incluido el registro inicial,
    se anota en pedido_estados dentro de la misma transacción; al
    pasar a Entregado se fija entregado_en (fecha de la venta).
*/
const pool = require('../config/database');
const { conTransaccion } = require('../utils/transaccion');
const { ErrorHttp, responderError } = require('../utils/errores');
const { bloquearProductos, moverExistencias } = require('../utils/existencias');
const { registrarEstadoPedido, obtenerHistorialPedido } = require('../utils/historialPedidos');
const { esFechaValida, sumarDias } = require('../utils/tiempo');
const { idValido, aDecimal, aCentavos } = require('../validators/comunes');
const { validarPedido } = require('../validators/pedidosValidator');
const { formatoNumero } = require('../config/facturacion');
const {
  ESTADOS, ESTADOS_ACTIVOS, TRANSICIONES, ESTADO_DESCUENTA, ESTADO_CANCELADO, ESTADO_ENTREGADO, ESTADOS_EDITABLES,
  MAX_LINEAS, MAX_CANTIDAD_LINEA
} = require('../config/pedidos');

const SELECT_PEDIDO = `
  SELECT pe.id, pe.mesa_id, m.numero AS mesa_numero, pe.cliente, pe.estado, pe.notas, pe.total,
         pe.existencias_descontadas, pe.creado_en, pe.actualizado_en, pe.entregado_en,
         pe.usuario_id, u.nombre AS usuario,
         (SELECT COALESCE(SUM(d.cantidad), 0) FROM pedido_detalle d WHERE d.pedido_id = pe.id) AS articulos
    FROM pedidos pe
    LEFT JOIN mesas m ON m.id = pe.mesa_id
    LEFT JOIN usuarios u ON u.id = pe.usuario_id`;

function decorarPedido(p) {
  return {
    ...p,
    total: Number(p.total),
    articulos: Number(p.articulos || 0),
    existencias_descontadas: Boolean(p.existencias_descontadas),
    activo: ESTADOS_ACTIVOS.includes(p.estado),
    editable: ESTADOS_EDITABLES.includes(p.estado),
    transiciones_permitidas: TRANSICIONES[p.estado] || []
  };
}

async function buscarPedido(conexion, id) {
  const [filas] = await conexion.query(`${SELECT_PEDIDO} WHERE pe.id = ?`, [id]);
  if (!filas[0]) return null;

  const [detalle] = await conexion.query(
    `SELECT d.id, d.producto_id, p.nombre AS producto, d.cantidad, d.precio_unitario, d.subtotal,
            p.cantidad AS existencias, p.activo
       FROM pedido_detalle d JOIN productos p ON p.id = d.producto_id
      WHERE d.pedido_id = ? ORDER BY d.id`,
    [id]
  );
  return {
    ...decorarPedido(filas[0]),
    detalle: detalle.map((d) => ({
      ...d,
      precio_unitario: Number(d.precio_unitario),
      subtotal: Number(d.subtotal),
      activo: Boolean(d.activo)
    })),
    historial: await obtenerHistorialPedido(conexion, id),
    factura: await facturaVigente(conexion, id)
  };
}

// Factura vigente (Emitida) del pedido, o null. Ver controllers/facturasController.js
async function facturaVigente(conexion, pedidoId) {
  const [[f]] = await conexion.query(
    `SELECT f.id, f.numero FROM factura_pedidos fp JOIN facturas f ON f.id = fp.factura_id
      WHERE fp.pedido_id = ? AND fp.vigente = 1`,
    [pedidoId]
  );
  return f ? { id: f.id, numero: f.numero, numero_formateado: formatoNumero(f.numero) } : null;
}

async function bloquearPedido(conexion, id) {
  const [filas] = await conexion.query('SELECT * FROM pedidos WHERE id = ? FOR UPDATE', [id]);
  if (!filas[0]) throw new ErrorHttp(404, 'Pedido no encontrado');
  return filas[0];
}

async function comprobarMesa(conexion, mesaId) {
  if (mesaId === null) return;
  const [filas] = await conexion.query('SELECT id FROM mesas WHERE id = ?', [mesaId]);
  if (filas.length === 0) {
    throw new ErrorHttp(400, 'La mesa seleccionada no existe', { errores: { mesa_id: 'La mesa seleccionada no existe' } });
  }
}

/*
  Comprueba las líneas contra Inventario y calcula precios.
  Los productos se bloquean (FOR UPDATE) para leer existencias y
  precios consistentes. Devuelve { lineas, totalCentavos }.
*/
async function prepararLineas(conexion, lineas) {
  const productos = await bloquearProductos(conexion, lineas.map((l) => l.producto_id));
  const faltantes = [];
  let totalCentavos = 0;

  const resultado = lineas.map((linea) => {
    const producto = productos.get(linea.producto_id);
    if (!producto) throw new ErrorHttp(400, `El producto ${linea.producto_id} no existe`, { errores: { productos: 'Un producto del pedido no existe' } });
    if (!producto.activo) throw new ErrorHttp(400, `El producto "${producto.nombre}" no está disponible (desactivado)`, { errores: { productos: `"${producto.nombre}" está desactivado` } });
    if (producto.cantidad < linea.cantidad) {
      faltantes.push({ producto_id: producto.id, producto: producto.nombre, disponible: producto.cantidad, solicitado: linea.cantidad });
    }
    const precio = aCentavos(producto.precio);
    const subtotal = precio * linea.cantidad;
    totalCentavos += subtotal;
    return { ...linea, precio, subtotal };
  });

  if (faltantes.length > 0) throw errorFaltantes(faltantes);
  return { lineas: resultado, totalCentavos };
}

function errorFaltantes(faltantes) {
  const texto = faltantes.map((f) => `${f.producto} (hay ${f.disponible}, se piden ${f.solicitado})`).join('; ');
  return new ErrorHttp(409, `Existencias insuficientes: ${texto}`, { codigo: 'existencias_insuficientes', faltantes });
}

async function guardarLineas(conexion, pedidoId, lineas, totalCentavos) {
  await conexion.query('DELETE FROM pedido_detalle WHERE pedido_id = ?', [pedidoId]);
  await conexion.query(
    'INSERT INTO pedido_detalle (pedido_id, producto_id, cantidad, precio_unitario, subtotal) VALUES ?',
    [lineas.map((l) => [pedidoId, l.producto_id, l.cantidad, aDecimal(l.precio), aDecimal(l.subtotal)])]
  );
  await conexion.query('UPDATE pedidos SET total = ? WHERE id = ?', [aDecimal(totalCentavos), pedidoId]);
}

const hayErrores = (errores) => Object.keys(errores).length > 0;

/* =========================================================
   HANDLERS
========================================================= */

const obtenerConfiguracion = (req, res) => {
  res.json({
    estados: ESTADOS,
    estados_activos: ESTADOS_ACTIVOS,
    transiciones: TRANSICIONES,
    estado_descuenta: ESTADO_DESCUENTA,
    estados_editables: ESTADOS_EDITABLES,
    max_lineas: MAX_LINEAS,
    max_cantidad_linea: MAX_CANTIDAD_LINEA
  });
};

/*
  Filtros: estado ('activos' = Pendiente/En preparación/Listo),
  fecha (YYYY-MM-DD, día de creación), mesa_id, q (cliente o número).
*/
const obtenerPedidos = async (req, res) => {
  try {
    const condiciones = [];
    const valores = [];
    const { estado, fecha, mesa_id: mesa, q } = req.query;

    if (estado === 'activos') {
      condiciones.push('pe.estado IN (?)');
      valores.push(ESTADOS_ACTIVOS);
    } else if (estado) {
      if (!ESTADOS.includes(estado)) throw new ErrorHttp(400, 'Estado no válido');
      condiciones.push('pe.estado = ?');
      valores.push(estado);
    }
    if (fecha) {
      if (!esFechaValida(fecha)) throw new ErrorHttp(400, 'Fecha no válida');
      condiciones.push('pe.creado_en >= ? AND pe.creado_en < ?');
      valores.push(`${fecha} 00:00:00`, `${sumarDias(fecha, 1)} 00:00:00`);
    }
    if (mesa) {
      const idMesa = idValido(mesa);
      if (!idMesa) throw new ErrorHttp(400, 'Mesa no válida');
      condiciones.push('pe.mesa_id = ?');
      valores.push(idMesa);
    }
    if (typeof q === 'string' && q.trim()) {
      if (q.length > 100) throw new ErrorHttp(400, 'La búsqueda es demasiado larga');
      const numero = q.trim().replace(/^#/, '');
      condiciones.push('(pe.cliente LIKE ? OR pe.id = ?)');
      valores.push(`%${q.trim().replace(/[\\%_]/g, '\\$&')}%`, /^\d+$/.test(numero) ? Number(numero) : 0);
    }

    const where = condiciones.length ? `WHERE ${condiciones.join(' AND ')}` : '';
    const [filas] = await pool.query(`${SELECT_PEDIDO} ${where} ORDER BY pe.creado_en DESC, pe.id DESC LIMIT 500`, valores);
    res.json(filas.map(decorarPedido));
  } catch (error) {
    responderError(res, error, 'Error al obtener los pedidos');
  }
};

/*
  Vista de cocina: pedidos en curso (Pendiente, En preparación, Listo)
  del más antiguo al más reciente, con sus productos y la hora a la
  que entraron en el estado actual. Dos consultas en total (sin una
  consulta por pedido) para que el refresco periódico sea barato.
*/
const obtenerPedidosCocina = async (req, res) => {
  try {
    const [filas] = await pool.query(
      `SELECT pe.id, pe.mesa_id, m.numero AS mesa_numero, pe.cliente, pe.estado, pe.notas,
              pe.creado_en, pe.usuario_id, u.nombre AS usuario,
              (SELECT MAX(h.creado_en) FROM pedido_estados h
                WHERE h.pedido_id = pe.id AND h.estado_nuevo = pe.estado) AS estado_desde
         FROM pedidos pe
         LEFT JOIN mesas m ON m.id = pe.mesa_id
         LEFT JOIN usuarios u ON u.id = pe.usuario_id
        WHERE pe.estado IN (?)
        ORDER BY pe.creado_en, pe.id
        LIMIT 200`,
      [ESTADOS_ACTIVOS]
    );

    const lineas = new Map(filas.map((p) => [p.id, []]));
    if (filas.length > 0) {
      const [detalle] = await pool.query(
        `SELECT d.pedido_id, d.producto_id, p.nombre AS producto, d.cantidad
           FROM pedido_detalle d JOIN productos p ON p.id = d.producto_id
          WHERE d.pedido_id IN (?) ORDER BY d.pedido_id, d.id`,
        [[...lineas.keys()]]
      );
      for (const d of detalle) lineas.get(d.pedido_id).push({ producto_id: d.producto_id, producto: d.producto, cantidad: d.cantidad });
    }

    res.json({
      generado_en: new Date().toISOString(),
      pedidos: filas.map((p) => {
        const detalle = lineas.get(p.id);
        return {
          ...p,
          estado_desde: p.estado_desde || p.creado_en,
          articulos: detalle.reduce((s, d) => s + d.cantidad, 0),
          detalle,
          transiciones_permitidas: TRANSICIONES[p.estado] || []
        };
      })
    });
  } catch (error) {
    responderError(res, error, 'Error al obtener los pedidos de cocina');
  }
};

const obtenerPedidoPorId = async (req, res) => {
  try {
    const id = idValido(req.params.id);
    const pedido = id && await buscarPedido(pool, id);
    if (!pedido) throw new ErrorHttp(404, 'Pedido no encontrado');
    res.json(pedido);
  } catch (error) {
    responderError(res, error, 'Error al obtener el pedido');
  }
};

const crearPedido = async (req, res) => {
  try {
    const { errores, datos } = validarPedido(req.body);
    if (hayErrores(errores)) throw new ErrorHttp(400, Object.values(errores)[0], { errores });

    const pedido = await conTransaccion(async (conexion) => {
      await comprobarMesa(conexion, datos.mesa_id);
      const { lineas, totalCentavos } = await prepararLineas(conexion, datos.lineas);

      const [r] = await conexion.query(
        'INSERT INTO pedidos (mesa_id, usuario_id, cliente, notas, estado) VALUES (?, ?, ?, ?, ?)',
        [datos.mesa_id, req.usuario.id, datos.cliente, datos.notas, 'Pendiente']
      );
      await guardarLineas(conexion, r.insertId, lineas, totalCentavos);
      await registrarEstadoPedido(conexion, { pedidoId: r.insertId, nuevo: 'Pendiente', usuarioId: req.usuario.id });
      return buscarPedido(conexion, r.insertId);
    });

    res.status(201).json({ mensaje: `Pedido #${pedido.id} registrado correctamente`, pedido });
  } catch (error) {
    responderError(res, error, 'Error al registrar el pedido');
  }
};

const actualizarPedido = async (req, res) => {
  try {
    const id = idValido(req.params.id);
    if (!id) throw new ErrorHttp(404, 'Pedido no encontrado');
    const { errores, datos } = validarPedido(req.body);
    if (hayErrores(errores)) throw new ErrorHttp(400, Object.values(errores)[0], { errores });

    const pedido = await conTransaccion(async (conexion) => {
      const actual = await bloquearPedido(conexion, id);
      if (!ESTADOS_EDITABLES.includes(actual.estado) || actual.existencias_descontadas) {
        throw new ErrorHttp(409, `Un pedido en estado "${actual.estado}" no se puede modificar`, { codigo: 'pedido_no_editable' });
      }

      await comprobarMesa(conexion, datos.mesa_id);
      const { lineas, totalCentavos } = await prepararLineas(conexion, datos.lineas);

      await conexion.query('UPDATE pedidos SET mesa_id = ?, cliente = ?, notas = ? WHERE id = ?',
        [datos.mesa_id, datos.cliente, datos.notas, id]);
      await guardarLineas(conexion, id, lineas, totalCentavos);
      return buscarPedido(conexion, id);
    });

    res.json({ mensaje: `Pedido #${id} actualizado correctamente`, pedido });
  } catch (error) {
    responderError(res, error, 'Error al actualizar el pedido');
  }
};

const cambiarEstadoPedido = async (req, res) => {
  try {
    const id = idValido(req.params.id);
    if (!id) throw new ErrorHttp(404, 'Pedido no encontrado');
    const nuevo = req.body?.estado;
    if (!ESTADOS.includes(nuevo)) throw new ErrorHttp(400, `Estado no válido. Valores permitidos: ${ESTADOS.join(', ')}`);

    const resultado = await conTransaccion(async (conexion) => {
      const actual = await bloquearPedido(conexion, id);
      const permitidas = TRANSICIONES[actual.estado] || [];

      if (actual.estado === nuevo) {
        throw new ErrorHttp(409, `El pedido ya está en estado "${nuevo}"`, { codigo: 'transicion_no_permitida' });
      }
      if (!permitidas.includes(nuevo)) {
        throw new ErrorHttp(409, `No se puede pasar de "${actual.estado}" a "${nuevo}"`, {
          codigo: 'transicion_no_permitida', transiciones_permitidas: permitidas
        });
      }

      const [detalle] = await conexion.query(
        'SELECT producto_id, cantidad FROM pedido_detalle WHERE pedido_id = ? ORDER BY producto_id', [id]
      );
      let movimientos = 0;

      // Confirmar: descontar existencias (todo o nada)
      if (nuevo === ESTADO_DESCUENTA && !actual.existencias_descontadas) {
        const productos = await bloquearProductos(conexion, detalle.map((d) => d.producto_id));
        const faltantes = detalle
          .map((d) => ({ d, p: productos.get(d.producto_id) }))
          .filter(({ d, p }) => !p || p.cantidad < d.cantidad)
          .map(({ d, p }) => ({ producto_id: d.producto_id, producto: p?.nombre ?? `#${d.producto_id}`, disponible: p?.cantidad ?? 0, solicitado: d.cantidad }));
        if (faltantes.length > 0) throw errorFaltantes(faltantes);

        for (const d of detalle) {
          await moverExistencias(conexion, productos.get(d.producto_id), {
            tipo: 'Salida', cantidad: d.cantidad, motivo: `Pedido #${id}`, pedidoId: id, usuarioId: req.usuario.id
          });
          movimientos += 1;
        }
        await conexion.query('UPDATE pedidos SET existencias_descontadas = 1 WHERE id = ?', [id]);
      }

      // Cancelar: devolver lo descontado
      if (nuevo === ESTADO_CANCELADO && actual.existencias_descontadas) {
        const productos = await bloquearProductos(conexion, detalle.map((d) => d.producto_id));
        for (const d of detalle) {
          await moverExistencias(conexion, productos.get(d.producto_id), {
            tipo: 'Entrada', cantidad: d.cantidad, motivo: `Devolución por cancelación del pedido #${id}`, pedidoId: id, usuarioId: req.usuario.id
          });
          movimientos += 1;
        }
        await conexion.query('UPDATE pedidos SET existencias_descontadas = 0 WHERE id = ?', [id]);
      }

      // Entregado: la fecha de entrega se fija aquí y ya no cambia (estado final)
      if (nuevo === ESTADO_ENTREGADO) {
        await conexion.query('UPDATE pedidos SET estado = ?, entregado_en = CURRENT_TIMESTAMP WHERE id = ?', [nuevo, id]);
      } else {
        await conexion.query('UPDATE pedidos SET estado = ? WHERE id = ?', [nuevo, id]);
      }
      await registrarEstadoPedido(conexion, { pedidoId: id, anterior: actual.estado, nuevo, usuarioId: req.usuario.id });
      return { pedido: await buscarPedido(conexion, id), movimientos };
    });

    let mensaje = `Pedido #${id}: ${nuevo}`;
    if (nuevo === ESTADO_DESCUENTA) mensaje += '. Existencias descontadas del inventario.';
    if (nuevo === ESTADO_CANCELADO && resultado.movimientos > 0) mensaje += '. Existencias devueltas al inventario.';
    res.json({ mensaje, pedido: resultado.pedido });
  } catch (error) {
    responderError(res, error, 'Error al cambiar el estado del pedido');
  }
};

module.exports = {
  obtenerConfiguracion, obtenerPedidos, obtenerPedidosCocina, obtenerPedidoPorId, crearPedido, actualizarPedido, cambiarEstadoPedido
};

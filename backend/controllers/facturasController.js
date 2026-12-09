/*
  Facturación interna (segunda etapa, Fase 3). Reglas en
  config/facturacion.js y docs/modulo-facturacion.md.

  Emisión (todo en UNA transacción, conTransaccion):
    1. Bloquear los pedidos (SELECT ... FOR UPDATE, en orden de id).
       Dos emisiones con un pedido en común quedan en fila: la segunda
       ve la factura de la primera y recibe 409.
    2. Comprobar: existen, están Entregados, no tienen factura vigente
       y, si son varios, son de la misma mesa.
    3. Copiar las líneas (descripción, cantidad, precio) y la
       configuración del restaurante; calcular los importes.
    4. Bloquear la fila 'factura' de `secuencias` y tomar el número.
       Si algo falla después, el ROLLBACK devuelve también el
       contador: la numeración no tiene huecos.
    5. Insertar factura, líneas y pedidos; avanzar la secuencia.
  Si cualquier paso falla no queda nada: ni factura parcial, ni
  pedidos marcados, ni número consumido.

  Orden de bloqueos: pedidos -> secuencia (emitir) y factura ->
  pedidos (anular). Ninguna operación bloquea en orden inverso, así
  que no hay interbloqueos entre ellas.
*/
const pool = require('../config/database');
const { conTransaccion } = require('../utils/transaccion');
const { ErrorHttp, responderError } = require('../utils/errores');
const { calcularImportes } = require('../utils/importesFactura');
const { esFechaValida, sumarDias } = require('../utils/tiempo');
const { idValido, aDecimal, aCentavos } = require('../validators/comunes');
const { validarFactura, validarVistaPrevia, validarAnulacion } = require('../validators/facturasValidator');
const { leerConfiguracion } = require('./configuracionController');
const {
  ESTADOS_FACTURA, ESTADO_EMITIDA, ESTADO_ANULADA, METODOS_PAGO, ESTADO_FACTURABLE,
  MAX_PEDIDOS_FACTURA, formatoNumero, LEYENDA
} = require('../config/facturacion');

const SECUENCIA = 'factura';

const hayErrores = (errores) => Object.keys(errores).length > 0;
const errorValidacion = (errores) => new ErrorHttp(400, Object.values(errores)[0], { errores });

/* =========================================================
   PREPARACIÓN (común a la vista previa y a la emisión)
========================================================= */

/*
  Lee y comprueba los pedidos, y calcula líneas e importes.
  bloquear = true dentro de la transacción de emisión.
*/
async function prepararFactura(conexion, pedidoIds, { bloquear }) {
  const [pedidos] = await conexion.query(
    `SELECT pe.id, pe.mesa_id, m.numero AS mesa_numero, pe.cliente, pe.estado, pe.total, pe.creado_en, pe.entregado_en
       FROM pedidos pe LEFT JOIN mesas m ON m.id = pe.mesa_id
      WHERE pe.id IN (?) ORDER BY pe.id ${bloquear ? 'FOR UPDATE' : ''}`,
    [pedidoIds]
  );

  const encontrados = new Set(pedidos.map((p) => p.id));
  const inexistentes = pedidoIds.filter((id) => !encontrados.has(id));
  if (inexistentes.length > 0) {
    throw new ErrorHttp(404, `No existe el pedido #${inexistentes.join(', #')}`, { codigo: 'pedido_inexistente', pedidos: inexistentes });
  }

  const noEntregados = pedidos.filter((p) => p.estado !== ESTADO_FACTURABLE);
  if (noEntregados.length > 0) {
    const texto = noEntregados.map((p) => `#${p.id} (${p.estado})`).join(', ');
    throw new ErrorHttp(409, `Solo se facturan pedidos entregados: ${texto}`, {
      codigo: 'pedido_no_facturable', pedidos: noEntregados.map((p) => p.id)
    });
  }

  const [facturados] = await conexion.query(
    `SELECT fp.pedido_id, f.id AS factura_id, f.numero
       FROM factura_pedidos fp JOIN facturas f ON f.id = fp.factura_id
      WHERE fp.pedido_id IN (?) AND fp.vigente = 1 ORDER BY fp.pedido_id`,
    [pedidoIds]
  );
  if (facturados.length > 0) {
    const texto = facturados.map((f) => `#${f.pedido_id} (${formatoNumero(f.numero)})`).join(', ');
    throw new ErrorHttp(409, `Ya facturado: ${texto}`, {
      codigo: 'pedido_ya_facturado',
      facturados: facturados.map((f) => ({ pedido_id: f.pedido_id, factura_id: f.factura_id, numero: formatoNumero(f.numero) }))
    });
  }

  // Varios pedidos = una cuenta de mesa: todos de la misma mesa
  const mesas = new Set(pedidos.map((p) => p.mesa_id));
  if (pedidos.length > 1 && (mesas.size > 1 || mesas.has(null))) {
    throw new ErrorHttp(400, 'Solo se pueden agrupar en una factura pedidos de la misma mesa. Los pedidos sin mesa se facturan por separado.', {
      codigo: 'mesas_distintas', errores: { pedido_ids: 'Los pedidos deben ser de la misma mesa' }
    });
  }

  // Líneas: el mismo producto al mismo precio se agrupa en una línea
  const [detalle] = await conexion.query(
    `SELECT d.pedido_id, d.producto_id, p.nombre, d.cantidad, d.precio_unitario
       FROM pedido_detalle d JOIN productos p ON p.id = d.producto_id
      WHERE d.pedido_id IN (?) ORDER BY d.pedido_id, d.id`,
    [pedidoIds]
  );
  const lineas = new Map();
  for (const d of detalle) {
    const precio = aCentavos(d.precio_unitario);
    const clave = `${d.producto_id}:${precio}`;
    const linea = lineas.get(clave) || { producto_id: d.producto_id, descripcion: d.nombre, cantidad: 0, precio };
    linea.cantidad += d.cantidad;
    lineas.set(clave, linea);
  }
  if (lineas.size === 0) throw new ErrorHttp(409, 'Los pedidos seleccionados no tienen productos', { codigo: 'pedido_sin_lineas' });

  const listaLineas = [...lineas.values()].map((l) => ({ ...l, subtotal: l.precio * l.cantidad }));
  const suma = listaLineas.reduce((s, l) => s + l.subtotal, 0);
  const configuracion = await leerConfiguracion(conexion);
  const importes = calcularImportes(suma, configuracion);

  const clientes = [...new Set(pedidos.map((p) => p.cliente).filter(Boolean))];
  return {
    pedidos,
    lineas: listaLineas,
    configuracion,
    importes,
    mesa_id: pedidos[0].mesa_id,
    mesa_numero: pedidos[0].mesa_numero,
    cliente_sugerido: clientes.length === 1 ? clientes[0] : null
  };
}

// Respuesta de la vista previa (sin escribir nada)
function resumenPreparado(p) {
  const c = p.configuracion;
  return {
    pedidos: p.pedidos.map((x) => ({ id: x.id, mesa_numero: x.mesa_numero, cliente: x.cliente, total: Number(x.total), entregado_en: x.entregado_en })),
    mesa_id: p.mesa_id,
    mesa_numero: p.mesa_numero,
    cliente_sugerido: p.cliente_sugerido,
    lineas: p.lineas.map((l) => ({
      producto_id: l.producto_id, descripcion: l.descripcion, cantidad: l.cantidad,
      precio_unitario: Number(aDecimal(l.precio)), subtotal: Number(aDecimal(l.subtotal))
    })),
    moneda: c.moneda,
    itbis_porcentaje: c.itbis_porcentaje,
    servicio_porcentaje: c.servicio_porcentaje,
    precios_incluyen_impuestos: c.precios_incluyen_impuestos,
    subtotal: Number(aDecimal(p.importes.subtotal)),
    itbis: Number(aDecimal(p.importes.itbis)),
    servicio: Number(aDecimal(p.importes.servicio)),
    total: Number(aDecimal(p.importes.total))
  };
}

/* =========================================================
   LECTURA
========================================================= */

const SELECT_FACTURA = `
  SELECT f.*, u.nombre AS usuario, a.nombre AS anulada_por_nombre,
         (SELECT COUNT(*) FROM factura_pedidos fp WHERE fp.factura_id = f.id) AS num_pedidos
    FROM facturas f
    JOIN usuarios u ON u.id = f.usuario_id
    LEFT JOIN usuarios a ON a.id = f.anulada_por`;

function decorarFactura(f) {
  return {
    id: f.id,
    numero: f.numero,
    numero_formateado: formatoNumero(f.numero),
    estado: f.estado,
    mesa_id: f.mesa_id,
    mesa_numero: f.mesa_numero,
    cliente_nombre: f.cliente_nombre,
    cliente_rnc: f.cliente_rnc,
    metodo_pago: f.metodo_pago,
    emisor: {
      nombre: f.emisor_nombre, rnc: f.emisor_rnc, direccion: f.emisor_direccion,
      telefono: f.emisor_telefono, pie_documentos: f.pie_documentos
    },
    moneda: f.moneda,
    itbis_porcentaje: Number(f.itbis_porcentaje),
    servicio_porcentaje: Number(f.servicio_porcentaje),
    precios_incluyen_impuestos: Boolean(f.precios_incluyen_impuestos),
    subtotal: Number(f.subtotal),
    itbis: Number(f.itbis),
    servicio: Number(f.servicio),
    total: Number(f.total),
    num_pedidos: Number(f.num_pedidos),
    usuario_id: f.usuario_id,
    usuario: f.usuario,
    emitida_en: f.emitida_en,
    anulada_en: f.anulada_en,
    anulada_por: f.anulada_por ? { id: f.anulada_por, nombre: f.anulada_por_nombre } : null,
    motivo_anulacion: f.motivo_anulacion,
    leyenda: LEYENDA
  };
}

async function buscarFactura(conexion, id) {
  const [filas] = await conexion.query(`${SELECT_FACTURA} WHERE f.id = ?`, [id]);
  if (!filas[0]) return null;
  const [detalle] = await conexion.query(
    'SELECT id, producto_id, descripcion, cantidad, precio_unitario, subtotal FROM factura_detalle WHERE factura_id = ? ORDER BY id',
    [id]
  );
  const [pedidos] = await conexion.query(
    `SELECT pe.id, pe.creado_en, pe.entregado_en, pe.cliente, fp.vigente
       FROM factura_pedidos fp JOIN pedidos pe ON pe.id = fp.pedido_id
      WHERE fp.factura_id = ? ORDER BY pe.id`,
    [id]
  );
  return {
    ...decorarFactura(filas[0]),
    detalle: detalle.map((d) => ({ ...d, precio_unitario: Number(d.precio_unitario), subtotal: Number(d.subtotal) })),
    pedidos: pedidos.map((p) => ({ id: p.id, creado_en: p.creado_en, entregado_en: p.entregado_en, cliente: p.cliente }))
  };
}

/* =========================================================
   HANDLERS
========================================================= */

const obtenerConfiguracionFacturas = (req, res) => {
  res.json({ estados: ESTADOS_FACTURA, metodos_pago: METODOS_PAGO, max_pedidos: MAX_PEDIDOS_FACTURA, leyenda: LEYENDA });
};

/*
  Pedidos pendientes de facturar: Entregados y sin factura vigente,
  ordenados por mesa (sin mesa al final) y fecha de entrega.
*/
const obtenerFacturables = async (req, res) => {
  try {
    const [filas] = await pool.query(
      `SELECT pe.id, pe.mesa_id, m.numero AS mesa_numero, pe.cliente, pe.total, pe.creado_en, pe.entregado_en,
              (SELECT COALESCE(SUM(d.cantidad), 0) FROM pedido_detalle d WHERE d.pedido_id = pe.id) AS articulos
         FROM pedidos pe
         LEFT JOIN mesas m ON m.id = pe.mesa_id
         LEFT JOIN factura_pedidos fp ON fp.pedido_id = pe.id AND fp.vigente = 1
        WHERE pe.estado = ? AND fp.pedido_id IS NULL
        ORDER BY pe.mesa_id IS NULL, m.numero, pe.entregado_en, pe.id
        LIMIT 500`,
      [ESTADO_FACTURABLE]
    );
    res.json(filas.map((p) => ({ ...p, total: Number(p.total), articulos: Number(p.articulos) })));
  } catch (error) {
    responderError(res, error, 'Error al obtener los pedidos pendientes de facturar');
  }
};

/*
  Filtros: desde / hasta (YYYY-MM-DD, fecha de emisión), estado,
  q (número de factura, "F-000012" o "12", o nombre del cliente).
*/
const obtenerFacturas = async (req, res) => {
  try {
    const condiciones = [];
    const valores = [];
    const { desde, hasta, estado, q } = req.query;

    if (desde) {
      if (!esFechaValida(desde)) throw new ErrorHttp(400, 'Fecha "desde" no válida');
      condiciones.push('f.emitida_en >= ?');
      valores.push(`${desde} 00:00:00`);
    }
    if (hasta) {
      if (!esFechaValida(hasta)) throw new ErrorHttp(400, 'Fecha "hasta" no válida');
      if (desde && hasta < desde) throw new ErrorHttp(400, 'La fecha "hasta" no puede ser anterior a "desde"');
      condiciones.push('f.emitida_en < ?');
      valores.push(`${sumarDias(hasta, 1)} 00:00:00`);
    }
    if (estado) {
      if (!ESTADOS_FACTURA.includes(estado)) throw new ErrorHttp(400, 'Estado no válido');
      condiciones.push('f.estado = ?');
      valores.push(estado);
    }
    if (typeof q === 'string' && q.trim()) {
      if (q.length > 100) throw new ErrorHttp(400, 'La búsqueda es demasiado larga');
      const numero = q.trim().replace(/^f-?/i, '');
      condiciones.push('(f.cliente_nombre LIKE ? OR f.numero = ?)');
      valores.push(`%${q.trim().replace(/[\\%_]/g, '\\$&')}%`, /^\d{1,9}$/.test(numero) ? Number(numero) : 0);
    }

    const where = condiciones.length ? `WHERE ${condiciones.join(' AND ')}` : '';
    const [filas] = await pool.query(`${SELECT_FACTURA} ${where} ORDER BY f.numero DESC LIMIT 500`, valores);
    res.json(filas.map(decorarFactura));
  } catch (error) {
    responderError(res, error, 'Error al obtener las facturas');
  }
};

const obtenerFacturaPorId = async (req, res) => {
  try {
    const id = idValido(req.params.id);
    const factura = id && await buscarFactura(pool, id);
    if (!factura) throw new ErrorHttp(404, 'Factura no encontrada');
    res.json(factura);
  } catch (error) {
    responderError(res, error, 'Error al obtener la factura');
  }
};

// Cálculo sin guardar nada: lo que se emitiría con la configuración actual
const vistaPrevia = async (req, res) => {
  try {
    const { errores, datos } = validarVistaPrevia(req.body);
    if (hayErrores(errores)) throw errorValidacion(errores);
    res.json(resumenPreparado(await prepararFactura(pool, datos.pedido_ids, { bloquear: false })));
  } catch (error) {
    responderError(res, error, 'Error al calcular la factura');
  }
};

const emitirFactura = async (req, res) => {
  try {
    const { errores, datos } = validarFactura(req.body);
    if (hayErrores(errores)) throw errorValidacion(errores);

    const factura = await conTransaccion(async (conexion) => {
      const p = await prepararFactura(conexion, datos.pedido_ids, { bloquear: true });
      const c = p.configuracion;

      const [[secuencia]] = await conexion.query('SELECT siguiente FROM secuencias WHERE nombre = ? FOR UPDATE', [SECUENCIA]);
      if (!secuencia) throw new Error(`Falta la fila '${SECUENCIA}' en la tabla secuencias (migración 005)`);
      const numero = secuencia.siguiente;

      const [r] = await conexion.query(
        `INSERT INTO facturas (numero, estado, mesa_id, mesa_numero, cliente_nombre, cliente_rnc, metodo_pago,
                               emisor_nombre, emisor_rnc, emisor_direccion, emisor_telefono, pie_documentos, moneda,
                               itbis_porcentaje, servicio_porcentaje, precios_incluyen_impuestos,
                               subtotal, itbis, servicio, total, usuario_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          numero, ESTADO_EMITIDA, p.mesa_id, p.mesa_numero, datos.cliente_nombre ?? p.cliente_sugerido, datos.cliente_rnc,
          datos.metodo_pago, c.nombre, c.rnc, c.direccion, c.telefono, c.pie_documentos, c.moneda,
          c.itbis_porcentaje.toFixed(2), c.servicio_porcentaje.toFixed(2), c.precios_incluyen_impuestos ? 1 : 0,
          aDecimal(p.importes.subtotal), aDecimal(p.importes.itbis), aDecimal(p.importes.servicio), aDecimal(p.importes.total),
          req.usuario.id
        ]
      );
      const facturaId = r.insertId;

      await conexion.query(
        'INSERT INTO factura_detalle (factura_id, producto_id, descripcion, cantidad, precio_unitario, subtotal) VALUES ?',
        [p.lineas.map((l) => [facturaId, l.producto_id, l.descripcion, l.cantidad, aDecimal(l.precio), aDecimal(l.subtotal)])]
      );
      try {
        await conexion.query('INSERT INTO factura_pedidos (factura_id, pedido_id) VALUES ?', [p.pedidos.map((x) => [facturaId, x.id])]);
      } catch (error) {
        // Última línea de defensa: la clave única (pedido_id, vigente)
        if (error.code === 'ER_DUP_ENTRY') throw new ErrorHttp(409, 'Uno de los pedidos ya está facturado', { codigo: 'pedido_ya_facturado' });
        throw error;
      }
      await conexion.query('UPDATE secuencias SET siguiente = siguiente + 1 WHERE nombre = ?', [SECUENCIA]);

      return buscarFactura(conexion, facturaId);
    });

    res.status(201).json({ mensaje: `Factura ${factura.numero_formateado} emitida correctamente`, factura });
  } catch (error) {
    responderError(res, error, 'Error al emitir la factura');
  }
};

// Solo Administrador (routes/facturasRoutes.js). No borra nada.
const anularFactura = async (req, res) => {
  try {
    const id = idValido(req.params.id);
    if (!id) throw new ErrorHttp(404, 'Factura no encontrada');
    const { errores, datos } = validarAnulacion(req.body);
    if (hayErrores(errores)) throw errorValidacion(errores);

    const factura = await conTransaccion(async (conexion) => {
      const [[actual]] = await conexion.query('SELECT id, numero, estado FROM facturas WHERE id = ? FOR UPDATE', [id]);
      if (!actual) throw new ErrorHttp(404, 'Factura no encontrada');
      if (actual.estado === ESTADO_ANULADA) {
        throw new ErrorHttp(409, `La factura ${formatoNumero(actual.numero)} ya está anulada`, { codigo: 'factura_anulada' });
      }

      // Bloquear sus pedidos para que una emisión simultánea espere y vea el resultado
      await conexion.query(
        'SELECT pe.id FROM pedidos pe JOIN factura_pedidos fp ON fp.pedido_id = pe.id WHERE fp.factura_id = ? ORDER BY pe.id FOR UPDATE',
        [id]
      );
      await conexion.query(
        'UPDATE facturas SET estado = ?, anulada_por = ?, anulada_en = CURRENT_TIMESTAMP, motivo_anulacion = ? WHERE id = ?',
        [ESTADO_ANULADA, req.usuario.id, datos.motivo, id]
      );
      await conexion.query('UPDATE factura_pedidos SET vigente = NULL WHERE factura_id = ?', [id]);
      return buscarFactura(conexion, id);
    });

    res.json({ mensaje: `Factura ${factura.numero_formateado} anulada. Sus pedidos vuelven a estar pendientes de facturar.`, factura });
  } catch (error) {
    responderError(res, error, 'Error al anular la factura');
  }
};

module.exports = {
  obtenerConfiguracionFacturas, obtenerFacturables, obtenerFacturas, obtenerFacturaPorId,
  vistaPrevia, emitirFactura, anularFactura, prepararFactura
};

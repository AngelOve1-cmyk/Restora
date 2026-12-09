/* =========================================================
   RESTORA - MÓDULO DE PEDIDOS (frontend)
   Productos y existencias vienen de Inventario (/api/inventario).
   Los totales se muestran aquí como referencia; el backend los
   recalcula y valida las existencias en una transacción.
========================================================= */

(() => {
  const { pedir, enviar, crear, boton, confirmar, estadoLista, claseEstado, moneda, fechaHora, crearAvisador, mostrarErroresCampos, vaciar } = Restora;
  const $ = (id) => document.getElementById(id);

  const el = {
    aviso: $('avisoPedidos'), lista: $('listaPedidos'), resumen: $('resumenPedidos'),
    btnNuevo: $('btnNuevoPedido'), seccionForm: $('formularioPedido'), tituloForm: $('tituloFormPedido'),
    form: $('formPedido'), errorForm: $('errorFormPedido'), btnGuardar: $('btnGuardarPedido'), btnCancelar: $('btnCancelarPedido'),
    mesa: $('mesaPedido'), cliente: $('clientePedido'), notas: $('notasPedido'),
    productoLinea: $('productoLinea'), cantidadLinea: $('cantidadLinea'), btnAgregar: $('btnAgregarLinea'),
    lineas: $('lineasPedido'), total: $('totalPedido'),
    seccionDetalle: $('detallePedido'), tituloDetalle: $('tituloDetallePedido'), contenidoDetalle: $('contenidoDetallePedido'),
    accionesDetalle: $('accionesDetallePedido'), btnCerrarDetalle: $('btnCerrarDetallePedido'),
    filtroEstado: $('filtroEstadoPedido'), filtroFecha: $('filtroFechaPedido'), filtroMesa: $('filtroMesaPedido'),
    filtroTexto: $('filtroTextoPedido'), btnLimpiar: $('btnLimpiarFiltrosPedido')
  };
  if (!el.lista) return;

  const avisar = crearAvisador(el.aviso);

  // Texto del botón para cada estado destino
  const ACCIONES = {
    'En preparación': 'Confirmar (preparar)',
    'Listo': 'Marcar listo',
    'Entregado': 'Marcar entregado',
    'Cancelado': 'Cancelar pedido'
  };

  // Recorrido normal de un pedido (para la barra de progreso)
  const FLUJO = ['Pendiente', 'En preparación', 'Listo', 'Entregado'];

  let config = null;
  let mesas = [];
  let productos = new Map();       // id -> producto activo de Inventario
  let lineas = [];                 // [{ producto_id, nombre, precio, cantidad }]
  let pedidoEditando = null;
  let detalleAbiertoId = null;
  let temporizadorBusqueda = null;

  /* ---------------- DATOS DE APOYO ---------------- */

  async function cargarConfiguracion() {
    const { ok, datos } = await pedir('/pedidos/configuracion');
    if (!ok) throw new Error(datos.mensaje || 'No se pudo cargar la configuración de pedidos');
    config = datos;
    for (const estado of config.estados) {
      el.filtroEstado.append(crear('option', { texto: estado, atributos: { value: estado } }));
    }
  }

  async function cargarMesas() {
    const { ok, datos } = await pedir('/mesas');
    if (!ok) throw new Error('No se pudieron cargar las mesas');
    mesas = datos.sort((a, b) => a.numero - b.numero);
    vaciar(el.mesa);
    vaciar(el.filtroMesa);
    el.mesa.append(crear('option', { texto: 'Sin mesa (para llevar / barra)', atributos: { value: '' } }));
    el.filtroMesa.append(crear('option', { texto: 'Todas', atributos: { value: '' } }));
    for (const m of mesas) {
      el.mesa.append(crear('option', { texto: `Mesa ${m.numero} (${m.capacidad} pers.) · ${m.estado}`, atributos: { value: m.id } }));
      el.filtroMesa.append(crear('option', { texto: `Mesa ${m.numero}`, atributos: { value: m.id } }));
    }
  }

  async function cargarProductos() {
    const { ok, datos } = await pedir('/inventario/productos?estado=activos');
    if (!ok) throw new Error('No se pudieron cargar los productos del inventario');
    productos = new Map(datos.map((p) => [p.id, p]));
    const seleccion = el.productoLinea.value;
    vaciar(el.productoLinea);
    if (datos.length === 0) {
      el.productoLinea.append(crear('option', { texto: 'No hay productos activos en Inventario', atributos: { value: '' } }));
    }
    for (const p of datos) {
      const texto = `${p.nombre} · ${moneda(p.precio)} · ${p.agotado ? 'AGOTADO' : `disp. ${p.cantidad}`}`;
      el.productoLinea.append(crear('option', { texto, atributos: { value: p.id, ...(p.agotado ? { disabled: '' } : {}) } }));
    }
    if (productos.has(Number(seleccion))) el.productoLinea.value = seleccion;
  }

  /* ---------------- LISTADO ---------------- */

  function filtros() {
    const p = new URLSearchParams();
    if (el.filtroEstado.value) p.set('estado', el.filtroEstado.value);
    if (el.filtroFecha.value) p.set('fecha', el.filtroFecha.value);
    if (el.filtroMesa.value) p.set('mesa_id', el.filtroMesa.value);
    if (el.filtroTexto.value.trim()) p.set('q', el.filtroTexto.value.trim());
    return p.toString();
  }

  async function cargarPedidos() {
    try {
      const { ok, datos } = await pedir(`/pedidos?${filtros()}`);
      if (!ok) throw new Error(datos.mensaje || 'No se pudieron cargar los pedidos');
      pintarPedidos(datos);
    } catch (error) {
      vaciar(el.lista);
      el.lista.append(estadoLista(error.message, { icono: 'alerta' }));
      el.resumen.textContent = '';
    }
  }

  const destino = (p) => (p.mesa_id ? `Mesa ${p.mesa_numero}` : 'Sin mesa');

  function progreso(estado) {
    const cancelado = estado === 'Cancelado';
    const paso = cancelado ? 1 : FLUJO.indexOf(estado) + 1;
    return crear('div', {}, [
      crear('div', { clase: `progreso${cancelado ? ' cancelado' : ''}`, atributos: { 'aria-hidden': 'true' } },
        FLUJO.map((_, i) => crear('span', { clase: i < paso ? 'hecho' : '' }))),
      crear('div', { clase: 'progreso-texto' }, [
        crear('span', { texto: cancelado ? 'Pedido cancelado' : `Paso ${paso} de ${FLUJO.length}` }),
        crear('span', { texto: cancelado ? '' : (FLUJO[paso] ? `Sigue: ${FLUJO[paso]}` : 'Completado') })
      ])
    ]);
  }

  function pintarPedidos(pedidos) {
    vaciar(el.lista);
    const total = pedidos.filter((p) => p.estado !== 'Cancelado').reduce((s, p) => s + p.total, 0);
    el.resumen.textContent = `${pedidos.length} pedido${pedidos.length === 1 ? '' : 's'} · Total (sin cancelados): ${moneda(total)}`;
    if (pedidos.length === 0) {
      el.lista.append(estadoLista('No hay pedidos que coincidan con los filtros.', { icono: 'pedido' }));
      return;
    }
    for (const p of pedidos) {
      const acciones = crear('div', { clase: 'table-actions' }, [
        boton('Ver detalle', 'secondary-button boton-compacto', () => abrirDetalle(p.id), {}, 'ver')
      ]);
      const siguiente = p.transiciones_permitidas.find((e) => e !== 'Cancelado');
      if (siguiente) acciones.append(boton(ACCIONES[siguiente] || siguiente, 'small-button boton-compacto', () => cambiarEstado(p, siguiente), {}, 'flecha'));

      el.lista.append(crear('article', { clase: `reservation-card pedido-card ${claseEstado(p.estado)}` }, [
        crear('div', { clase: 'reservation-header' }, [
          crear('div', {}, [
            crear('h3', { texto: `Pedido #${p.id}` }),
            crear('p', {}, [Restora.icono(p.mesa_id ? 'mesa' : 'persona', 'icono-s'), crear('span', { texto: [destino(p), p.cliente].filter(Boolean).join(' · ') })])
          ]),
          crear('span', { clase: `reservation-status ${claseEstado(p.estado)}`, texto: p.estado })
        ]),
        crear('div', { clase: 'pedido-meta' }, [
          crear('span', {}, [Restora.icono('reloj', 'icono-s'), crear('span', { texto: fechaHora(p.creado_en) })]),
          crear('span', {}, [Restora.icono('etiqueta', 'icono-s'), crear('span', { texto: `${p.articulos} artículo${p.articulos === 1 ? '' : 's'}` })])
        ]),
        p.notas ? crear('p', { clase: 'reservation-notes', texto: p.notas }) : null,
        progreso(p.estado),
        crear('div', { clase: 'pedido-total' }, [crear('span', { texto: 'Total' }), crear('strong', { texto: moneda(p.total) })]),
        acciones
      ]));
    }
  }

  /* ---------------- DETALLE ---------------- */

  async function abrirDetalle(id) {
    const { ok, datos: p } = await pedir(`/pedidos/${id}`);
    if (!ok) { avisar(p.mensaje || 'No se pudo cargar el pedido', 'error'); return; }
    detalleAbiertoId = id;
    el.tituloDetalle.textContent = `Pedido #${p.id}`;
    vaciar(el.contenidoDetalle);

    const datos = [
      ['Estado', p.estado], ['Mesa', p.mesa_id ? `Mesa ${p.mesa_numero}` : 'Sin mesa'], ['Cliente', p.cliente || '—'],
      ['Creado', fechaHora(p.creado_en)], ['Registrado por', p.usuario || 'No registrado'],
      ['Última actualización', fechaHora(p.actualizado_en)],
      ...(p.entregado_en ? [['Entregado', fechaHora(p.entregado_en)]] : []),
      ...(p.estado === 'Entregado' ? [['Factura', p.factura ? p.factura.numero_formateado : 'Pendiente de facturar']] : []),
      ['Inventario', p.existencias_descontadas ? 'Existencias descontadas' : 'Sin descontar'], ['Notas', p.notas || '—']
    ];
    el.contenidoDetalle.append(crear('dl', { clase: 'bloque-detalle' }, datos.map(([k, v]) => {
      const dd = crear('dd', { texto: v });
      if (k === 'Estado') dd.replaceChildren(crear('span', { clase: `reservation-status ${claseEstado(v)}`, texto: v }));
      return crear('div', { clase: k === 'Notas' ? 'dato dato-ancho' : 'dato' }, [crear('dt', { texto: k }), dd]);
    })));
    el.contenidoDetalle.append(crear('h3', { clase: 'subtitulo-detalle', texto: 'Productos' }));

    const filas = p.detalle.map((d) => crear('tr', {}, [
      crear('td', { texto: d.producto }), crear('td', { clase: 'numero', texto: moneda(d.precio_unitario) }),
      crear('td', { clase: 'numero', texto: d.cantidad }), crear('td', { clase: 'numero', texto: moneda(d.subtotal) })
    ]));
    el.contenidoDetalle.append(crear('div', { clase: 'table-wrapper' }, [crear('table', { clase: 'data-table' }, [
      crear('thead', {}, [crear('tr', {}, ['Producto', 'Precio', 'Cantidad', 'Subtotal'].map((t, i) => crear('th', { clase: i ? 'numero' : '', texto: t })))]),
      crear('tbody', {}, filas),
      crear('tfoot', {}, [crear('tr', {}, [crear('th', { texto: 'Total', atributos: { colspan: 3 } }), crear('th', { clase: 'numero', texto: moneda(p.total) })])])
    ])]));

    el.contenidoDetalle.append(crear('h3', { clase: 'subtitulo-detalle', texto: 'Historial de estados' }), historial(p.historial || []));

    vaciar(el.accionesDetalle);
    if (p.editable) el.accionesDetalle.append(boton('Editar pedido', 'edit-button', () => abrirEdicion(p), {}, 'editar'));
    for (const estado of p.transiciones_permitidas) {
      el.accionesDetalle.append(estado === 'Cancelado'
        ? boton(ACCIONES[estado], 'delete-button', () => cambiarEstado(p, estado), {}, 'cerrar')
        : boton(ACCIONES[estado] || estado, 'small-button', () => cambiarEstado(p, estado), {}, 'flecha'));
    }
    if (p.transiciones_permitidas.length === 0) {
      el.accionesDetalle.append(crear('small', { clase: 'field-hint', texto: `Pedido ${p.estado.toLowerCase()}: estado final.` }));
    }
    // Facturación (Fase 3): un pedido entregado se factura o se consulta su factura
    if (p.factura) {
      el.accionesDetalle.append(enlaceBoton(`Ver factura ${p.factura.numero_formateado}`, `facturacion.html?factura=${p.factura.id}`, 'secondary-button', 'documento'));
    } else if (p.estado === 'Entregado') {
      el.accionesDetalle.append(enlaceBoton('Facturar', `facturacion.html?pedidos=${p.id}`, 'small-button', 'documento'));
    }
    el.seccionDetalle.classList.remove('hidden');
  }

  /*
    Historial de estados (pedido_estados), en orden cronológico.
    Los pedidos anteriores a la migración 004 no tienen registros y
    un registro puede no tener usuario (usuario_id NULL): se indica.
  */
  function historial(registros) {
    if (registros.length === 0) {
      return crear('p', { clase: 'field-hint', texto: 'Sin registros: el pedido es anterior al historial de estados.' });
    }
    return crear('ol', { clase: 'historial-estados' }, registros.map((h) => {
      const cambio = crear('div', { clase: 'historial-cambio' });
      if (h.estado_anterior) {
        cambio.append(
          crear('span', { clase: `reservation-status ${claseEstado(h.estado_anterior)}`, texto: h.estado_anterior }),
          crear('span', { texto: '→', atributos: { 'aria-label': 'pasa a' } })
        );
      } else {
        cambio.append(crear('span', { texto: 'Registrado como' }));
      }
      cambio.append(crear('span', { clase: `reservation-status ${claseEstado(h.estado_nuevo)}`, texto: h.estado_nuevo }));
      return crear('li', {}, [
        cambio,
        crear('time', { clase: 'historial-fecha', texto: fechaHora(h.creado_en), atributos: { datetime: String(h.creado_en) } }),
        crear('span', {
          clase: `historial-usuario${h.usuario ? '' : ' sin-usuario'}`,
          texto: h.usuario ? `Por ${h.usuario}` : 'Usuario no registrado'
        })
      ]);
    }));
  }

  // Enlace con aspecto de botón (navega a otra página)
  function enlaceBoton(texto, href, clase, icono) {
    const a = crear('a', { clase, texto, atributos: { href } });
    a.prepend(Restora.icono(icono, 'icono-s'));
    return a;
  }

  function cerrarDetalle() {
    detalleAbiertoId = null;
    el.seccionDetalle.classList.add('hidden');
  }

  async function cambiarEstado(p, estado) {
    const cancelar = estado === 'Cancelado';
    let mensaje = 'El cambio quedará registrado en el pedido.';
    if (estado === 'En preparación') mensaje = 'Se descontarán las existencias del inventario.';
    if (cancelar) mensaje = p.existencias_descontadas ? 'Las existencias se devolverán al inventario.' : 'El pedido no se podrá reabrir.';
    const aceptado = await confirmar({
      titulo: cancelar ? `¿Cancelar el pedido #${p.id}?` : `¿Pasar el pedido #${p.id} a "${estado}"?`,
      mensaje,
      aceptar: ACCIONES[estado] || estado,
      cancelar: 'Volver',
      peligro: cancelar
    });
    if (!aceptado) return;

    const { ok, datos } = await enviar(`/pedidos/${p.id}/estado`, 'PATCH', { estado });
    avisar(datos.mensaje || 'No se pudo cambiar el estado', ok ? 'exito' : 'error');
    await Promise.all([cargarPedidos(), cargarProductos()]);
    if (detalleAbiertoId === p.id) await abrirDetalle(p.id);
  }

  /* ---------------- FORMULARIO ---------------- */

  function pintarLineas() {
    vaciar(el.lineas);
    let totalCentavos = 0;
    if (lineas.length === 0) {
      el.lineas.append(crear('tr', { clase: 'fila-vacia' }, [crear('td', { texto: 'Agregue al menos un producto.', atributos: { colspan: 5 } })]));
    }
    for (const linea of lineas) {
      const subtotal = Math.round(linea.precio * 100) * linea.cantidad;
      totalCentavos += subtotal;
      const disponible = productos.get(linea.producto_id)?.cantidad;
      const input = crear('input', { clase: 'input-cantidad', atributos: { type: 'number', min: 1, step: 1, value: linea.cantidad, 'aria-label': `Cantidad de ${linea.nombre}` } });
      input.addEventListener('change', () => {
        const n = Number.parseInt(input.value, 10);
        linea.cantidad = Number.isInteger(n) && n > 0 ? n : 1;
        pintarLineas();
      });
      const aviso = disponible !== undefined && linea.cantidad > disponible
        ? crear('small', { clase: 'field-error', texto: `Solo hay ${disponible} disponibles` }) : null;
      el.lineas.append(crear('tr', {}, [
        crear('td', {}, [crear('span', { texto: linea.nombre }), aviso]),
        crear('td', { texto: moneda(linea.precio) }),
        crear('td', {}, [input]),
        crear('td', { clase: 'numero', texto: moneda(subtotal / 100) }),
        crear('td', { clase: 'celda-acciones' }, [boton('', 'btn-icono peligro', () => { lineas = lineas.filter((l) => l !== linea); pintarLineas(); }, { 'aria-label': `Quitar ${linea.nombre}`, title: 'Quitar' }, 'eliminar')])
      ]));
    }
    el.total.textContent = moneda(totalCentavos / 100);
  }

  function agregarLinea() {
    const id = Number(el.productoLinea.value);
    const producto = productos.get(id);
    const cantidad = Number.parseInt(el.cantidadLinea.value, 10);
    if (!producto) { avisar('Seleccione un producto', 'error'); return; }
    if (!Number.isInteger(cantidad) || cantidad < 1) { avisar('La cantidad debe ser un entero mayor que 0', 'error'); return; }
    const existente = lineas.find((l) => l.producto_id === id);
    if (existente) existente.cantidad += cantidad;
    else lineas.push({ producto_id: id, nombre: producto.nombre, precio: producto.precio, cantidad });
    el.cantidadLinea.value = 1;
    pintarLineas();
  }

  async function abrirNuevo() {
    cerrarDetalle();
    pedidoEditando = null;
    el.form.reset();
    lineas = [];
    mostrarErroresCampos(el.form);
    el.errorForm.classList.add('hidden');
    el.tituloForm.textContent = 'Nuevo pedido';
    await cargarProductos().catch((e) => avisar(e.message, 'error'));
    pintarLineas();
    el.seccionForm.classList.remove('hidden');
    el.mesa.focus();
  }

  async function abrirEdicion(p) {
    await abrirNuevo();
    pedidoEditando = p;
    el.tituloForm.textContent = `Editar pedido #${p.id}`;
    el.mesa.value = p.mesa_id ?? '';
    el.cliente.value = p.cliente || '';
    el.notas.value = p.notas || '';
    // El precio se actualiza al guardar con el precio vigente en Inventario
    lineas = p.detalle.map((d) => ({
      producto_id: d.producto_id, nombre: d.producto, cantidad: d.cantidad,
      precio: productos.get(d.producto_id)?.precio ?? d.precio_unitario
    }));
    pintarLineas();
  }

  function cerrarFormulario() {
    pedidoEditando = null;
    el.seccionForm.classList.add('hidden');
  }

  el.form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const cuerpo = {
      mesa_id: el.mesa.value || null,
      cliente: el.cliente.value,
      notas: el.notas.value,
      productos: lineas.map((l) => ({ producto_id: l.producto_id, cantidad: l.cantidad }))
    };
    el.btnGuardar.disabled = true;
    try {
      const { ok, datos } = pedidoEditando
        ? await enviar(`/pedidos/${pedidoEditando.id}`, 'PUT', cuerpo)
        : await enviar('/pedidos', 'POST', cuerpo);
      mostrarErroresCampos(el.form, ok ? {} : datos.errores);
      el.errorForm.textContent = ok ? '' : (datos.mensaje || 'No se pudo guardar el pedido');
      el.errorForm.classList.toggle('hidden', ok);
      if (!ok) {
        if (datos.codigo === 'existencias_insuficientes') await cargarProductos().then(pintarLineas);
        return;
      }
      avisar(datos.mensaje);
      cerrarFormulario();
      await Promise.all([cargarPedidos(), cargarProductos()]);
      await abrirDetalle(datos.pedido.id);
    } catch (error) {
      el.errorForm.textContent = error.message;
      el.errorForm.classList.remove('hidden');
    } finally {
      el.btnGuardar.disabled = false;
    }
  });

  /* ---------------- EVENTOS ---------------- */

  el.btnNuevo.addEventListener('click', abrirNuevo);
  el.btnCancelar.addEventListener('click', cerrarFormulario);
  el.btnAgregar.addEventListener('click', agregarLinea);
  el.cantidadLinea.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); agregarLinea(); } });
  el.btnCerrarDetalle.addEventListener('click', cerrarDetalle);

  [el.filtroEstado, el.filtroFecha, el.filtroMesa].forEach((f) => f.addEventListener('change', cargarPedidos));
  el.filtroTexto.addEventListener('input', () => {
    clearTimeout(temporizadorBusqueda);
    temporizadorBusqueda = setTimeout(cargarPedidos, 300);
  });
  el.btnLimpiar.addEventListener('click', () => {
    el.filtroEstado.value = 'activos';
    el.filtroFecha.value = '';
    el.filtroMesa.value = '';
    el.filtroTexto.value = '';
    cargarPedidos();
  });

  (async () => {
    try {
      await Promise.all([cargarConfiguracion(), cargarMesas(), cargarProductos()]);
    } catch (error) {
      avisar(error.message, 'error');
    }
    await cargarPedidos();
    if (new URLSearchParams(location.search).get('nuevo') === '1') {
      history.replaceState(null, '', location.pathname);
      abrirNuevo();
    }
    // Refresco periódico (otros usuarios / cocina)
    setInterval(() => { if (el.seccionForm.classList.contains('hidden')) cargarPedidos(); }, 60000);
  })();

})();

/* =========================================================
   RESTORA - MÓDULO DE PEDIDOS (frontend)
   Productos y existencias vienen de Inventario (/api/inventario).
   Los totales se muestran aquí como referencia; el backend los
   recalcula y valida las existencias en una transacción.
========================================================= */

(() => {
  const { pedir, enviar, crear, boton, claseEstado, moneda, fechaHora, crearAvisador, mostrarErroresCampos, vaciar } = Restora;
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
      el.lista.append(crear('p', { texto: error.message }));
      el.resumen.textContent = '';
    }
  }

  const destino = (p) => (p.mesa_id ? `Mesa ${p.mesa_numero}` : 'Sin mesa');

  function pintarPedidos(pedidos) {
    vaciar(el.lista);
    const total = pedidos.filter((p) => p.estado !== 'Cancelado').reduce((s, p) => s + p.total, 0);
    el.resumen.textContent = `${pedidos.length} pedido${pedidos.length === 1 ? '' : 's'} · Total (sin cancelados): ${moneda(total)}`;
    if (pedidos.length === 0) {
      el.lista.append(crear('p', { texto: 'No hay pedidos que coincidan con los filtros.' }));
      return;
    }
    for (const p of pedidos) {
      const acciones = crear('div', { clase: 'table-actions' }, [
        boton('Ver detalle', 'secondary-button boton-compacto', () => abrirDetalle(p.id))
      ]);
      const siguiente = p.transiciones_permitidas.find((e) => e !== 'Cancelado');
      if (siguiente) acciones.append(boton(ACCIONES[siguiente] || siguiente, 'small-button boton-compacto', () => cambiarEstado(p, siguiente)));

      el.lista.append(crear('article', { clase: `reservation-card pedido-card ${claseEstado(p.estado)}` }, [
        crear('div', { clase: 'reservation-header' }, [
          crear('div', {}, [
            crear('h3', { texto: `Pedido #${p.id}` }),
            crear('p', { texto: [destino(p), p.cliente].filter(Boolean).join(' · ') })
          ]),
          crear('span', { clase: `reservation-status ${claseEstado(p.estado)}`, texto: p.estado })
        ]),
        crear('div', { clase: 'reservation-info' }, [
          crear('p', { texto: `${fechaHora(p.creado_en)} · ${p.articulos} artículo${p.articulos === 1 ? '' : 's'}` }),
          crear('p', {}, [crear('strong', { texto: `Total: ${moneda(p.total)}` })]),
          p.notas ? crear('p', { clase: 'reservation-notes', texto: p.notas }) : null
        ]),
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
      ['Creado', fechaHora(p.creado_en)], ['Última actualización', fechaHora(p.actualizado_en)],
      ['Inventario', p.existencias_descontadas ? 'Existencias descontadas' : 'Sin descontar'], ['Notas', p.notas || '—']
    ];
    el.contenidoDetalle.append(crear('dl', { clase: 'detail-list' }, datos.flatMap(([k, v]) => [crear('dt', { texto: k }), crear('dd', { texto: v })])));

    const filas = p.detalle.map((d) => crear('tr', {}, [
      crear('td', { texto: d.producto }), crear('td', { texto: moneda(d.precio_unitario) }),
      crear('td', { texto: d.cantidad }), crear('td', { texto: moneda(d.subtotal) })
    ]));
    el.contenidoDetalle.append(crear('div', { clase: 'table-wrapper' }, [crear('table', { clase: 'data-table' }, [
      crear('thead', {}, [crear('tr', {}, ['Producto', 'Precio', 'Cantidad', 'Subtotal'].map((t) => crear('th', { texto: t })))]),
      crear('tbody', {}, filas),
      crear('tfoot', {}, [crear('tr', {}, [crear('th', { texto: 'Total', atributos: { colspan: 3 } }), crear('th', { texto: moneda(p.total) })])])
    ])]));

    vaciar(el.accionesDetalle);
    if (p.editable) el.accionesDetalle.append(boton('Editar pedido', 'edit-button', () => abrirEdicion(p)));
    for (const estado of p.transiciones_permitidas) {
      el.accionesDetalle.append(boton(ACCIONES[estado] || estado, estado === 'Cancelado' ? 'delete-button' : 'small-button', () => cambiarEstado(p, estado)));
    }
    if (p.transiciones_permitidas.length === 0) {
      el.accionesDetalle.append(crear('small', { clase: 'field-hint', texto: `Pedido ${p.estado.toLowerCase()}: estado final.` }));
    }
    el.seccionDetalle.classList.remove('hidden');
    el.seccionDetalle.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function cerrarDetalle() {
    detalleAbiertoId = null;
    el.seccionDetalle.classList.add('hidden');
  }

  async function cambiarEstado(p, estado) {
    let pregunta = `¿Pasar el pedido #${p.id} a "${estado}"?`;
    if (estado === 'En preparación') pregunta += '\nSe descontarán las existencias del inventario.';
    if (estado === 'Cancelado') pregunta = `¿Cancelar el pedido #${p.id}?` + (p.existencias_descontadas ? '\nLas existencias se devolverán al inventario.' : '');
    if (!confirm(pregunta)) return;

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
      el.lineas.append(crear('tr', {}, [crear('td', { texto: 'Agregue al menos un producto.', atributos: { colspan: 5 } })]));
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
        crear('td', { texto: moneda(subtotal / 100) }),
        crear('td', {}, [boton('Quitar', 'delete-button', () => { lineas = lineas.filter((l) => l !== linea); pintarLineas(); })])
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
    el.seccionForm.scrollIntoView({ behavior: 'smooth', block: 'start' });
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
    // Refresco periódico (otros usuarios / cocina)
    setInterval(() => { if (el.seccionForm.classList.contains('hidden')) cargarPedidos(); }, 60000);
  })();

})();

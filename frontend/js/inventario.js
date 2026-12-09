/* =========================================================
   RESTORA - MÓDULO DE INVENTARIO (frontend)
   Datos desde /api/inventario (MariaDB). El backend valida todo.
========================================================= */

(() => {
  const { pedir, enviar, crear, boton, confirmar, moneda, fechaHora, crearAvisador, mostrarErroresCampos, vaciar } = Restora;
  const $ = (id) => document.getElementById(id);

  const el = {
    aviso: $('avisoInventario'),
    tabla: $('tablaProductos'), resumen: $('resumenProductos'),
    panelAlertas: $('panelAlertas'), resumenAlertas: $('resumenAlertas'), listaAlertas: $('listaAlertas'),
    btnFiltrarAlertas: $('btnFiltrarAlertas'),
    // producto
    btnNuevo: $('btnNuevoProducto'), seccionProducto: $('formularioProducto'), tituloProducto: $('tituloFormProducto'),
    formProducto: $('formProducto'), errorProducto: $('errorFormProducto'), btnGuardarProducto: $('btnGuardarProducto'),
    btnCancelarProducto: $('btnCancelarProducto'), grupoCantidad: $('grupoCantidadInicial'), grupoActivo: $('grupoActivo'),
    nombre: $('nombreProducto'), categoria: $('categoriaProducto'), precio: $('precioProducto'),
    cantidad: $('cantidadProducto'), minimo: $('minimoProducto'), activo: $('activoProducto'), descripcion: $('descripcionProducto'),
    // movimiento
    seccionMovimiento: $('formularioMovimiento'), tituloMovimiento: $('tituloMovimiento'), existenciasMovimiento: $('existenciasMovimiento'),
    formMovimiento: $('formMovimiento'), errorMovimiento: $('errorFormMovimiento'), btnGuardarMovimiento: $('btnGuardarMovimiento'),
    btnCancelarMovimiento: $('btnCancelarMovimiento'), tipoMov: $('tipoMovimiento'), cantidadMov: $('cantidadMovimiento'), motivoMov: $('motivoMovimiento'),
    // historial
    seccionHistorial: $('seccionHistorial'), tituloHistorial: $('tituloHistorial'), tablaHistorial: $('tablaHistorial'),
    btnVerHistorial: $('btnVerHistorial'), btnCerrarHistorial: $('btnCerrarHistorial'),
    // categorías
    seccionCategorias: $('seccionCategorias'), btnVerCategorias: $('btnVerCategorias'), btnCerrarCategorias: $('btnCerrarCategorias'),
    formCategoria: $('formCategoria'), nombreCategoria: $('nombreCategoria'), listaCategorias: $('listaCategorias'),
    // filtros
    filtroTexto: $('filtroTexto'), filtroCategoria: $('filtroCategoria'), filtroEstado: $('filtroEstado'),
    filtroBajo: $('filtroBajo'), btnLimpiar: $('btnLimpiarFiltros')
  };
  if (!el.tabla) return;

  const avisar = crearAvisador(el.aviso);
  let categorias = [];
  let productoEditando = null;
  let productoMovimiento = null;
  let temporizadorBusqueda = null;

  /* ---------------- CATEGORÍAS ---------------- */

  async function cargarCategorias() {
    const { ok, datos } = await pedir('/inventario/categorias');
    if (!ok) throw new Error(datos.mensaje || 'No se pudieron cargar las categorías');
    categorias = datos;

    const seleccionFiltro = el.filtroCategoria.value;
    const seleccionForm = el.categoria.value;
    vaciar(el.filtroCategoria);
    vaciar(el.categoria);
    el.filtroCategoria.append(crear('option', { texto: 'Todas', atributos: { value: '' } }), crear('option', { texto: 'Sin categoría', atributos: { value: 'sin' } }));
    el.categoria.append(crear('option', { texto: 'Sin categoría', atributos: { value: '' } }));
    for (const c of categorias) {
      el.filtroCategoria.append(crear('option', { texto: c.nombre, atributos: { value: c.id } }));
      el.categoria.append(crear('option', { texto: c.nombre, atributos: { value: c.id } }));
    }
    el.filtroCategoria.value = [...el.filtroCategoria.options].some((o) => o.value === seleccionFiltro) ? seleccionFiltro : '';
    el.categoria.value = [...el.categoria.options].some((o) => o.value === seleccionForm) ? seleccionForm : '';
    pintarCategorias();
  }

  function pintarCategorias() {
    vaciar(el.listaCategorias);
    if (categorias.length === 0) {
      el.listaCategorias.append(crear('li', { clase: 'lista-vacia' }, [Restora.icono('etiqueta', 'icono-s'), crear('span', { texto: 'Aún no hay categorías.' })]));
      return;
    }
    for (const c of categorias) {
      el.listaCategorias.append(crear('li', {}, [
        crear('span', { clase: 'categoria-nombre' }, [
          crear('span', { texto: c.nombre }),
          crear('small', { texto: `${c.productos} producto${c.productos === 1 ? '' : 's'}` })
        ]),
        crear('span', { clase: 'acciones-fila' }, [
          boton('', 'btn-icono', () => renombrarCategoria(c), { 'aria-label': `Renombrar ${c.nombre}`, title: 'Renombrar' }, 'editar'),
          boton('', 'btn-icono peligro', () => eliminarCategoria(c), { 'aria-label': `Eliminar ${c.nombre}`, title: 'Eliminar' }, 'eliminar')
        ])
      ]));
    }
  }

  el.formCategoria.addEventListener('submit', async (e) => {
    e.preventDefault();
    const { ok, datos } = await enviar('/inventario/categorias', 'POST', { nombre: el.nombreCategoria.value });
    mostrarErroresCampos(el.formCategoria, ok ? {} : (datos.errores || { nombre: datos.mensaje }));
    if (!ok) return;
    el.nombreCategoria.value = '';
    avisar(datos.mensaje);
    await cargarCategorias();
    actualizarEstadisticas();
  });

  async function renombrarCategoria(c) {
    const nombre = await Restora.ui.pedirTexto({
      titulo: 'Renombrar categoría',
      mensaje: `Los productos de "${c.nombre}" conservarán la categoría.`,
      campo: { etiqueta: 'Nuevo nombre', valor: c.nombre, max: 60 }
    });
    if (nombre === null || nombre.trim() === c.nombre) return;
    const { ok, datos } = await enviar(`/inventario/categorias/${c.id}`, 'PUT', { nombre });
    avisar(datos.mensaje || 'Error al renombrar', ok ? 'exito' : 'error');
    if (ok) await Promise.all([cargarCategorias(), cargarProductos()]);
  }

  async function eliminarCategoria(c) {
    if (!(await confirmar({
      titulo: `¿Eliminar la categoría "${c.nombre}"?`,
      mensaje: 'Solo se pueden eliminar categorías sin productos.',
      aceptar: 'Eliminar', peligro: true
    }))) return;
    const { ok, datos } = await pedir(`/inventario/categorias/${c.id}`, { method: 'DELETE' });
    avisar(datos.mensaje || 'Error al eliminar', ok ? 'exito' : 'error');
    if (ok) await cargarCategorias();
    actualizarEstadisticas();
  }

  /* ---------------- PRODUCTOS ---------------- */

  function filtros() {
    const p = new URLSearchParams();
    if (el.filtroTexto.value.trim()) p.set('q', el.filtroTexto.value.trim());
    if (el.filtroCategoria.value) p.set('categoria_id', el.filtroCategoria.value);
    p.set('estado', el.filtroEstado.value);
    if (el.filtroBajo.checked) p.set('bajo_stock', '1');
    return p.toString();
  }

  async function cargarProductos() {
    try {
      const { ok, datos } = await pedir(`/inventario/productos?${filtros()}`);
      if (!ok) throw new Error(datos.mensaje || 'No se pudieron cargar los productos');
      pintarProductos(datos);
    } catch (error) {
      vaciar(el.tabla);
      el.tabla.append(crear('tr', { clase: 'fila-vacia' }, [crear('td', { texto: error.message, atributos: { colspan: 6 } })]));
      el.resumen.textContent = '';
    }
  }

  function pintarProductos(productos) {
    vaciar(el.tabla);
    el.resumen.textContent = `${productos.length} producto${productos.length === 1 ? '' : 's'}`;
    if (productos.length === 0) {
      el.tabla.append(crear('tr', { clase: 'fila-vacia' }, [crear('td', { texto: 'No hay productos que coincidan con los filtros.', atributos: { colspan: 6 } })]));
      return;
    }
    for (const p of productos) {
      const nombre = crear('td', {}, [crear('div', { clase: 'celda-producto' }, [
        crear('span', { clase: 'inicial-producto', texto: p.nombre.trim().charAt(0).toUpperCase(), atributos: { 'aria-hidden': 'true' } }),
        crear('div', {}, [
          crear('strong', { texto: p.nombre }),
          p.activo ? null : crear('span', { clase: 'tag tag-gris', texto: 'Desactivado' }),
          p.descripcion ? crear('small', { clase: 'celda-descripcion', texto: p.descripcion }) : null
        ])
      ])]);

      // Nivel: existencias respecto al doble del mínimo (lleno = holgado)
      const referencia = Math.max(p.stock_minimo * 2, 1);
      const nivel = crear('span');
      nivel.style.width = `${Math.min(100, Math.round((p.cantidad / referencia) * 100))}%`;
      const existencias = crear('td', {}, [crear('div', { clase: 'existencias-celda' }, [
        crear('div', { clase: 'existencias-fila' }, [
          crear('span', { clase: `existencias ${p.agotado ? 'existencias-agotado' : p.bajo_stock ? 'existencias-bajo' : ''}`, texto: p.cantidad }),
          p.agotado ? crear('span', { clase: 'tag tag-rojo', texto: 'Agotado' }) : p.bajo_stock ? crear('span', { clase: 'tag tag-ambar', texto: 'Bajo' }) : null
        ]),
        crear('div', { clase: `nivel-stock${p.agotado ? ' agotado' : p.bajo_stock ? ' bajo' : ''}`, atributos: { 'aria-hidden': 'true' } }, [nivel])
      ])]);
      const acciones = crear('td', { clase: 'acciones-fila' }, [
        boton('Movimiento', 'small-button boton-compacto solo-admin', () => abrirMovimiento(p), {}, 'movimiento'),
        boton('', 'btn-icono', () => abrirHistorial(p), { 'aria-label': `Historial de ${p.nombre}`, title: 'Historial' }, 'historial'),
        boton('', 'btn-icono solo-admin', () => abrirEdicion(p), { 'aria-label': `Editar ${p.nombre}`, title: 'Editar' }, 'editar'),
        p.eliminable
          ? boton('', 'btn-icono peligro solo-admin', () => eliminarProducto(p), { 'aria-label': `Eliminar ${p.nombre}`, title: 'Eliminar' }, 'eliminar')
          : boton(p.activo ? 'Desactivar' : 'Activar', 'secondary-button boton-compacto solo-admin', () => cambiarActivo(p),
              { title: 'Este producto aparece en pedidos: no se puede eliminar' })
      ]);
      el.tabla.append(crear('tr', { clase: p.activo ? '' : 'fila-inactiva' }, [
        nombre, crear('td', { texto: p.categoria || '—' }), crear('td', { clase: 'numero', texto: moneda(p.precio) }),
        existencias, crear('td', { clase: 'numero', texto: p.stock_minimo }), acciones
      ]));
    }
  }

  // Indicadores superiores (independientes de los filtros)
  async function actualizarEstadisticas() {
    try {
      const [activos, alertas] = await Promise.all([pedir('/inventario/productos?estado=activos'), pedir('/inventario/alertas')]);
      if (activos.ok) $('statProductos').textContent = activos.datos.length;
      if (alertas.ok) {
        $('statBajos').textContent = alertas.datos.length;
        $('statAgotados').textContent = alertas.datos.filter((p) => p.agotado).length;
      }
      $('statCategorias').textContent = categorias.length;
    } catch { /* el listado ya informa del error */ }
  }

  async function cargarAlertas() {
    const { ok, datos } = await pedir('/inventario/alertas');
    if (!ok) return;
    el.panelAlertas.classList.toggle('hidden', datos.length === 0);
    if (datos.length === 0) return;
    const agotados = datos.filter((p) => p.agotado).length;
    el.resumenAlertas.textContent = `${datos.length} producto${datos.length === 1 ? '' : 's'} con existencias bajas` +
      (agotados ? ` (${agotados} agotado${agotados === 1 ? '' : 's'})` : '');
    vaciar(el.listaAlertas);
    for (const p of datos.slice(0, 8)) {
      el.listaAlertas.append(crear('li', {}, [
        crear('span', { clase: `tag ${p.agotado ? 'tag-rojo' : 'tag-ambar'}`, texto: p.agotado ? 'Agotado' : 'Bajo' }),
        crear('span', { texto: `${p.nombre}: ${p.cantidad} (mín. ${p.stock_minimo})` })
      ]));
    }
    if (datos.length > 8) el.listaAlertas.append(crear('li', { texto: `y ${datos.length - 8} más…` }));
  }

  const recargar = () => Promise.all([cargarProductos(), cargarAlertas(), actualizarEstadisticas()]);

  /* ---------------- FORMULARIO PRODUCTO ---------------- */

  function cerrarFormularios() {
    el.seccionProducto.classList.add('hidden');
    el.seccionMovimiento.classList.add('hidden');
    productoEditando = null;
    productoMovimiento = null;
  }

  function abrirNuevo() {
    cerrarFormularios();
    el.formProducto.reset();
    mostrarErroresCampos(el.formProducto);
    el.errorProducto.classList.add('hidden');
    el.tituloProducto.textContent = 'Registrar producto';
    el.grupoCantidad.classList.remove('hidden');
    el.grupoActivo.classList.add('hidden');
    el.seccionProducto.classList.remove('hidden');
    el.nombre.focus();
  }

  function abrirEdicion(p) {
    abrirNuevo();
    productoEditando = p;
    el.tituloProducto.textContent = `Editar ${p.nombre}`;
    el.nombre.value = p.nombre;
    el.categoria.value = p.categoria_id ?? '';
    el.precio.value = p.precio.toFixed(2);
    el.minimo.value = p.stock_minimo;
    el.descripcion.value = p.descripcion || '';
    el.activo.checked = p.activo;
    el.grupoCantidad.classList.add('hidden');
    el.grupoActivo.classList.remove('hidden');
  }

  el.formProducto.addEventListener('submit', async (e) => {
    e.preventDefault();
    const cuerpo = {
      nombre: el.nombre.value,
      categoria_id: el.categoria.value || null,
      precio: el.precio.value,
      stock_minimo: el.minimo.value === '' ? 0 : el.minimo.value,
      descripcion: el.descripcion.value
    };
    if (productoEditando) cuerpo.activo = el.activo.checked;
    else cuerpo.cantidad = el.cantidad.value === '' ? 0 : el.cantidad.value;

    el.btnGuardarProducto.disabled = true;
    try {
      const { ok, datos } = productoEditando
        ? await enviar(`/inventario/productos/${productoEditando.id}`, 'PUT', cuerpo)
        : await enviar('/inventario/productos', 'POST', cuerpo);
      mostrarErroresCampos(el.formProducto, ok ? {} : datos.errores);
      el.errorProducto.textContent = ok ? '' : (datos.mensaje || 'No se pudo guardar');
      el.errorProducto.classList.toggle('hidden', ok);
      if (!ok) return;
      avisar(datos.mensaje);
      cerrarFormularios();
      await Promise.all([recargar(), cargarCategorias()]);
    } catch (error) {
      el.errorProducto.textContent = error.message;
      el.errorProducto.classList.remove('hidden');
    } finally {
      el.btnGuardarProducto.disabled = false;
    }
  });

  async function eliminarProducto(p) {
    if (!(await confirmar({
      titulo: `¿Eliminar "${p.nombre}"?`,
      mensaje: 'También se borrará su historial de movimientos. Esta acción no se puede deshacer.',
      aceptar: 'Eliminar producto', peligro: true
    }))) return;
    const { ok, datos } = await pedir(`/inventario/productos/${p.id}`, { method: 'DELETE' });
    avisar(datos.mensaje || 'Error al eliminar', ok ? 'exito' : 'error');
    if (ok) await Promise.all([recargar(), cargarCategorias()]);
  }

  async function cambiarActivo(p) {
    const accion = p.activo ? 'desactivar' : 'activar';
    if (!(await confirmar({
      titulo: `¿${accion[0].toUpperCase() + accion.slice(1)} "${p.nombre}"?`,
      mensaje: p.activo ? 'Dejará de ofrecerse en Pedidos. Su historial se conserva.' : 'Volverá a ofrecerse en Pedidos.',
      aceptar: accion[0].toUpperCase() + accion.slice(1), peligro: p.activo
    }))) return;
    const { ok, datos } = await enviar(`/inventario/productos/${p.id}`, 'PUT', {
      nombre: p.nombre, categoria_id: p.categoria_id, precio: p.precio.toFixed(2),
      stock_minimo: p.stock_minimo, descripcion: p.descripcion, activo: !p.activo
    });
    avisar(ok ? `Producto ${p.activo ? 'desactivado' : 'activado'}` : (datos.mensaje || 'Error'), ok ? 'exito' : 'error');
    if (ok) await recargar();
  }

  /* ---------------- MOVIMIENTOS ---------------- */

  function abrirMovimiento(p) {
    cerrarFormularios();
    productoMovimiento = p;
    el.formMovimiento.reset();
    mostrarErroresCampos(el.formMovimiento);
    el.errorMovimiento.classList.add('hidden');
    el.tituloMovimiento.textContent = `Movimiento: ${p.nombre}`;
    el.existenciasMovimiento.textContent = `Existencias actuales: ${p.cantidad} · Stock mínimo: ${p.stock_minimo}`;
    el.seccionMovimiento.classList.remove('hidden');
    el.cantidadMov.focus();
  }

  el.formMovimiento.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!productoMovimiento) return;
    el.btnGuardarMovimiento.disabled = true;
    try {
      const { ok, datos } = await enviar(`/inventario/productos/${productoMovimiento.id}/movimientos`, 'POST', {
        tipo: el.tipoMov.value, cantidad: el.cantidadMov.value, motivo: el.motivoMov.value
      });
      mostrarErroresCampos(el.formMovimiento, ok ? {} : datos.errores);
      el.errorMovimiento.textContent = ok ? '' : (datos.mensaje || 'No se pudo registrar');
      el.errorMovimiento.classList.toggle('hidden', ok);
      if (!ok) return;
      avisar(`${productoMovimiento.nombre}: ${datos.mensaje}`);
      const id = productoMovimiento.id;
      cerrarFormularios();
      await recargar();
      if (!el.seccionHistorial.classList.contains('hidden')) await abrirHistorial({ id, nombre: datos.producto.nombre });
    } catch (error) {
      el.errorMovimiento.textContent = error.message;
      el.errorMovimiento.classList.remove('hidden');
    } finally {
      el.btnGuardarMovimiento.disabled = false;
    }
  });

  async function abrirHistorial(p = null) {
    const ruta = p ? `/inventario/productos/${p.id}/movimientos` : '/inventario/movimientos?limite=200';
    const { ok, datos } = await pedir(ruta);
    if (!ok) { avisar(datos.mensaje || 'No se pudo cargar el historial', 'error'); return; }
    el.tituloHistorial.textContent = p ? `Historial: ${p.nombre}` : 'Historial de movimientos (últimos 200)';
    vaciar(el.tablaHistorial);
    if (datos.length === 0) {
      el.tablaHistorial.append(crear('tr', { clase: 'fila-vacia' }, [crear('td', { texto: 'Sin movimientos registrados.', atributos: { colspan: 6 } })]));
    }
    for (const m of datos) {
      el.tablaHistorial.append(crear('tr', {}, [
        crear('td', { texto: fechaHora(m.creado_en) }),
        crear('td', { texto: m.producto }),
        crear('td', {}, [crear('span', { clase: `tag ${m.tipo === 'Entrada' ? 'tag-verde' : 'tag-rojo'}`, texto: m.tipo })]),
        crear('td', { clase: `numero cantidad-mov ${m.tipo === 'Entrada' ? 'entrada' : 'salida'}`, texto: (m.tipo === 'Entrada' ? '+' : '−') + m.cantidad }),
        crear('td', { texto: `${m.cantidad_anterior} → ${m.cantidad_nueva}` }),
        crear('td', { texto: m.motivo || '—' })
      ]));
    }
    el.seccionHistorial.classList.remove('hidden');
  }

  /* ---------------- EVENTOS ---------------- */

  el.btnNuevo.addEventListener('click', abrirNuevo);
  el.btnCancelarProducto.addEventListener('click', cerrarFormularios);
  el.btnCancelarMovimiento.addEventListener('click', cerrarFormularios);
  el.btnVerHistorial.addEventListener('click', () => abrirHistorial());
  el.btnCerrarHistorial.addEventListener('click', () => el.seccionHistorial.classList.add('hidden'));
  el.btnVerCategorias.addEventListener('click', () => el.seccionCategorias.classList.remove('hidden'));
  el.btnCerrarCategorias.addEventListener('click', () => el.seccionCategorias.classList.add('hidden'));
  el.btnFiltrarAlertas.addEventListener('click', () => { el.filtroBajo.checked = true; el.filtroEstado.value = 'activos'; cargarProductos(); });

  el.filtroTexto.addEventListener('input', () => {
    clearTimeout(temporizadorBusqueda);
    temporizadorBusqueda = setTimeout(cargarProductos, 300);
  });
  [el.filtroCategoria, el.filtroEstado, el.filtroBajo].forEach((f) => f.addEventListener('change', cargarProductos));
  el.btnLimpiar.addEventListener('click', () => {
    el.filtroTexto.value = '';
    el.filtroCategoria.value = '';
    el.filtroEstado.value = 'activos';
    el.filtroBajo.checked = false;
    cargarProductos();
  });

  (async () => {
    try {
      await cargarCategorias();
    } catch (error) {
      avisar(error.message, 'error');
    }
    await recargar();
  })();
})();

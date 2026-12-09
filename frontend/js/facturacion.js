/* =========================================================
   RESTORA - FACTURACIÓN INTERNA (frontend)

   - Pendientes de facturar: pedidos Entregados sin factura,
     agrupados por mesa. Se pueden seleccionar varios de la MISMA
     mesa (cuenta de mesa); los pedidos sin mesa, de uno en uno.
   - Nueva factura: el backend calcula la vista previa con la
     configuración actual (POST /api/facturas/vista-previa) y emite
     la factura en una transacción (POST /api/facturas).
   - Facturas: listado con filtros, detalle, impresión y anulación
     (solo Administrador; el backend lo comprueba).
   La factura se imprime sola: la página lleva .solo-pantalla y el
   documento .solo-impresion (css/print.css).

   Parámetros de la URL: ?pedidos=1,2 abre "Nueva factura" con esos
   pedidos; ?factura=ID abre esa factura (enlaces desde Pedidos).
========================================================= */

(() => {
  const { pedir, enviar, crear, boton, estadoLista, fechaHora, crearAvisador, mostrarErroresCampos, vaciar } = Restora;
  const $ = (id) => document.getElementById(id);

  const el = {
    aviso: $('avisoFacturacion'), btnActualizar: $('btnActualizarFacturacion'),
    facturables: $('listaFacturables'), barra: $('barraSeleccion'), textoSeleccion: $('textoSeleccion'),
    btnLimpiarSeleccion: $('btnLimpiarSeleccion'), btnFacturarSeleccion: $('btnFacturarSeleccion'),
    lista: $('listaFacturas'), resumen: $('resumenFacturas'),
    filtroTexto: $('filtroTextoFactura'), filtroEstado: $('filtroEstadoFactura'),
    filtroDesde: $('filtroDesdeFactura'), filtroHasta: $('filtroHastaFactura'), btnLimpiarFiltros: $('btnLimpiarFiltrosFactura'),
    modalNueva: $('modalNuevaFactura'), subtituloNueva: $('subtituloNuevaFactura'), form: $('formFactura'),
    previa: $('previaFactura'), cliente: $('clienteFactura'), rnc: $('rncFactura'), metodo: $('metodoFactura'),
    errorForm: $('errorFormFactura'), totalNueva: $('totalNuevaFactura'), btnEmitir: $('btnEmitirFactura'), btnCancelar: $('btnCancelarFactura'),
    modalFactura: $('modalFactura'), tituloFactura: $('tituloFactura'), subtituloFactura: $('subtituloFactura'),
    contenidoFactura: $('contenidoFactura'), btnImprimir: $('btnImprimirFactura'), btnAnular: $('btnAnularFactura'), btnCerrar: $('btnCerrarFactura'),
    impresion: $('areaImpresion')
  };
  if (!el.facturables) return;

  const avisar = crearAvisador(el.aviso);

  let facturables = [];
  let seleccion = new Set();        // ids de pedidos seleccionados
  let previaActual = null;          // vista previa de la factura en preparación
  let facturaAbierta = null;
  let temporizadorBusqueda = null;

  /* ---------------- FORMATOS ---------------- */

  const formatoNumero = new Intl.NumberFormat('es-DO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  // Importe con la moneda de la factura (copiada al emitir), p. ej. "RD$1,250.00"
  const importe = (valor, moneda) => `${moneda}${formatoNumero.format(Number(valor) || 0)}`;
  const porcentaje = (v) => `${formatoNumero.format(v).replace(/[.,]00$/, '')} %`;

  // 9 dígitos: 1-01-12345-6 (RNC) · 11 dígitos: 001-1234567-8 (cédula)
  function formatoRnc(rnc) {
    if (!rnc) return '';
    if (rnc.length === 9) return `${rnc[0]}-${rnc.slice(1, 3)}-${rnc.slice(3, 8)}-${rnc[8]}`;
    if (rnc.length === 11) return `${rnc.slice(0, 3)}-${rnc.slice(3, 10)}-${rnc[10]}`;
    return rnc;
  }

  const destino = (mesaNumero) => (mesaNumero ? `Mesa ${mesaNumero}` : 'Sin mesa');
  const claveGrupo = (p) => (p.mesa_id ? `mesa-${p.mesa_id}` : `pedido-${p.id}`);

  /* ---------------- PENDIENTES DE FACTURAR ---------------- */

  async function cargarFacturables() {
    try {
      const { ok, datos } = await pedir('/facturas/facturables');
      if (!ok) throw new Error(datos.mensaje || 'No se pudieron cargar los pedidos pendientes de facturar');
      facturables = datos;
      // La selección solo conserva pedidos que siguen pendientes
      seleccion = new Set([...seleccion].filter((id) => facturables.some((p) => p.id === id)));
      pintarFacturables();
    } catch (error) {
      vaciar(el.facturables);
      el.facturables.append(estadoLista(error.message, { icono: 'alerta' }));
    }
  }

  function grupos() {
    const mapa = new Map();
    for (const p of facturables) {
      const clave = claveGrupo(p);
      if (!mapa.has(clave)) mapa.set(clave, { clave, mesa_id: p.mesa_id, mesa_numero: p.mesa_numero, pedidos: [] });
      mapa.get(clave).pedidos.push(p);
    }
    return [...mapa.values()];
  }

  function alternar(p, marcado) {
    if (marcado) {
      // Solo pedidos de la misma mesa: elegir otro grupo reinicia la selección
      const grupoActual = facturables.find((x) => seleccion.has(x.id));
      if (grupoActual && claveGrupo(grupoActual) !== claveGrupo(p)) seleccion.clear();
      seleccion.add(p.id);
    } else {
      seleccion.delete(p.id);
    }
    pintarFacturables();
  }

  function pintarFacturables() {
    vaciar(el.facturables);
    if (facturables.length === 0) {
      el.facturables.append(estadoLista('No hay pedidos entregados pendientes de facturar.', { icono: 'exito' }));
    }

    for (const g of grupos()) {
      const sinMesa = !g.mesa_id;
      const total = g.pedidos.reduce((s, p) => s + p.total, 0);
      const filas = g.pedidos.map((p) => {
        const casilla = crear('input', { atributos: { type: 'checkbox', id: `fp-${p.id}`, 'data-pedido': p.id } });
        casilla.checked = seleccion.has(p.id);
        casilla.addEventListener('change', () => alternar(p, casilla.checked));
        return crear('li', { clase: seleccion.has(p.id) ? 'seleccionado' : '' }, [
          casilla,
          crear('label', { atributos: { for: `fp-${p.id}` } }, [
            crear('strong', { texto: `Pedido #${p.id}` }),
            crear('span', { texto: [p.cliente, `entregado ${fechaHora(p.entregado_en)}`, `${p.articulos} art.`].filter(Boolean).join(' · ') })
          ]),
          crear('span', { clase: 'facturable-total', texto: Restora.moneda(p.total) })
        ]);
      });

      const acciones = crear('div', { clase: 'facturable-acciones' }, [
        boton(sinMesa ? 'Facturar pedido' : (g.pedidos.length > 1 ? 'Facturar cuenta completa' : 'Facturar'), 'small-button boton-compacto',
          () => abrirNueva(g.pedidos.map((p) => p.id)), { 'data-facturar-grupo': g.clave }, 'documento')
      ]);

      el.facturables.append(crear('article', { clase: 'facturable-grupo', atributos: { 'data-grupo': g.clave } }, [
        crear('header', { clase: 'facturable-cabecera' }, [
          crear('h3', {}, [Restora.icono(sinMesa ? 'persona' : 'mesa', 'icono-s'), crear('span', { texto: sinMesa ? `Sin mesa · pedido #${g.pedidos[0].id}` : `Mesa ${g.mesa_numero}` })]),
          crear('span', { clase: 'facturable-resumen', texto: `${g.pedidos.length} pedido${g.pedidos.length === 1 ? '' : 's'} · ${Restora.moneda(total)}` })
        ]),
        crear('ul', { clase: 'facturable-pedidos' }, filas),
        acciones
      ]));
    }

    const elegidos = facturables.filter((p) => seleccion.has(p.id));
    el.barra.classList.toggle('hidden', elegidos.length === 0);
    if (elegidos.length > 0) {
      const total = elegidos.reduce((s, p) => s + p.total, 0);
      el.textoSeleccion.textContent = `${elegidos.length} pedido${elegidos.length === 1 ? '' : 's'} de ${destino(elegidos[0].mesa_numero)} · ${Restora.moneda(total)}`;
    }
  }

  /* ---------------- NUEVA FACTURA ---------------- */

  function tablaLineas(lineas, moneda) {
    return crear('div', { clase: 'table-wrapper' }, [crear('table', { clase: 'data-table' }, [
      crear('thead', {}, [crear('tr', {}, ['Descripción', 'Cantidad', 'Precio', 'Subtotal'].map((t, i) => crear('th', { clase: i ? 'numero' : '', texto: t })))]),
      crear('tbody', {}, lineas.map((l) => crear('tr', {}, [
        crear('td', { texto: l.descripcion }), crear('td', { clase: 'numero', texto: l.cantidad }),
        crear('td', { clase: 'numero', texto: importe(l.precio_unitario, moneda) }), crear('td', { clase: 'numero', texto: importe(l.subtotal, moneda) })
      ])))
    ])]);
  }

  // Filas de totales: ITBIS y servicio solo si su porcentaje es mayor que 0
  function filasTotales(f) {
    const filas = [['Subtotal', importe(f.subtotal, f.moneda)]];
    if (f.itbis_porcentaje > 0) filas.push([`ITBIS (${porcentaje(f.itbis_porcentaje)})`, importe(f.itbis, f.moneda)]);
    if (f.servicio_porcentaje > 0) filas.push([`Servicio (${porcentaje(f.servicio_porcentaje)})`, importe(f.servicio, f.moneda)]);
    filas.push(['Total', importe(f.total, f.moneda)]);
    return filas;
  }

  function notaImpuestos(f) {
    if (f.itbis_porcentaje === 0 && f.servicio_porcentaje === 0) return 'Sin ITBIS ni cargo por servicio (0 % en la configuración del restaurante).';
    return f.precios_incluyen_impuestos
      ? 'Los precios incluyen los impuestos: el total no cambia y el desglose se calcula a partir de él.'
      : 'Los impuestos se añaden a los precios.';
  }

  function pintarPrevia(v) {
    vaciar(el.previa);
    el.previa.append(
      crear('div', { clase: 'previa-pedidos' }, [
        crear('span', { texto: `${destino(v.mesa_numero)} · ` }),
        crear('span', { texto: v.pedidos.map((p) => `#${p.id}`).join(', '), atributos: { 'data-previa-pedidos': '' } })
      ]),
      tablaLineas(v.lineas, v.moneda),
      crear('dl', { clase: 'previa-totales' }, filasTotales(v).flatMap(([k, val], i, todas) => [
        crear('dt', { clase: i === todas.length - 1 ? 'previa-total' : '', texto: k }),
        crear('dd', { clase: i === todas.length - 1 ? 'previa-total' : '', texto: val })
      ])),
      crear('p', { clase: 'field-hint', texto: notaImpuestos(v) })
    );
    el.totalNueva.textContent = importe(v.total, v.moneda);
  }

  async function abrirNueva(pedidoIds) {
    cerrarFactura();
    const { ok, datos } = await enviar('/facturas/vista-previa', 'POST', { pedido_ids: pedidoIds });
    if (!ok) {
      avisar(datos.mensaje || 'No se pudo preparar la factura', 'error');
      await cargarFacturables();
      return;
    }
    previaActual = datos;
    el.form.reset();
    mostrarErroresCampos(el.form);
    el.errorForm.classList.add('hidden');
    el.subtituloNueva.textContent = `${datos.pedidos.length} pedido${datos.pedidos.length === 1 ? '' : 's'} · ${destino(datos.mesa_numero)}`;
    el.cliente.value = datos.cliente_sugerido || '';
    pintarPrevia(datos);
    el.modalNueva.classList.remove('hidden');
  }

  function cerrarNueva() {
    previaActual = null;
    el.modalNueva.classList.add('hidden');
  }

  el.form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!previaActual) return;
    const cuerpo = {
      pedido_ids: previaActual.pedidos.map((p) => p.id),
      cliente_nombre: el.cliente.value,
      cliente_rnc: el.rnc.value,
      metodo_pago: el.metodo.value
    };
    el.btnEmitir.disabled = true;
    try {
      const { ok, datos } = await enviar('/facturas', 'POST', cuerpo);
      mostrarErroresCampos(el.form, ok ? {} : datos.errores);
      el.errorForm.textContent = ok ? '' : (datos.mensaje || 'No se pudo emitir la factura');
      el.errorForm.classList.toggle('hidden', ok);
      if (!ok) return;
      avisar(datos.mensaje);
      seleccion.clear();
      cerrarNueva();
      await Promise.all([cargarFacturables(), cargarFacturas()]);
      mostrarFactura(datos.factura);
    } catch (error) {
      el.errorForm.textContent = error.message;
      el.errorForm.classList.remove('hidden');
    } finally {
      el.btnEmitir.disabled = false;
    }
  });

  /* ---------------- DOCUMENTO DE LA FACTURA ---------------- */

  function documento(f) {
    const e = f.emisor;
    const anulada = f.estado === 'Anulada';
    const meta = [
      ['Fecha', fechaHora(f.emitida_en)],
      ['Mesa', f.mesa_numero ? String(f.mesa_numero) : 'Sin mesa'],
      ['Pedidos', f.pedidos.map((p) => `#${p.id}`).join(', ')],
      ['Método de pago', f.metodo_pago],
      ['Atendido por', f.usuario]
    ];

    const cliente = (f.cliente_nombre || f.cliente_rnc)
      ? crear('div', { clase: 'factura-cliente' }, [
        crear('p', { clase: 'documento-titulo', texto: 'Cliente' }),
        f.cliente_nombre ? crear('p', { clase: 'factura-cliente-nombre', texto: f.cliente_nombre }) : null,
        f.cliente_rnc ? crear('p', { texto: `RNC / cédula: ${formatoRnc(f.cliente_rnc)}` }) : null
      ])
      : null;

    return crear('article', { clase: `documento factura-documento${anulada ? ' factura-anulada' : ''}`, atributos: { 'data-factura': f.id } }, [
      anulada ? crear('div', { clase: 'factura-sello', texto: 'ANULADA', atributos: { 'aria-hidden': 'true' } }) : null,
      crear('header', { clase: 'documento-cabecera' }, [
        crear('div', { clase: 'documento-emisor' }, [
          crear('h2', { texto: e.nombre }),
          e.rnc ? crear('p', { texto: `RNC: ${formatoRnc(e.rnc)}` }) : null,
          e.direccion ? crear('p', { texto: e.direccion }) : null,
          e.telefono ? crear('p', { texto: `Tel.: ${e.telefono}` }) : null
        ]),
        crear('div', { clase: 'documento-meta' }, [
          crear('p', { clase: 'documento-titulo', texto: 'Factura interna' }),
          crear('p', { clase: 'factura-numero', texto: f.numero_formateado }),
          ...meta.map(([k, v]) => crear('p', {}, [crear('span', { texto: `${k}: ` }), crear('strong', { texto: v })]))
        ])
      ]),
      cliente,
      crear('table', { clase: 'documento-tabla' }, [
        crear('thead', {}, [crear('tr', {}, [
          crear('th', { texto: 'Descripción' }), crear('th', { clase: 'num', texto: 'Cant.' }),
          crear('th', { clase: 'num', texto: 'Precio' }), crear('th', { clase: 'num', texto: 'Subtotal' })
        ])]),
        crear('tbody', {}, f.detalle.map((d) => crear('tr', {}, [
          crear('td', { texto: d.descripcion }), crear('td', { clase: 'num', texto: d.cantidad }),
          crear('td', { clase: 'num', texto: importe(d.precio_unitario, f.moneda) }), crear('td', { clase: 'num', texto: importe(d.subtotal, f.moneda) })
        ])))
      ]),
      crear('dl', { clase: 'documento-totales' }, filasTotales(f).flatMap(([k, v], i, todas) => [
        crear('dt', { clase: i === todas.length - 1 ? 'documento-total' : '', texto: k }),
        crear('dd', { clase: i === todas.length - 1 ? 'documento-total' : '', texto: v })
      ])),
      (f.itbis_porcentaje > 0 || f.servicio_porcentaje > 0) && f.precios_incluyen_impuestos
        ? crear('p', { clase: 'factura-nota-impuestos', texto: 'Precios con impuestos incluidos.' }) : null,
      anulada
        ? crear('div', { clase: 'factura-anulacion' }, [
          crear('strong', { texto: `Anulada el ${fechaHora(f.anulada_en)} por ${f.anulada_por?.nombre || 'usuario no registrado'}` }),
          crear('span', { texto: `Motivo: ${f.motivo_anulacion}` })
        ])
        : null,
      crear('p', { clase: 'documento-aviso', texto: f.leyenda }),
      e.pie_documentos ? crear('p', { clase: 'documento-pie', texto: e.pie_documentos }) : null
    ]);
  }

  async function abrirFactura(id) {
    const { ok, datos } = await pedir(`/facturas/${id}`);
    if (!ok) { avisar(datos.mensaje || 'No se pudo cargar la factura', 'error'); return; }
    mostrarFactura(datos);
  }

  function mostrarFactura(f) {
    facturaAbierta = f;
    el.tituloFactura.textContent = `Factura ${f.numero_formateado}`;
    el.subtituloFactura.textContent = f.estado === 'Anulada'
      ? `Anulada · ${importe(f.total, f.moneda)}`
      : `Emitida el ${fechaHora(f.emitida_en)} · ${importe(f.total, f.moneda)}`;
    vaciar(el.contenidoFactura);
    el.contenidoFactura.append(documento(f));
    el.btnAnular.classList.toggle('hidden', f.estado !== 'Emitida');
    el.modalFactura.classList.remove('hidden');
  }

  function cerrarFactura() {
    facturaAbierta = null;
    el.modalFactura.classList.add('hidden');
  }

  function imprimir(f) {
    vaciar(el.impresion);
    el.impresion.append(documento(f));
    window.print();
  }

  window.addEventListener('afterprint', () => vaciar(el.impresion));

  async function anular(f) {
    const motivo = await Restora.ui.pedirTexto({
      titulo: `¿Anular la factura ${f.numero_formateado}?`,
      mensaje: 'La factura no se borra: queda marcada como anulada con el motivo, y sus pedidos vuelven a "Pendientes de facturar".',
      campo: { etiqueta: 'Motivo de la anulación', max: 255 },
      aceptar: 'Anular factura',
      cancelar: 'Volver',
      peligro: true
    });
    if (motivo === null) return;
    const { ok, datos } = await enviar(`/facturas/${f.id}/anular`, 'POST', { motivo });
    avisar(datos.mensaje || 'No se pudo anular la factura', ok ? 'exito' : 'error');
    if (!ok) return;
    await Promise.all([cargarFacturables(), cargarFacturas()]);
    mostrarFactura(datos.factura);
  }

  /* ---------------- LISTADO DE FACTURAS ---------------- */

  function filtros() {
    const p = new URLSearchParams();
    if (el.filtroTexto.value.trim()) p.set('q', el.filtroTexto.value.trim());
    if (el.filtroEstado.value) p.set('estado', el.filtroEstado.value);
    if (el.filtroDesde.value) p.set('desde', el.filtroDesde.value);
    if (el.filtroHasta.value) p.set('hasta', el.filtroHasta.value);
    return p.toString();
  }

  async function cargarFacturas() {
    try {
      const { ok, datos } = await pedir(`/facturas?${filtros()}`);
      if (!ok) throw new Error(datos.mensaje || 'No se pudieron cargar las facturas');
      pintarFacturas(datos);
    } catch (error) {
      vaciar(el.lista);
      el.lista.append(crear('tr', { clase: 'fila-vacia' }, [crear('td', { texto: error.message, atributos: { colspan: 7 } })]));
      el.resumen.textContent = '';
    }
  }

  function pintarFacturas(facturas) {
    vaciar(el.lista);
    const emitidas = facturas.filter((f) => f.estado === 'Emitida');
    // Si hay varias monedas (se cambió la configuración), se suma por moneda
    const porMoneda = new Map();
    for (const f of emitidas) porMoneda.set(f.moneda, (porMoneda.get(f.moneda) || 0) + f.total);
    const totales = [...porMoneda].map(([m, t]) => importe(t, m)).join(' + ') || importe(0, 'RD$');
    el.resumen.textContent = `${facturas.length} factura${facturas.length === 1 ? '' : 's'} · Total emitido (sin anuladas): ${totales}`;

    if (facturas.length === 0) {
      el.lista.append(crear('tr', { clase: 'fila-vacia' }, [crear('td', { texto: 'No hay facturas que coincidan con los filtros.', atributos: { colspan: 7 } })]));
      return;
    }
    for (const f of facturas) {
      el.lista.append(crear('tr', { clase: f.estado === 'Anulada' ? 'fila-anulada' : '', atributos: { 'data-factura': f.id } }, [
        crear('td', { clase: 'factura-celda-numero' }, [crear('strong', { texto: f.numero_formateado })]),
        crear('td', { texto: fechaHora(f.emitida_en) }),
        crear('td', { texto: [destino(f.mesa_numero), f.cliente_nombre].filter(Boolean).join(' · ') }),
        crear('td', { texto: f.metodo_pago }),
        crear('td', { clase: 'numero', texto: importe(f.total, f.moneda) }),
        crear('td', {}, [crear('span', { clase: `reservation-status ${f.estado === 'Anulada' ? 'estado-cancelado' : 'estado-entregado'}`, texto: f.estado })]),
        crear('td', { clase: 'celda-acciones' }, [
          boton('Ver', 'secondary-button boton-compacto', () => abrirFactura(f.id), { 'aria-label': `Ver factura ${f.numero_formateado}` }, 'ver')
        ])
      ]));
    }
  }

  /* ---------------- EVENTOS E INICIO ---------------- */

  async function cargarConfiguracion() {
    const { ok, datos } = await pedir('/facturas/configuracion');
    if (!ok) throw new Error(datos.mensaje || 'No se pudo cargar la configuración de facturación');
    for (const m of datos.metodos_pago) el.metodo.append(crear('option', { texto: m, atributos: { value: m } }));
  }

  el.btnFacturarSeleccion.addEventListener('click', () => abrirNueva([...seleccion]));
  el.btnLimpiarSeleccion.addEventListener('click', () => { seleccion.clear(); pintarFacturables(); });
  el.btnCancelar.addEventListener('click', cerrarNueva);
  el.btnCerrar.addEventListener('click', cerrarFactura);
  el.btnImprimir.addEventListener('click', () => { if (facturaAbierta) imprimir(facturaAbierta); });
  el.btnAnular.addEventListener('click', () => { if (facturaAbierta) anular(facturaAbierta); });
  el.btnActualizar.addEventListener('click', () => Promise.all([cargarFacturables(), cargarFacturas()]));

  [el.filtroEstado, el.filtroDesde, el.filtroHasta].forEach((f) => f.addEventListener('change', cargarFacturas));
  el.filtroTexto.addEventListener('input', () => {
    clearTimeout(temporizadorBusqueda);
    temporizadorBusqueda = setTimeout(cargarFacturas, 300);
  });
  el.btnLimpiarFiltros.addEventListener('click', () => {
    el.filtroTexto.value = '';
    el.filtroEstado.value = '';
    el.filtroDesde.value = '';
    el.filtroHasta.value = '';
    cargarFacturas();
  });

  (async () => {
    try {
      await cargarConfiguracion();
    } catch (error) {
      avisar(error.message, 'error');
    }
    await Promise.all([cargarFacturables(), cargarFacturas()]);

    const parametros = new URLSearchParams(location.search);
    const pedidos = (parametros.get('pedidos') || '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0);
    const factura = Number(parametros.get('factura'));
    if (pedidos.length > 0 || factura > 0) history.replaceState(null, '', location.pathname);
    if (pedidos.length > 0) await abrirNueva(pedidos);
    else if (Number.isInteger(factura) && factura > 0) await abrirFactura(factura);

    // Refresco periódico (pedidos entregados desde Cocina o Pedidos)
    setInterval(() => {
      if (el.modalNueva.classList.contains('hidden') && document.visibilityState === 'visible') cargarFacturables();
    }, 60000);
  })();

})();

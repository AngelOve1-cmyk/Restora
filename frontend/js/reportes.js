/* =========================================================
   RESTORA - REPORTES Y ESTADÍSTICAS (solo Administrador)
   Datos reales de GET /api/reportes/ventas y /api/reportes/productos.
   Al cambiar el período se piden de nuevo los datos y se
   actualizan las tarjetas, tablas y gráficos sin recargar.
========================================================= */

(() => {
  const { pedir, crear, moneda, hoy, vaciar, mostrarErroresCampos } = Restora;
  const $ = (id) => document.getElementById(id);
  if (!$('graficoEvolucion')) return;

  // Paleta validada (contraste y daltonismo): período actual y anterior
  const COLOR_ACTUAL = '#0f7ea6';
  const COLOR_ANTERIOR = '#d9731f';
  const COLOR_REJILLA = '#eef0f3';
  const COLOR_TEXTO = '#4b5563';

  const form = $('formPeriodo');
  const aviso = $('avisoReportes');

  const estado = {
    periodo: 'semana',
    fecha: hoy(),
    desde: '',
    hasta: '',
    medida: 'ingresos',
    orden: 'cantidad'
  };
  let ultimaVentas = null;
  let ultimaProductos = null;
  let numeroPeticion = 0;
  const graficos = {};

  /* ---------- Fechas y formatos ---------- */

  const aFecha = (texto) => {
    const [a, m, d] = texto.split('-').map(Number);
    return new Date(a, m - 1, d);
  };
  const aTexto = (fecha) =>
    `${fecha.getFullYear()}-${String(fecha.getMonth() + 1).padStart(2, '0')}-${String(fecha.getDate()).padStart(2, '0')}`;

  const formatoDia = new Intl.DateTimeFormat('es-DO', { day: 'numeric', month: 'short' });
  const formatoDiaSemana = new Intl.DateTimeFormat('es-DO', { weekday: 'short', day: 'numeric', month: 'short' });
  const formatoMes = new Intl.DateTimeFormat('es-DO', { month: 'short', year: 'numeric' });
  const formatoLargo = new Intl.DateTimeFormat('es-DO', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const formatoNumero = new Intl.NumberFormat('es-DO');
  const formatoCompacto = new Intl.NumberFormat('es-DO', { notation: 'compact', maximumFractionDigits: 1 });

  function etiquetaClave(clave, agrupacion, dias) {
    if (agrupacion === 'hora') return `${clave}:00`;
    if (agrupacion === 'mes') return formatoMes.format(aFecha(`${clave}-01`));
    return (dias <= 7 ? formatoDiaSemana : formatoDia).format(aFecha(clave));
  }

  // Intervalos que aún no han ocurrido: sin dato (no "cero ventas")
  function esFuturo(clave, agrupacion, desde) {
    const ahora = new Date();
    if (agrupacion === 'hora') return desde > hoy() || (desde === hoy() && Number(clave) > ahora.getHours());
    if (agrupacion === 'mes') return clave > hoy().slice(0, 7);
    return clave > hoy();
  }

  function textoRango(desde, hasta) {
    if (desde === hasta) return formatoLargo.format(aFecha(desde));
    return `${formatoDia.format(aFecha(desde))} – ${formatoDia.format(aFecha(hasta))} ${hasta.slice(0, 4)}`;
  }

  const porcentaje = (valor) => `${formatoNumero.format(valor)} %`;

  /* ---------- Estado de los controles ---------- */

  function sincronizarControles() {
    document.querySelectorAll('.periodo-opcion').forEach((b) => {
      const activo = b.dataset.periodo === estado.periodo;
      b.classList.toggle('activo', activo);
      b.setAttribute('aria-pressed', String(activo));
    });
    const personalizado = estado.periodo === 'personalizado';
    $('grupoReferencia').classList.toggle('hidden', personalizado);
    $('grupoDesde').classList.toggle('hidden', !personalizado);
    $('grupoHasta').classList.toggle('hidden', !personalizado);
    $('btnAplicarRango').classList.toggle('hidden', !personalizado);
    $('fechaReferencia').value = estado.fecha;
    $('fechaDesde').value = estado.desde;
    $('fechaHasta').value = estado.hasta;
    $('ordenProductos').value = estado.orden;
  }

  function parametros() {
    const p = new URLSearchParams({ periodo: estado.periodo });
    if (estado.periodo === 'personalizado') {
      p.set('desde', estado.desde);
      p.set('hasta', estado.hasta);
    } else {
      p.set('fecha', estado.fecha);
    }
    return p;
  }

  // Conserva el período en la URL (recargar o compartir el enlace mantiene la vista)
  function guardarEnUrl() {
    const p = parametros();
    if (estado.orden !== 'cantidad') p.set('orden', estado.orden);
    history.replaceState(null, '', `?${p}`);
  }

  function leerUrl() {
    const p = new URLSearchParams(location.search);
    if (['dia', 'semana', 'mes', 'personalizado'].includes(p.get('periodo'))) estado.periodo = p.get('periodo');
    if (p.get('fecha')) estado.fecha = p.get('fecha');
    if (p.get('desde')) estado.desde = p.get('desde');
    if (p.get('hasta')) estado.hasta = p.get('hasta');
    if (p.get('orden') === 'ingresos') estado.orden = 'ingresos';
  }

  function moverPeriodo(sentido) {
    const f = aFecha(estado.fecha);
    if (estado.periodo === 'dia') f.setDate(f.getDate() + sentido);
    else if (estado.periodo === 'semana') f.setDate(f.getDate() + 7 * sentido);
    else f.setMonth(f.getMonth() + sentido, 1);
    estado.fecha = aTexto(f);
    actualizar();
  }

  /* ---------- Carga de datos ---------- */

  async function obtener(ruta) {
    const { ok, datos } = await pedir(ruta);
    if (!ok) {
      const error = new Error(datos.mensaje || 'No se pudo generar el reporte');
      error.errores = datos.errores;
      throw error;
    }
    return datos;
  }

  async function actualizar() {
    sincronizarControles();
    mostrarErroresCampos(form, {});
    if (estado.periodo === 'personalizado' && (!estado.desde || !estado.hasta)) {
      mostrarErroresCampos(form, {
        ...(estado.desde ? {} : { desde: 'Seleccione la fecha inicial' }),
        ...(estado.hasta ? {} : { hasta: 'Seleccione la fecha final' })
      });
      return;
    }

    guardarEnUrl();
    const peticion = ++numeroPeticion;
    document.body.classList.add('cargando-reporte');
    try {
      const [ventas, productos] = await Promise.all([
        obtener(`/reportes/ventas?${parametros()}`),
        obtener(`/reportes/productos?${parametros()}&orden=${estado.orden}&limite=10`)
      ]);
      if (peticion !== numeroPeticion) return;   // llegó una respuesta más reciente
      aviso.classList.add('hidden');
      ultimaVentas = ventas;
      ultimaProductos = productos;
      pintarVentas(ventas);
      pintarProductos(productos);
    } catch (error) {
      if (peticion !== numeroPeticion) return;
      aviso.textContent = error.message;
      aviso.classList.remove('hidden');
      if (error.errores) mostrarErroresCampos(form, error.errores);
    } finally {
      if (peticion === numeroPeticion) document.body.classList.remove('cargando-reporte');
    }
  }

  async function actualizarProductos() {
    guardarEnUrl();
    try {
      ultimaProductos = await obtener(`/reportes/productos?${parametros()}&orden=${estado.orden}&limite=10`);
      pintarProductos(ultimaProductos);
    } catch (error) {
      aviso.textContent = error.message;
      aviso.classList.remove('hidden');
    }
  }

  /* ---------- Tarjetas ---------- */

  function textoVariacion(nodo, valor, anteriorTexto) {
    nodo.classList.remove('var-sube', 'var-baja');
    if (valor === null) {
      nodo.textContent = `Sin datos en el período anterior (${anteriorTexto})`;
      return;
    }
    const flecha = valor > 0 ? '▲' : valor < 0 ? '▼' : '=';
    if (valor > 0) nodo.classList.add('var-sube');
    if (valor < 0) nodo.classList.add('var-baja');
    nodo.textContent = `${flecha} ${porcentaje(Math.abs(valor))} vs. anterior (${anteriorTexto})`;
  }

  function pintarVentas(d) {
    const { periodo, resumen, anterior, variacion } = d;
    $('textoRango').textContent =
      `${textoRango(periodo.desde, periodo.hasta)} · comparado con ${textoRango(anterior.desde, anterior.hasta)}`;

    $('kpiIngresos').textContent = moneda(resumen.ingresos);
    $('kpiPedidos').textContent = formatoNumero.format(resumen.pedidos_entregados);
    $('kpiTicket').textContent = moneda(resumen.ticket_promedio);
    $('kpiUnidades').textContent = formatoNumero.format(resumen.unidades_vendidas);
    textoVariacion($('kpiIngresosVar'), variacion.ingresos, moneda(anterior.ingresos));
    textoVariacion($('kpiPedidosVar'), variacion.pedidos_entregados, formatoNumero.format(anterior.pedidos_entregados));
    textoVariacion($('kpiTicketVar'), variacion.ticket_promedio, moneda(anterior.ticket_promedio));
    $('kpiCancelados').textContent = resumen.pedidos_cancelados
      ? `${resumen.pedidos_cancelados} cancelado(s) por ${moneda(resumen.importe_cancelado)}, no incluidos`
      : 'Sin pedidos cancelados';

    pintarEvolucion();
    pintarEstados(d.estados);
  }

  /* ---------- Evolución (período actual frente al anterior) ---------- */

  function pintarEvolucion() {
    const d = ultimaVentas;
    if (!d) return;
    const { periodo, serie, anterior } = d;
    const medida = estado.medida;
    const esDinero = medida === 'ingresos';
    const etiquetas = serie.map((p) => etiquetaClave(p.clave, periodo.agrupacion, periodo.dias));
    const anteriorAlineado = serie.map((_, i) => (anterior.serie[i] ? anterior.serie[i][medida] : null));

    const unidad = { hora: 'hora', dia: 'día', mes: 'mes' }[periodo.agrupacion];
    $('subtituloEvolucion').textContent = `${esDinero ? 'Ingresos' : 'Pedidos entregados'} por ${unidad}. ` +
      'La línea discontinua es el período anterior.';

    const datos = {
      labels: etiquetas,
      datasets: [
        {
          label: `Período actual (${textoRango(periodo.desde, periodo.hasta)})`,
          data: serie.map((p) => (esFuturo(p.clave, periodo.agrupacion, periodo.desde) ? null : p[medida])),
          borderColor: COLOR_ACTUAL,
          backgroundColor: COLOR_ACTUAL,
          borderWidth: 2,
          pointRadius: serie.length > 40 ? 0 : 3,
          pointHoverRadius: 6,
          pointHitRadius: 12,
          cubicInterpolationMode: 'monotone'
        },
        {
          label: `Período anterior (${textoRango(anterior.desde, anterior.hasta)})`,
          data: anteriorAlineado,
          borderColor: COLOR_ANTERIOR,
          backgroundColor: COLOR_ANTERIOR,
          borderWidth: 2,
          borderDash: [6, 4],
          pointRadius: 0,
          pointHoverRadius: 5,
          pointHitRadius: 12,
          cubicInterpolationMode: 'monotone'
        }
      ]
    };

    const opciones = opcionesBase({
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: true, position: 'bottom', labels: { usePointStyle: true, pointStyle: 'line', boxWidth: 28 } },
        tooltip: {
          callbacks: {
            title: (items) => etiquetas[items[0].dataIndex],
            label: (item) => {
              const valor = esDinero ? moneda(item.raw) : `${formatoNumero.format(item.raw)} pedido(s)`;
              if (item.datasetIndex === 0) return `Actual: ${valor}`;
              const punto = anterior.serie[item.dataIndex];
              return `Anterior (${etiquetaClave(punto.clave, periodo.agrupacion, periodo.dias)}): ${valor}`;
            }
          }
        }
      },
      scales: {
        x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 12 } },
        y: {
          beginAtZero: true,
          grid: { color: COLOR_REJILLA },
          border: { display: false },
          ticks: {
            precision: 0,
            callback: (v) => (esDinero ? `RD$ ${formatoCompacto.format(v)}` : formatoNumero.format(v))
          }
        }
      }
    });

    dibujar('evolucion', $('graficoEvolucion'), 'line', datos, opciones);

    // Tabla equivalente (accesible y para consultar los valores exactos)
    $('columnaIntervalo').textContent = unidad[0].toUpperCase() + unidad.slice(1);
    const cuerpo = $('tablaEvolucion');
    vaciar(cuerpo);
    serie.forEach((p, i) => {
      const previo = anterior.serie[i];
      const futuro = esFuturo(p.clave, periodo.agrupacion, periodo.desde);
      cuerpo.append(crear('tr', {}, [
        crear('td', { texto: etiquetas[i] }),
        crear('td', { texto: futuro ? '—' : formatoNumero.format(p.pedidos) }),
        crear('td', { texto: futuro ? '—' : moneda(p.ingresos) }),
        crear('td', {
          clase: 'field-hint',
          texto: previo ? `${etiquetaClave(previo.clave, periodo.agrupacion, periodo.dias)}: ${moneda(previo.ingresos)} (${previo.pedidos})` : '—'
        })
      ]));
    });
  }

  /* ---------- Pedidos por estado ---------- */

  function pintarEstados(estados) {
    const total = estados.reduce((s, e) => s + e.cantidad, 0);
    dibujar('estados', $('graficoEstados'), 'bar', {
      labels: estados.map((e) => e.estado),
      datasets: [{
        label: 'Pedidos',
        data: estados.map((e) => e.cantidad),
        backgroundColor: COLOR_ACTUAL,
        borderRadius: 4,
        borderSkipped: 'start',
        maxBarThickness: 22
      }]
    }, opcionesBase({
      indexAxis: 'y',
      plugins: {
        tooltip: {
          callbacks: {
            label: (item) => {
              const e = estados[item.dataIndex];
              const parte = total ? ` (${porcentaje(Math.round((e.cantidad / total) * 1000) / 10)})` : '';
              return `${e.cantidad} pedido(s)${parte} · ${moneda(e.importe)}`;
            }
          }
        }
      },
      scales: {
        x: { beginAtZero: true, grid: { color: COLOR_REJILLA }, border: { display: false }, ticks: { precision: 0 } },
        y: { grid: { display: false } }
      }
    }));

    const lista = $('listaEstados');
    vaciar(lista);
    if (total === 0) {
      lista.append(crear('li', { clase: 'field-hint', texto: 'No se registraron pedidos en este período.' }));
      return;
    }
    lista.append(crear('li', { clase: 'field-hint', texto: `${total} pedido(s) registrados. Solo los entregados cuentan como venta.` }));
  }

  /* ---------- Productos más vendidos ---------- */

  function pintarProductos(d) {
    const { productos, totales, orden } = d;
    const porCantidad = orden === 'cantidad';
    $('subtituloProductos').textContent = totales.productos_distintos
      ? `Top ${productos.length} de ${totales.productos_distintos} producto(s) vendidos`
      : '';

    const vacio = productos.length === 0;
    $('sinProductos').classList.toggle('hidden', !vacio);
    const contenedor = $('contenedorGraficoProductos');
    contenedor.classList.toggle('hidden', vacio);
    contenedor.style.height = `${Math.max(140, productos.length * 34 + 30)}px`;

    if (!vacio) {
      dibujar('productos', $('graficoProductos'), 'bar', {
        labels: productos.map((p) => p.nombre),
        datasets: [{
          label: porCantidad ? 'Unidades vendidas' : 'Ingresos',
          data: productos.map((p) => (porCantidad ? p.cantidad : p.ingresos)),
          backgroundColor: COLOR_ACTUAL,
          borderRadius: 4,
          borderSkipped: 'start',
          maxBarThickness: 22
        }]
      }, opcionesBase({
        indexAxis: 'y',
        plugins: {
          tooltip: {
            callbacks: {
              label: (item) => {
                const p = productos[item.dataIndex];
                return [`${formatoNumero.format(p.cantidad)} unidad(es) · ${porcentaje(p.porcentaje_unidades)}`,
                  `${moneda(p.ingresos)} · ${porcentaje(p.porcentaje_ingresos)} de los ingresos`];
              }
            }
          }
        },
        scales: {
          x: {
            beginAtZero: true,
            grid: { color: COLOR_REJILLA },
            border: { display: false },
            ticks: { precision: 0, maxRotation: 0, maxTicksLimit: 6, callback: (v) => (porCantidad ? formatoNumero.format(v) : `RD$ ${formatoCompacto.format(v)}`) }
          },
          y: { grid: { display: false }, ticks: { callback: (_, i) => recortar(productos[i].nombre, 22) } }
        }
      }));
    } else {
      destruir('productos');
    }

    const cuerpo = $('tablaProductos');
    vaciar(cuerpo);
    if (vacio) {
      cuerpo.append(crear('tr', {}, [crear('td', { clase: 'field-hint', texto: 'Sin ventas en el período.', atributos: { colspan: '9' } })]));
    }
    productos.forEach((p) => {
      cuerpo.append(crear('tr', {}, [
        crear('td', { texto: p.posicion }),
        crear('td', {}, [
          crear('strong', { texto: p.nombre }),
          p.activo ? null : crear('span', { clase: 'tag tag-gris', texto: 'Inactivo' })
        ]),
        crear('td', { texto: p.categoria || 'Sin categoría' }),
        crear('td', { clase: 'numero', texto: formatoNumero.format(p.cantidad) }),
        crear('td', { clase: 'numero', texto: porcentaje(p.porcentaje_unidades) }),
        crear('td', { clase: 'numero', texto: moneda(p.ingresos) }),
        crear('td', { clase: 'numero', texto: porcentaje(p.porcentaje_ingresos) }),
        crear('td', { clase: 'numero', texto: formatoNumero.format(p.pedidos) }),
        crear('td', { clase: 'numero', texto: moneda(p.precio_promedio) })
      ]));
    });
    $('pieProductos').textContent = `Total del período (${totales.productos_distintos} producto(s))`;
    $('pieUnidades').textContent = formatoNumero.format(totales.unidades);
    $('pieIngresos').textContent = moneda(totales.ingresos);
  }

  const recortar = (texto, max) => (texto.length > max ? `${texto.slice(0, max - 1)}…` : texto);

  /* ---------- Chart.js ---------- */

  function opcionesBase(extra) {
    const base = {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 250 },
      plugins: {
        legend: { display: false },
        tooltip: { backgroundColor: '#1f2937', padding: 10, cornerRadius: 6, displayColors: true }
      }
    };
    return {
      ...base,
      ...extra,
      plugins: { ...base.plugins, ...extra.plugins, tooltip: { ...base.plugins.tooltip, ...extra.plugins?.tooltip } }
    };
  }

  function destruir(nombre) {
    if (graficos[nombre]) {
      graficos[nombre].destroy();
      delete graficos[nombre];
    }
  }

  function dibujar(nombre, canvas, tipo, datos, opciones) {
    destruir(nombre);
    graficos[nombre] = new Chart(canvas, { type: tipo, data: datos, options: opciones });
  }

  /* ---------- Eventos ---------- */

  document.querySelectorAll('.periodo-opcion').forEach((b) => {
    b.addEventListener('click', () => {
      estado.periodo = b.dataset.periodo;
      if (estado.periodo === 'personalizado' && !estado.desde && ultimaVentas) {
        // Parte del período que se estaba viendo
        estado.desde = ultimaVentas.periodo.desde;
        estado.hasta = ultimaVentas.periodo.hasta;
      }
      actualizar();
    });
  });

  $('fechaReferencia').addEventListener('change', (e) => {
    if (!e.target.value) return;
    estado.fecha = e.target.value;
    actualizar();
  });
  $('btnPeriodoAnterior').addEventListener('click', () => moverPeriodo(-1));
  $('btnPeriodoSiguiente').addEventListener('click', () => moverPeriodo(1));

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    estado.desde = $('fechaDesde').value;
    estado.hasta = $('fechaHasta').value;
    actualizar();
  });

  document.querySelectorAll('.medida-opcion').forEach((b) => {
    b.addEventListener('click', () => {
      estado.medida = b.dataset.medida;
      document.querySelectorAll('.medida-opcion').forEach((x) => {
        x.classList.toggle('activo', x === b);
        x.setAttribute('aria-pressed', String(x === b));
      });
      pintarEvolucion();
    });
  });

  $('ordenProductos').addEventListener('change', (e) => {
    estado.orden = e.target.value;
    actualizarProductos();
  });

  /* ---------- Inicio ---------- */

  if (typeof Chart === 'undefined') {
    aviso.textContent = 'No se pudo cargar la librería de gráficos (Chart.js). Ejecute "npm install" en la carpeta backend.';
    aviso.classList.remove('hidden');
    return;
  }
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
  Chart.defaults.color = COLOR_TEXTO;

  leerUrl();
  window.RestoraSesion.then((usuario) => {
    if (usuario) actualizar();
  });
})();

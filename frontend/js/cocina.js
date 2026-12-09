/* =========================================================
   RESTORA - PANTALLA DE COCINA (frontend)

   Muestra los pedidos en curso en tres columnas (Pendientes, En
   preparación, Listos), del más antiguo al más reciente, y permite
   avanzar cada pedido con un clic:
     Pendiente -> En preparación -> Listo -> Entregado
   El cambio usa el mismo endpoint que la página Pedidos
   (PATCH /api/pedidos/:id/estado), así que se aplican las mismas
   validaciones, el descuento de existencias y el historial.

   Se actualiza sola cada 15 segundos (solo con la pestaña visible)
   sin recargar la página. La comanda de un pedido se imprime sola:
   el tablero lleva .solo-pantalla y la comanda .solo-impresion
   (css/print.css).
========================================================= */

(() => {
  const { pedir, enviar, crear, boton, estadoLista, claseEstado, fechaHora, hora, crearAvisador, vaciar } = Restora;
  const $ = (id) => document.getElementById(id);

  const el = {
    tablero: $('tableroCocina'), aviso: $('avisoCocina'), refresco: $('estadoRefresco'),
    btnActualizar: $('btnActualizarCocina'), impresion: $('areaImpresion')
  };
  if (!el.tablero) return;

  const avisar = crearAvisador(el.aviso);
  const INTERVALO = 15000;

  // Acción de un clic para cada estado de la cocina
  const SIGUIENTE = {
    'Pendiente': { estado: 'En preparación', texto: 'Empezar preparación', icono: 'cocina' },
    'En preparación': { estado: 'Listo', texto: 'Marcar listo', icono: 'check' },
    'Listo': { estado: 'Entregado', texto: 'Marcar entregado', icono: 'flecha' }
  };

  // Minutos de espera a partir de los cuales se avisa (texto + color)
  const ESPERA_AVISO = 15;
  const ESPERA_CRITICA = 30;

  const columnas = new Map([...el.tablero.querySelectorAll('.cocina-columna')].map((c) => [c.dataset.estado, {
    lista: c.querySelector('[data-lista]'), contador: c.querySelector('[data-contador]')
  }]));

  let pedidos = [];
  let desfaseReloj = 0;          // hora del servidor - hora del navegador (ms)
  let restaurante = null;        // datos del encabezado de la comanda
  let cargando = false;
  let enCurso = new Set();       // pedidos con un cambio de estado en marcha
  let ultimaCarga = null;

  /* ---------------- TIEMPOS ---------------- */

  const ahora = () => Date.now() + desfaseReloj;

  function minutosDesde(valor) {
    const t = new Date(valor).getTime();
    return Number.isNaN(t) ? 0 : Math.max(0, Math.floor((ahora() - t) / 60000));
  }

  function textoEspera(min) {
    if (min < 1) return 'hace menos de 1 min';
    if (min < 60) return `hace ${min} min`;
    const h = Math.floor(min / 60);
    return `hace ${h} h ${min % 60} min`;
  }

  /* ---------------- CARGA ---------------- */

  async function cargarRestaurante() {
    const { ok, datos } = await pedir('/configuracion');
    if (ok) restaurante = datos;
  }

  async function cargar({ manual = false } = {}) {
    if (cargando) return;
    cargando = true;
    if (manual) el.btnActualizar.dataset.cargando = '';
    try {
      const { ok, datos } = await pedir('/pedidos/cocina');
      if (!ok) throw new Error(datos.mensaje || 'No se pudieron cargar los pedidos de cocina');
      const servidor = new Date(datos.generado_en).getTime();
      if (!Number.isNaN(servidor)) desfaseReloj = servidor - Date.now();
      pedidos = datos.pedidos;
      ultimaCarga = new Date();
      pintar();
    } catch (error) {
      el.refresco.textContent = 'Sin conexión: se reintentará automáticamente';
      el.refresco.classList.add('con-error');
      if (manual || pedidos.length === 0) avisar(error.message, 'error');
      if (pedidos.length === 0) {
        for (const { lista } of columnas.values()) vaciar(lista);
        columnas.get('Pendiente').lista.append(estadoLista(error.message, { icono: 'alerta' }));
      }
    } finally {
      cargando = false;
      delete el.btnActualizar.dataset.cargando;
    }
  }

  /* ---------------- TABLERO ---------------- */

  const destino = (p) => (p.mesa_id ? `Mesa ${p.mesa_numero}` : 'Sin mesa');

  function tarjeta(p) {
    const espera = minutosDesde(p.creado_en);
    const nivel = espera >= ESPERA_CRITICA ? 'critica' : espera >= ESPERA_AVISO ? 'aviso' : '';
    const siguiente = SIGUIENTE[p.estado];
    const ocupado = enCurso.has(p.id);

    const lineas = crear('ul', { clase: 'comanda-lineas', atributos: { 'aria-label': `Productos del pedido ${p.id}` } },
      p.detalle.map((d) => crear('li', {}, [
        crear('span', { clase: 'comanda-cantidad', texto: `${d.cantidad}×` }),
        crear('span', { clase: 'comanda-producto', texto: d.producto })
      ])));

    const tiempo = crear('span', { clase: `comanda-espera${nivel ? ` espera-${nivel}` : ''}` }, [
      Restora.icono(nivel ? 'alerta' : 'reloj', 'icono-s'),
      crear('span', { texto: `${hora(p.creado_en)} · ${textoEspera(espera)}` })
    ]);

    const acciones = crear('div', { clase: 'comanda-acciones' }, [
      boton('Imprimir', 'secondary-button boton-compacto', () => imprimir(p), {
        'aria-label': `Imprimir comanda del pedido ${p.id}`, 'data-accion': `imprimir-${p.id}`
      }, 'imprimir')
    ]);
    if (siguiente) {
      const b = boton(ocupado ? 'Guardando...' : siguiente.texto, 'small-button boton-compacto', () => avanzar(p, siguiente.estado), {
        'aria-label': `${siguiente.texto}: pedido ${p.id}`, 'data-accion': `avanzar-${p.id}`
      }, siguiente.icono);
      b.disabled = ocupado;
      acciones.append(b);
    }

    return crear('article', {
      clase: `comanda-card ${claseEstado(p.estado)}${nivel ? ` espera-${nivel}` : ''}`,
      atributos: { 'data-pedido': p.id, 'aria-label': `Pedido ${p.id}, ${destino(p)}` }
    }, [
      crear('header', { clase: 'comanda-cabecera' }, [
        crear('div', {}, [
          crear('h3', { texto: `#${p.id}` }),
          crear('p', { clase: 'comanda-destino', texto: [destino(p), p.cliente].filter(Boolean).join(' · ') })
        ]),
        tiempo
      ]),
      lineas,
      p.notas ? crear('p', { clase: 'comanda-notas' }, [Restora.icono('info', 'icono-s'), crear('span', { texto: p.notas })]) : null,
      p.estado !== 'Pendiente'
        ? crear('p', { clase: 'comanda-estado-desde', texto: `${p.estado} desde las ${hora(p.estado_desde)}` })
        : null,
      acciones
    ]);
  }

  function pintar() {
    // Conservar el foco del teclado al repintar (refresco automático)
    const enfocado = document.activeElement?.dataset?.accion;

    for (const [estado, { lista, contador }] of columnas) {
      const delEstado = pedidos.filter((p) => p.estado === estado);
      contador.textContent = delEstado.length;
      vaciar(lista);
      if (delEstado.length === 0) {
        lista.append(estadoLista(estado === 'Pendiente' ? 'No hay pedidos nuevos.' : 'Ningún pedido aquí.', { icono: 'cocina' }));
      }
      for (const p of delEstado) lista.append(tarjeta(p));
    }

    if (enfocado) el.tablero.querySelector(`[data-accion="${CSS.escape(enfocado)}"]`)?.focus();
    el.refresco.classList.remove('con-error');
    el.refresco.textContent = ultimaCarga
      ? `Actualizado a las ${ultimaCarga.toLocaleTimeString('es-DO', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`
      : '';
  }

  /* ---------------- CAMBIO DE ESTADO ---------------- */

  async function avanzar(p, estado) {
    if (enCurso.has(p.id)) return;
    enCurso.add(p.id);
    pintar();
    try {
      const { ok, datos } = await enviar(`/pedidos/${p.id}/estado`, 'PATCH', { estado });
      avisar(datos.mensaje || 'No se pudo cambiar el estado del pedido', ok ? 'exito' : 'error');
    } catch (error) {
      avisar(error.message, 'error');
    } finally {
      enCurso.delete(p.id);
    }
    await cargar();
  }

  /* ---------------- COMANDA IMPRIMIBLE ---------------- */

  function comanda(p) {
    const r = restaurante || {};
    const meta = [
      ['Pedido', `#${p.id}`],
      ['Destino', destino(p)],
      p.cliente ? ['Cliente', p.cliente] : null,
      ['Hora del pedido', fechaHora(p.creado_en)],
      ['Estado', p.estado],
      ['Registrado por', p.usuario || 'No registrado']
    ].filter(Boolean);

    return crear('article', { clase: 'documento documento-ticket comanda' }, [
      crear('header', { clase: 'documento-cabecera' }, [
        crear('div', { clase: 'documento-emisor' }, [
          crear('p', { clase: 'documento-titulo', texto: 'Comanda de cocina' }),
          crear('h2', { texto: r.nombre || 'RESTORA' })
        ]),
        crear('div', { clase: 'documento-meta' }, meta.map(([k, v]) => crear('p', {}, [
          crear('span', { texto: `${k}: ` }), crear('strong', { texto: v })
        ])))
      ]),
      crear('table', { clase: 'documento-tabla' }, [
        crear('thead', {}, [crear('tr', {}, [
          crear('th', { clase: 'num', texto: 'Cant.' }), crear('th', { texto: 'Producto' })
        ])]),
        crear('tbody', {}, p.detalle.map((d) => crear('tr', {}, [
          crear('td', { clase: 'num comanda-cantidad', texto: d.cantidad }), crear('td', { texto: d.producto })
        ])))
      ]),
      crear('p', { clase: 'comanda-total-articulos', texto: `${p.articulos} artículo${p.articulos === 1 ? '' : 's'}` }),
      p.notas
        ? crear('div', { clase: 'comanda-notas-impresas' }, [crear('strong', { texto: 'Notas: ' }), crear('span', { texto: p.notas })])
        : null,
      crear('p', { clase: 'documento-aviso', texto: 'Documento interno de cocina · sin valor fiscal' }),
      crear('p', { clase: 'documento-pie', texto: `Impreso: ${fechaHora(new Date(ahora()))}` })
    ]);
  }

  function imprimir(p) {
    vaciar(el.impresion);
    el.impresion.append(comanda(p));
    window.print();
  }

  // Tras imprimir, la comanda deja de existir en la página
  window.addEventListener('afterprint', () => vaciar(el.impresion));

  /* ---------------- EVENTOS ---------------- */

  el.btnActualizar.addEventListener('click', () => cargar({ manual: true }));

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') cargar();
  });

  (async () => {
    await Promise.all([cargar(), cargarRestaurante().catch(() => {})]);
    setInterval(() => { if (document.visibilityState === 'visible') cargar(); }, INTERVALO);
    // El tiempo de espera de las tarjetas avanza aunque no haya cambios
    setInterval(() => { if (!cargando && pedidos.length > 0) pintar(); }, 60000);
  })();

})();

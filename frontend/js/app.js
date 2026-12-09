/* =========================================================
   RESTORA - MÓDULO DE MESAS
   Endpoints (sin cambios):
     GET    /api/mesas              listado con reservas de hoy y alertas
     POST   /api/mesas              crear (Administrador)
     PUT    /api/mesas/:id          editar (Administrador)
     DELETE /api/mesas/:id          eliminar (Administrador)
     PATCH  /api/mesas/:id/estado   estado físico (cualquier usuario)

   La tarjeta muestra por separado:
   - el estado FÍSICO de la mesa (lo cambia el personal);
   - las reservas de hoy calculadas por el backend.
   "Reservada" es solo una indicación visual: mesa libre ahora con
   una reserva en curso o a punto de llegar (alerta del backend).
   El contenido escrito por usuarios se inserta con textContent.
========================================================= */

(() => {
  const { pedir, enviar, crear, boton, confirmar, estadoLista, crearAvisador, vaciar } = Restora;
  const $ = (id) => document.getElementById(id);

  const el = {
    lista: $('listaMesas'), aviso: $('avisoMesas'), filtros: $('filtrosMesas'),
    btnNueva: $('btnNuevaMesa'), modal: $('formularioMesa'), form: $('formMesa'),
    titulo: $('tituloFormMesa'), subtitulo: $('subtituloFormMesa'), btnCancelar: $('btnCancelarMesa'),
    btnGuardar: $('btnGuardarMesa'), error: $('errorFormMesa'),
    numero: $('numeroMesa'), capacidad: $('capacidadMesa'), estado: $('estadoMesa')
  };
  if (!el.lista) return;

  const avisar = crearAvisador(el.aviso);
  let mesas = [];
  let filtro = 'todas';
  let mesaEditandoId = null;

  const SITUACIONES_RESERVA = { en_curso: 'en curso', proxima: 'próxima', mas_tarde: '' };

  function textoAlertaMesa(alerta) {
    const quien = `${alerta.cliente} (${alerta.hora}–${alerta.hora_fin})`;
    if (alerta.tipo === 'en_curso') {
      return alerta.conflicto
        ? `Ocupada con reserva en curso de ${quien}. Verifique que sea ese cliente.`
        : `Reserva en curso de ${quien}. Guarde la mesa para ese cliente.`;
    }
    const cuando = alerta.minutos_para_inicio === 0 ? 'ahora' : `en ${alerta.minutos_para_inicio} min`;
    return alerta.conflicto
      ? `Conflicto: la mesa está ocupada y ${alerta.cliente} llega a las ${alerta.hora} (${cuando}).`
      : `Reserva ${cuando}: ${quien}. No asignar a clientes sin reserva.`;
  }

  // Situación visual de la mesa
  const situacion = (m) => (m.estado === 'Ocupada' ? 'ocupadas' : m.alerta ? 'reservadas' : 'disponibles');

  /* ---------- Tarjeta ---------- */

  function crearTarjetaMesa(mesa) {
    const vista = situacion(mesa);
    const clase = { disponibles: 'available', ocupadas: 'occupied', reservadas: 'reserved' }[vista];
    const tarjeta = crear('article', { clase: `table-card ${clase}${mesa.alerta ? ' has-alert' : ''}` });

    const estados = crear('div', { clase: 'mesa-estados' }, [
      crear('div', { clase: 'mesa-estado-fisico' }, [
        crear('small', { clase: 'mesa-etiqueta solo-lectores', texto: 'Ahora' }),
        crear('span', { texto: mesa.estado })
      ]),
      vista === 'reservadas' ? crear('span', { clase: 'tag tag-ambar insignia-punto', texto: 'Reservada' }) : null
    ]);

    tarjeta.append(crear('div', { clase: 'mesa-cabecera' }, [
      crear('div', { clase: 'mesa-identidad' }, [
        crear('span', { clase: 'mesa-numero', texto: mesa.numero, atributos: { 'aria-hidden': 'true' } }),
        crear('div', {}, [
          crear('h3', { texto: `Mesa ${mesa.numero}` }),
          // "Capacidad: " solo para lectores de pantalla: la tarjeta muestra el icono
          crear('p', { clase: 'mesa-capacidad', atributos: { title: `Capacidad: ${mesa.capacidad} personas` } }, [
            Restora.icono('usuarios', 'icono-s'),
            crear('span', {}, [crear('span', { clase: 'solo-lectores', texto: 'Capacidad: ' }), document.createTextNode(`${mesa.capacidad} personas`)])
          ])
        ])
      ]),
      estados
    ]));

    // Reservas del día
    const reservas = Array.isArray(mesa.reservas_hoy) ? mesa.reservas_hoy : [];
    const bloque = crear('div', { clase: 'mesa-reservas' }, [crear('small', { clase: 'mesa-etiqueta', texto: 'Reservas de hoy' })]);
    if (reservas.length === 0) {
      bloque.append(crear('div', { clase: 'mesa-sin-reservas', texto: 'Sin reservas pendientes hoy' }));
    } else {
      const lista = crear('ul', { clase: 'mesa-lista-reservas' });
      for (const r of reservas) {
        const item = crear('li', { clase: `situacion-${r.situacion}` }, [crear('strong', { texto: `${r.hora}–${r.hora_fin}` })]);
        item.append(document.createTextNode(` · ${r.cliente} · ${r.personas} pers. · ${r.estado}`));
        const texto = SITUACIONES_RESERVA[r.situacion];
        if (texto) item.append(crear('em', { clase: 'mesa-situacion', texto: ` (${texto})` }));
        lista.append(item);
      }
      bloque.append(lista);
    }
    tarjeta.append(bloque);

    if (mesa.alerta) {
      tarjeta.append(crear('div', {
        clase: `mesa-alerta ${mesa.alerta.conflicto ? 'alerta-conflicto' : 'alerta-aviso'}`,
        texto: textoAlertaMesa(mesa.alerta),
        atributos: { role: 'status' }
      }));
    }

    // Acciones: estado físico (todos) · editar y eliminar (Administrador)
    const ocupada = mesa.estado === 'Ocupada';
    const btnEstado = boton(ocupada ? 'Marcar disponible' : 'Marcar ocupada',
      `${ocupada ? 'secondary-button' : 'small-button'} boton-compacto accion-estado`,
      () => cambiarEstadoFisico(mesa, ocupada ? 'Disponible' : 'Ocupada', btnEstado), {}, ocupada ? 'check' : 'persona');

    tarjeta.append(crear('div', { clase: 'table-actions' }, [
      btnEstado,
      boton('Editar', 'edit-button solo-admin', () => abrirEdicion(mesa), {}, 'editar'),
      boton('Eliminar', 'delete-button solo-admin', () => eliminarMesa(mesa), { 'aria-label': `Eliminar mesa ${mesa.numero}` }, 'eliminar')
    ]));

    return tarjeta;
  }

  /* ---------- Listado y filtros ---------- */

  function pintar() {
    const conteo = { todas: mesas.length, disponibles: 0, ocupadas: 0, reservadas: 0 };
    for (const m of mesas) conteo[situacion(m)] += 1;
    el.filtros.querySelectorAll('[data-contador]').forEach((n) => { n.textContent = conteo[n.dataset.contador]; });

    vaciar(el.lista);
    if (mesas.length === 0) {
      el.lista.append(estadoLista('No existen mesas registradas.', { icono: 'mesa' }));
      return;
    }
    const visibles = filtro === 'todas' ? mesas : mesas.filter((m) => situacion(m) === filtro);
    if (visibles.length === 0) {
      el.lista.append(estadoLista('No hay mesas en este estado.', { icono: 'mesa' }));
      return;
    }
    visibles.forEach((m) => el.lista.append(crearTarjetaMesa(m)));
  }

  async function cargarMesas() {
    try {
      const { ok, datos } = await pedir('/mesas');
      if (!ok) throw new Error(datos.mensaje || 'No se pudieron obtener las mesas');
      mesas = datos;
      pintar();
    } catch (error) {
      vaciar(el.lista);
      el.lista.append(estadoLista(`No fue posible cargar las mesas. ${error.message}`, { icono: 'alerta' }));
    }
  }

  el.filtros.addEventListener('click', (e) => {
    const b = e.target.closest('[data-filtro]');
    if (!b) return;
    filtro = b.dataset.filtro;
    el.filtros.querySelectorAll('[data-filtro]').forEach((x) => {
      x.classList.toggle('activo', x === b);
      x.setAttribute('aria-pressed', String(x === b));
    });
    pintar();
  });

  /* ---------- Estado físico ---------- */

  async function cambiarEstadoFisico(mesa, estado, btn) {
    btn.disabled = true;
    try {
      const { ok, datos } = await enviar(`/mesas/${mesa.id}/estado`, 'PATCH', { estado });
      if (ok) avisar(`Mesa ${mesa.numero}: ${estado.toLowerCase()}`);
      else avisar(datos.mensaje || 'No se pudo cambiar el estado de la mesa', 'error');
      await cargarMesas();
    } catch (error) {
      avisar(error.message, 'error');
      btn.disabled = false;
    }
  }

  /* ---------- Formulario (modal) ---------- */

  function abrirFormulario() {
    el.error.classList.add('hidden');
    el.modal.classList.remove('hidden');
  }

  el.btnNueva.addEventListener('click', () => {
    mesaEditandoId = null;
    el.form.reset();
    el.titulo.textContent = 'Registrar nueva mesa';
    el.subtitulo.textContent = 'Número, capacidad y estado actual';
    el.btnGuardar.textContent = 'Guardar mesa';
    abrirFormulario();
  });

  function abrirEdicion(mesa) {
    mesaEditandoId = mesa.id;
    el.form.reset();
    el.numero.value = mesa.numero;
    el.capacidad.value = mesa.capacidad;
    el.estado.value = mesa.estado;
    el.titulo.textContent = `Editar mesa ${mesa.numero}`;
    el.subtitulo.textContent = 'Los cambios se aplican de inmediato';
    el.btnGuardar.textContent = 'Guardar cambios';
    abrirFormulario();
  }

  el.btnCancelar.addEventListener('click', () => {
    mesaEditandoId = null;
    el.form.reset();
    el.modal.classList.add('hidden');
  });

  el.form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const datosMesa = {
      numero: parseInt(el.numero.value, 10),
      capacidad: parseInt(el.capacidad.value, 10),
      estado: el.estado.value
    };
    const editando = mesaEditandoId !== null;
    el.btnGuardar.disabled = true;
    try {
      const { ok, datos } = editando
        ? await enviar(`/mesas/${mesaEditandoId}`, 'PUT', datosMesa)
        : await enviar('/mesas', 'POST', datosMesa);
      if (!ok) {
        el.error.textContent = datos.mensaje || 'No se pudo guardar la mesa';
        el.error.classList.remove('hidden');
        return;
      }
      avisar(editando ? 'Mesa actualizada correctamente' : 'Mesa creada correctamente');
      mesaEditandoId = null;
      el.form.reset();
      el.modal.classList.add('hidden');
      await cargarMesas();
    } catch (error) {
      el.error.textContent = error.message;
      el.error.classList.remove('hidden');
    } finally {
      el.btnGuardar.disabled = false;
    }
  });

  /* ---------- Eliminar ---------- */

  async function eliminarMesa(mesa) {
    const aceptado = await confirmar({
      titulo: `¿Eliminar la Mesa ${mesa.numero}?`,
      mensaje: 'Esta acción no se puede deshacer. No es posible eliminar mesas con reservas o pedidos.',
      aceptar: 'Eliminar mesa',
      peligro: true
    });
    if (!aceptado) return;
    try {
      const { ok, datos } = await pedir(`/mesas/${mesa.id}`, { method: 'DELETE' });
      avisar(ok ? 'Mesa eliminada correctamente' : (datos.mensaje || 'No se pudo eliminar la mesa'), ok ? 'exito' : 'error');
      if (ok) await cargarMesas();
    } catch (error) {
      avisar(error.message, 'error');
    }
  }

  /* ---------- Inicio ---------- */

  cargarMesas();
  // Las alertas dependen de la hora: refrescar cada minuto
  setInterval(cargarMesas, 60000);
})();

/* =========================================================
   RESTORA - MÓDULO DE RESERVAS (frontend)

   - Todos los datos vienen de la API (persisten en MariaDB).
   - Las reglas (horario, duración, estados, transiciones) se
     leen de GET /api/reservas/configuracion: el backend es la
     única fuente de verdad y vuelve a validar todo.
   - El contenido escrito por usuarios se inserta siempre con
     textContent (nunca innerHTML) para evitar XSS.
========================================================= */

(() => {

  const API_RESERVAS = '/api/reservas';

  const $ = (id) => document.getElementById(id);

  const el = {
    lista: $('listaReservas'),
    resumen: $('resumenReservas'),
    aviso: $('avisoReservas'),
    descripcionHorario: $('descripcionHorario'),

    btnNueva: $('btnNuevaReserva'),
    seccionFormulario: $('formularioReserva'),
    tituloFormulario: $('tituloFormularioReserva'),
    form: $('formReserva'),
    btnGuardar: $('btnGuardarReserva'),
    btnCancelar: $('btnCancelarReserva'),
    errorFormulario: $('errorFormularioReserva'),
    grupoEstado: $('grupoEstadoReserva'),
    ayudaHora: $('ayudaHora'),
    ayudaMesa: $('ayudaMesa'),

    cliente: $('clienteReserva'),
    telefono: $('telefonoReserva'),
    personas: $('personasReserva'),
    fecha: $('fechaReserva'),
    hora: $('horaReserva'),
    estado: $('estadoReserva'),
    mesa: $('mesaReserva'),
    notas: $('notasReserva'),

    seccionDetalle: $('detalleReserva'),
    contenidoDetalle: $('contenidoDetalle'),
    accionesDetalle: $('accionesDetalle'),
    btnCerrarDetalle: $('btnCerrarDetalle'),

    advertenciaDuplicado: $('advertenciaDuplicado'),
    mensajeDuplicado: $('mensajeDuplicado'),
    listaDuplicados: $('listaDuplicados'),
    btnConfirmarDuplicado: $('btnConfirmarDuplicado'),
    btnDescartarDuplicado: $('btnDescartarDuplicado'),

    panelPorCerrar: $('panelPorCerrar'),
    resumenPorCerrar: $('resumenPorCerrar'),
    btnVerPorCerrar: $('btnVerPorCerrar'),
    listaPorCerrar: $('listaPorCerrar'),

    filtroFecha: $('filtroFecha'),
    filtroEstado: $('filtroEstado'),
    filtroTexto: $('filtroTexto'),
    filtroAnteriores: $('filtroAnteriores'),
    btnLimpiarFiltros: $('btnLimpiarFiltros')
  };

  // Si la página no es la de reservas, no hacer nada
  if (!el.lista || !el.form) return;

  // Campo de la API -> input del formulario
  const CAMPOS = {
    cliente: el.cliente,
    telefono: el.telefono,
    personas: el.personas,
    fecha: el.fecha,
    hora: el.hora,
    estado: el.estado,
    mesa_id: el.mesa,
    notas: el.notas
  };

  let config = null;
  let reservaEditando = null;   // reserva original al editar, null al crear
  let detalleAbiertoId = null;
  let consultaMesasId = 0;      // descarta respuestas de disponibilidad viejas
  let temporizadorMesas = null;
  let temporizadorBusqueda = null;
  let temporizadorAviso = null;

  // Datos pendientes de confirmar tras una advertencia de duplicado.
  // Se descartan si el usuario cambia cualquier campo del formulario.
  let envioPorConfirmar = null;


  /* =========================================================
     UTILIDADES
  ========================================================= */

  async function pedir(url, opciones = {}) {
    let respuesta;
    try {
      respuesta = await fetch(url, {
        ...opciones,
        headers: opciones.body ? { 'Content-Type': 'application/json' } : undefined
      });
    } catch (error) {
      throw new Error('No se pudo conectar con el servidor. Verifique que el backend esté en ejecución.');
    }

    let datos = null;
    try {
      datos = await respuesta.json();
    } catch {
      datos = null;
    }

    return { ok: respuesta.ok, status: respuesta.status, datos: datos || {} };
  }

  // Crea un elemento con texto seguro e hijos opcionales
  function crear(etiqueta, { clase, texto, atributos } = {}, hijos = []) {
    const nodo = document.createElement(etiqueta);
    if (clase) nodo.className = clase;
    if (texto !== undefined && texto !== null) nodo.textContent = String(texto);
    if (atributos) {
      for (const [nombre, valor] of Object.entries(atributos)) nodo.setAttribute(nombre, valor);
    }
    for (const hijo of hijos) if (hijo) nodo.appendChild(hijo);
    return nodo;
  }

  function claseEstado(estado) {
    return 'estado-' + estado.toLowerCase()
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/\s+/g, '-');
  }

  const dos = (n) => String(n).padStart(2, '0');

  function fechaTextoLocal(fecha = new Date()) {
    return `${fecha.getFullYear()}-${dos(fecha.getMonth() + 1)}-${dos(fecha.getDate())}`;
  }

  function horaTextoLocal(fecha = new Date()) {
    return `${dos(fecha.getHours())}:${dos(fecha.getMinutes())}`;
  }

  function sumarDias(fechaTexto, dias) {
    const [a, m, d] = fechaTexto.split('-').map(Number);
    return fechaTextoLocal(new Date(a, m - 1, d + dias));
  }

  function aMinutos(hora) {
    const [h, m] = hora.split(':').map(Number);
    return h * 60 + m;
  }

  function esFechaValida(texto) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(texto)) return false;
    const [a, m, d] = texto.split('-').map(Number);
    const f = new Date(a, m - 1, d);
    return f.getFullYear() === a && f.getMonth() === m - 1 && f.getDate() === d;
  }

  // 'YYYY-MM-DD' -> 'lun, 14 dic 2026' (sin conversiones de zona horaria)
  function formatearFecha(fechaTexto) {
    const [a, m, d] = fechaTexto.split('-').map(Number);
    return new Date(a, m - 1, d).toLocaleDateString('es-DO', {
      weekday: 'short', day: 'numeric', month: 'short', year: 'numeric'
    });
  }

  function formatearFechaHora(valor) {
    if (!valor) return '—';
    const fecha = new Date(valor);
    return isNaN(fecha) ? '—' : fecha.toLocaleString('es-DO', { dateStyle: 'medium', timeStyle: 'short' });
  }

  function mostrarAviso(mensaje, tipo = 'exito') {
    clearTimeout(temporizadorAviso);
    el.aviso.textContent = mensaje;
    el.aviso.className = `aviso aviso-${tipo}`;
    temporizadorAviso = setTimeout(() => el.aviso.classList.add('hidden'), tipo === 'error' ? 7000 : 4000);
  }


  /* =========================================================
     CONFIGURACIÓN
  ========================================================= */

  async function cargarConfiguracion() {
    const { ok, datos } = await pedir(`${API_RESERVAS}/configuracion`);
    if (!ok) throw new Error(datos.mensaje || 'No se pudo cargar la configuración de reservas');

    config = datos;

    el.descripcionHorario.textContent =
      `Horario de reservas: ${config.hora_apertura} a ${config.ultima_hora_inicio} · ` +
      `cada reserva ocupa la mesa ${config.duracion_minutos} minutos`;

    el.ayudaHora.textContent = `Entre ${config.hora_apertura} y ${config.ultima_hora_inicio}`;
    el.hora.min = config.hora_apertura;
    el.hora.max = config.ultima_hora_inicio;
    el.personas.max = config.personas_maximo;

    // Opciones del filtro de estado
    for (const estado of config.estados) {
      el.filtroEstado.appendChild(crear('option', { texto: estado, atributos: { value: estado } }));
    }

    // Estados permitidos al crear
    el.estado.replaceChildren(
      ...config.estados_iniciales.map((estado) => crear('option', { texto: estado, atributos: { value: estado } }))
    );
  }

  function hoy() {
    // Se usa la fecha del navegador; el servidor vuelve a validar con la suya
    return fechaTextoLocal();
  }


  /* =========================================================
     LISTADO
  ========================================================= */

  function construirConsulta() {
    const parametros = new URLSearchParams();

    if (el.filtroFecha.value) {
      parametros.set('fecha', el.filtroFecha.value);
    } else if (!el.filtroAnteriores.checked) {
      parametros.set('desde', hoy());
    }

    if (el.filtroEstado.value) parametros.set('estado', el.filtroEstado.value);
    if (el.filtroTexto.value.trim()) parametros.set('q', el.filtroTexto.value.trim());

    return parametros.toString();
  }

  async function cargarReservas() {
    try {
      const consulta = construirConsulta();
      const { ok, datos } = await pedir(`${API_RESERVAS}${consulta ? '?' + consulta : ''}`);

      if (!ok) throw new Error(datos.mensaje || 'No fue posible obtener las reservas');

      renderizarLista(datos);

    } catch (error) {
      el.lista.replaceChildren(Restora.estadoLista(error.message, { icono: 'alerta' }));
      el.resumen.textContent = '';
    }
  }

  function renderizarLista(reservas) {
    const filtrando = el.filtroFecha.value || el.filtroEstado.value || el.filtroTexto.value.trim();

    el.resumen.textContent = reservas.length === 1
      ? '1 reserva'
      : `${reservas.length} reservas`;

    if (!el.filtroFecha.value && !el.filtroAnteriores.checked) {
      el.resumen.textContent += ' desde hoy';
    }

    if (reservas.length === 0) {
      el.lista.replaceChildren(Restora.estadoLista(
        filtrando ? 'No hay reservas que coincidan con los filtros.' : 'No existen reservas registradas.',
        { icono: filtrando ? 'buscar' : 'calendario' }
      ));
      return;
    }

    el.lista.replaceChildren(...reservas.map(crearTarjeta));
  }

  function crearTarjeta(reserva) {
    const tarjeta = crear('article', { clase: `reservation-card ${claseEstado(reserva.estado)}` });
    const [a, m, d] = reserva.fecha.split('-').map(Number);
    const mes = new Date(a, m - 1, d).toLocaleDateString('es-DO', { month: 'short' }).replace('.', '');

    tarjeta.appendChild(crear('div', { clase: 'reservation-header' }, [
      crear('div', { clase: 'fecha-bloque', atributos: { 'aria-hidden': 'true' } }, [
        crear('strong', { texto: d }), crear('small', { texto: mes })
      ]),
      crear('div', {}, [
        crear('h3', { texto: reserva.cliente }),
        crear('p', {}, [Restora.icono('telefono', 'icono-s'), crear('span', { texto: reserva.telefono })])
      ]),
      crear('span', { clase: `reservation-status ${claseEstado(reserva.estado)}`, texto: reserva.estado })
    ]));

    const info = crear('div', { clase: 'reservation-info' });
    const fila = (icono, etiqueta, valor) => crear('p', {}, [
      Restora.icono(icono, 'icono-s'),
      crear('span', { clase: 'solo-lectores', texto: `${etiqueta}: ` }),
      crear('span', { texto: valor })
    ]);

    info.appendChild(fila('calendario', 'Fecha', formatearFecha(reserva.fecha)));
    info.appendChild(fila('reloj', 'Horario', `${reserva.hora} – ${reserva.hora_fin}`));
    info.appendChild(fila('usuarios', 'Personas', reserva.personas === 1 ? '1 persona' : `${reserva.personas} personas`));
    info.appendChild(fila('mesa', 'Mesa', `Mesa ${reserva.mesa_numero} · cap. ${reserva.mesa_capacidad}`));
    if (reserva.notas) info.appendChild(crear('p', { clase: 'reservation-notes', texto: reserva.notas }));
    if (reserva.por_cerrar) {
      info.appendChild(crear('p', {
        clase: 'tag-por-cerrar',
        texto: 'Por cerrar: el horario terminó y sigue ' + reserva.estado.toLowerCase()
      }));
    }
    tarjeta.appendChild(info);

    const acciones = crear('div', { clase: 'table-actions' });
    acciones.appendChild(Restora.boton('Ver detalle', 'secondary-button boton-compacto', () => mostrarDetalle(reserva.id), {}, 'ver'));
    if (reserva.editable) {
      acciones.appendChild(Restora.boton('Editar', 'edit-button', () => abrirEdicion(reserva.id), {}, 'editar'));
    }
    if (reserva.eliminable) {
      acciones.appendChild(Restora.boton('Eliminar', 'delete-button solo-admin', () => eliminarReserva(reserva), {}, 'eliminar'));
    }

    tarjeta.appendChild(acciones);
    return tarjeta;
  }


  /* =========================================================
     FORMULARIO: ABRIR / CERRAR
  ========================================================= */

  function ocultarAdvertenciaDuplicado() {
    envioPorConfirmar = null;
    el.advertenciaDuplicado.classList.add('hidden');
    el.listaDuplicados.replaceChildren();
    el.btnConfirmarDuplicado.disabled = false;
    el.btnDescartarDuplicado.disabled = false;
  }

  function limpiarErrores() {
    ocultarAdvertenciaDuplicado();
    el.form.querySelectorAll('.field-error').forEach((nodo) => { nodo.textContent = ''; });
    Object.values(CAMPOS).forEach((input) => {
      input.classList.remove('input-error');
      input.removeAttribute('aria-invalid');
    });
    el.errorFormulario.classList.add('hidden');
    el.errorFormulario.textContent = '';
  }

  function mostrarErrores(errores) {
    let primero = null;

    for (const [campo, mensaje] of Object.entries(errores)) {
      const input = CAMPOS[campo];
      const destino = el.form.querySelector(`[data-error-de="${campo}"]`);

      if (destino) destino.textContent = mensaje;
      if (input) {
        input.classList.add('input-error');
        input.setAttribute('aria-invalid', 'true');
        if (!primero) primero = input;
      }
    }

    if (primero) primero.focus();
  }

  function mostrarErrorFormulario(mensaje) {
    el.errorFormulario.textContent = mensaje;
    el.errorFormulario.classList.remove('hidden');
  }

  function ajustarLimitesFecha() {
    el.fecha.min = hoy();
    el.fecha.max = sumarDias(hoy(), config.dias_maximos_anticipacion);
  }

  function reiniciarSelectorMesa(texto = 'Indique fecha, hora y personas') {
    el.mesa.replaceChildren(crear('option', { texto, atributos: { value: '' } }));
    el.mesa.disabled = true;
    el.ayudaMesa.textContent = '';
  }

  function abrirNueva() {
    if (!config) return;
    cerrarDetalle();
    reservaEditando = null;

    el.form.reset();
    limpiarErrores();
    ajustarLimitesFecha();
    reiniciarSelectorMesa();

    el.tituloFormulario.textContent = 'Registrar reserva';
    el.grupoEstado.classList.remove('hidden');
    el.btnGuardar.textContent = 'Guardar reserva';
    el.seccionFormulario.classList.remove('hidden');
    el.cliente.focus();
  }

  async function abrirEdicion(id) {
    if (!config) return;

    const { ok, datos } = await pedir(`${API_RESERVAS}/${id}`);
    if (!ok) {
      mostrarAviso(datos.mensaje || 'No se pudo cargar la reserva', 'error');
      return cargarReservas();
    }
    if (!datos.editable) {
      mostrarAviso(`Una reserva ${datos.estado.toLowerCase()} no se puede editar`, 'error');
      return cargarReservas();
    }

    cerrarDetalle();
    reservaEditando = datos;

    el.form.reset();
    limpiarErrores();
    ajustarLimitesFecha();

    // Permitir conservar una fecha ya pasada si no se cambia
    if (datos.fecha < el.fecha.min) el.fecha.min = datos.fecha;

    el.cliente.value = datos.cliente;
    el.telefono.value = datos.telefono;
    el.personas.value = datos.personas;
    el.fecha.value = datos.fecha;
    el.hora.value = datos.hora;
    el.notas.value = datos.notas || '';

    el.tituloFormulario.textContent = `Editar reserva #${datos.id} (${datos.estado})`;
    el.grupoEstado.classList.add('hidden');   // el estado se cambia desde el detalle
    el.btnGuardar.textContent = 'Guardar cambios';
    el.seccionFormulario.classList.remove('hidden');

    await actualizarMesasDisponibles(datos.mesa_id);
    el.cliente.focus();
  }

  function cerrarFormulario() {
    reservaEditando = null;
    el.form.reset();
    limpiarErrores();
    reiniciarSelectorMesa();
    el.seccionFormulario.classList.add('hidden');
  }


  /* =========================================================
     MESAS DISPONIBLES (según fecha, hora y personas)
  ========================================================= */

  function programarActualizacionMesas() {
    clearTimeout(temporizadorMesas);
    temporizadorMesas = setTimeout(() => actualizarMesasDisponibles(), 250);
  }

  async function actualizarMesasDisponibles(mesaPreferida = null) {
    const fecha = el.fecha.value;
    const hora = el.hora.value;
    const personas = el.personas.value;
    const seleccionPrevia = mesaPreferida !== null ? String(mesaPreferida) : el.mesa.value;

    if (!fecha || !hora) {
      reiniciarSelectorMesa();
      return;
    }

    const parametros = new URLSearchParams({ fecha, hora });
    if (personas) parametros.set('personas', personas);
    if (reservaEditando) parametros.set('excluir', reservaEditando.id);

    const idConsulta = ++consultaMesasId;
    el.ayudaMesa.textContent = 'Consultando disponibilidad...';

    let respuesta;
    try {
      respuesta = await pedir(`${API_RESERVAS}/disponibilidad?${parametros}`);
    } catch (error) {
      if (idConsulta !== consultaMesasId) return;
      reiniciarSelectorMesa('Sin conexión con el servidor');
      el.ayudaMesa.textContent = error.message;
      return;
    }

    if (idConsulta !== consultaMesasId) return;   // llegó una consulta más nueva

    const { ok, datos } = respuesta;

    if (!ok) {
      const mensaje = Object.values(datos.errores || {})[0] || datos.mensaje;
      reiniciarSelectorMesa('Revise la fecha y la hora');
      el.ayudaMesa.textContent = mensaje || '';
      return;
    }

    const esHoy = fecha === hoy();
    const opciones = [crear('option', { texto: 'Seleccione una mesa', atributos: { value: '' } })];
    let libres = 0;
    let previaSigueLibre = false;

    for (const mesa of datos.mesas) {
      let texto = `Mesa ${mesa.numero} · ${mesa.capacidad} personas`;
      if (!mesa.disponible) texto += ` — ${mesa.motivo}`;
      else if (esHoy && mesa.estado_fisico === 'Ocupada') texto += ' · ocupada en este momento';

      const opcion = crear('option', { texto, atributos: { value: String(mesa.id) } });
      opcion.dataset.capacidad = mesa.capacidad;
      opcion.dataset.numero = mesa.numero;

      if (!mesa.disponible) {
        opcion.disabled = true;
      } else {
        libres += 1;
        if (String(mesa.id) === seleccionPrevia) previaSigueLibre = true;
      }

      opciones.push(opcion);
    }

    el.mesa.replaceChildren(...opciones);
    el.mesa.disabled = false;
    el.mesa.value = previaSigueLibre ? seleccionPrevia : '';

    if (libres === 0) {
      el.ayudaMesa.textContent = 'No hay mesas libres para ese horario y cantidad de personas.';
    } else {
      el.ayudaMesa.textContent =
        `${libres} mesa(s) libre(s). La reserva ocupará la mesa de ${datos.hora} a ${datos.hora_fin}.`;
      if (seleccionPrevia && !previaSigueLibre) {
        el.ayudaMesa.textContent += ' La mesa elegida antes ya no está disponible.';
      }
    }
  }


  /* =========================================================
     VALIDACIÓN EN EL NAVEGADOR
     (Mismas reglas que el backend; el backend decide.)
  ========================================================= */

  function validarFormulario() {
    const errores = {};

    const cliente = el.cliente.value.trim().replace(/\s+/g, ' ');
    if (!cliente) errores.cliente = 'El nombre del cliente es obligatorio';
    else if (cliente.length < 2) errores.cliente = 'El nombre debe tener al menos 2 caracteres';
    else if (cliente.length > 100) errores.cliente = 'El nombre no puede superar 100 caracteres';

    const telefono = el.telefono.value.trim();
    const digitos = telefono.replace(/\D/g, '').length;
    if (!telefono) errores.telefono = 'El teléfono es obligatorio';
    else if (!/^[0-9+\-\s().]+$/.test(telefono)) errores.telefono = 'Solo números, espacios, +, -, ( ) y puntos';
    else if (digitos < 7 || digitos > 15) errores.telefono = 'Debe tener entre 7 y 15 dígitos';

    const personasTexto = el.personas.value;
    const personas = Number(personasTexto);
    if (personasTexto === '' || !Number.isInteger(personas)) errores.personas = 'Indique un número entero de personas';
    else if (personas < 1) errores.personas = 'Debe haber al menos 1 persona';
    else if (personas > config.personas_maximo) errores.personas = `Máximo ${config.personas_maximo} personas`;

    const fecha = el.fecha.value;
    const hora = el.hora.value;

    if (!fecha) errores.fecha = 'La fecha es obligatoria';
    else if (!esFechaValida(fecha)) errores.fecha = 'La fecha no es válida';

    if (!hora) errores.hora = 'La hora es obligatoria';
    else if (aMinutos(hora) < aMinutos(config.hora_apertura) || aMinutos(hora) > aMinutos(config.ultima_hora_inicio)) {
      errores.hora = `La hora debe estar entre ${config.hora_apertura} y ${config.ultima_hora_inicio}`;
    }

    if (!errores.fecha && !errores.hora) {
      const seMovio = !reservaEditando ||
        reservaEditando.fecha !== fecha || reservaEditando.hora !== hora;

      if (seMovio) {
        const ahoraFecha = hoy();
        const ahoraHora = horaTextoLocal();
        if (fecha < ahoraFecha || (fecha === ahoraFecha && aMinutos(hora) <= aMinutos(ahoraHora))) {
          errores.fecha = 'La reserva debe ser para una fecha y hora futuras';
        } else if (fecha > sumarDias(ahoraFecha, config.dias_maximos_anticipacion)) {
          errores.fecha = `Máximo ${config.dias_maximos_anticipacion} días de anticipación`;
        }
      }
    }

    if (!el.mesa.value) {
      errores.mesa_id = 'Seleccione una mesa disponible';
    } else if (!errores.personas) {
      const opcion = el.mesa.selectedOptions[0];
      const capacidad = Number(opcion.dataset.capacidad);
      if (personas > capacidad) {
        errores.personas = `La Mesa ${opcion.dataset.numero} tiene capacidad para ${capacidad} personas`;
      }
    }

    if (el.notas.value.trim().length > 255) errores.notas = 'Máximo 255 caracteres';

    return errores;
  }

  function datosDelFormulario() {
    const datos = {
      cliente: el.cliente.value.trim(),
      telefono: el.telefono.value.trim(),
      personas: Number(el.personas.value),
      fecha: el.fecha.value,
      hora: el.hora.value,
      mesa_id: Number(el.mesa.value),
      notas: el.notas.value.trim()
    };
    if (!reservaEditando) datos.estado = el.estado.value;
    return datos;
  }


  /* =========================================================
     GUARDAR (crear o editar)
  ========================================================= */

  async function guardarReserva(evento) {
    evento.preventDefault();
    limpiarErrores();

    const errores = validarFormulario();
    if (Object.keys(errores).length > 0) {
      mostrarErrores(errores);
      return;
    }

    await enviarReserva(datosDelFormulario());
  }

  /*
    Envía la reserva (crear o editar). Si el backend advierte de un
    posible duplicado, muestra los datos de la reserva existente y
    guarda el envío para que el empleado lo confirme o lo descarte.
  */
  async function enviarReserva(datosEnvio) {
    const editando = reservaEditando !== null;
    const url = editando ? `${API_RESERVAS}/${reservaEditando.id}` : API_RESERVAS;

    el.btnGuardar.disabled = true;

    try {
      const { ok, status, datos } = await pedir(url, {
        method: editando ? 'PUT' : 'POST',
        body: JSON.stringify(datosEnvio)
      });

      if (!ok) {
        if (status === 409 && datos.codigo === 'posible_duplicado') {
          mostrarAdvertenciaDuplicado(datos, datosEnvio);
          return;
        }

        ocultarAdvertenciaDuplicado();
        if (datos.errores) mostrarErrores(datos.errores);
        mostrarErrorFormulario(datos.mensaje || 'No se pudo guardar la reserva');

        // Otro usuario pudo ocupar la mesa: refrescar opciones
        if (status === 409 || status === 404) await actualizarMesasDisponibles();
        return;
      }

      mostrarAviso(editando
        ? `Reserva de ${datos.reserva.cliente} actualizada`
        : `Reserva de ${datos.reserva.cliente} registrada: ${formatearFecha(datos.reserva.fecha)}, ` +
          `${datos.reserva.hora} – ${datos.reserva.hora_fin}, Mesa ${datos.reserva.mesa_numero}`);

      cerrarFormulario();
      await Promise.all([cargarReservas(), cargarPorCerrar()]);

    } catch (error) {
      ocultarAdvertenciaDuplicado();
      mostrarErrorFormulario(error.message);

    } finally {
      el.btnGuardar.disabled = false;
    }
  }

  function mostrarAdvertenciaDuplicado(respuesta, datosEnvio) {
    const duplicados = respuesta.duplicados || [];

    // La confirmación incluirá exactamente las reservas mostradas
    envioPorConfirmar = {
      ...datosEnvio,
      confirmar_duplicados: duplicados.map((d) => d.id)
    };

    el.mensajeDuplicado.textContent = duplicados.length === 1
      ? 'Este teléfono ya tiene una reserva que se solapa con la nueva:'
      : `Este teléfono ya tiene ${duplicados.length} reservas que se solapan con la nueva:`;

    el.listaDuplicados.replaceChildren(...duplicados.map((d) => crear('li', {}, [
      crear('strong', { texto: d.cliente }),
      document.createTextNode(
        ` · ${d.telefono} · ${formatearFecha(d.fecha)}, ${d.hora}–${d.hora_fin} · ` +
        `Mesa ${d.mesa_numero} · ${d.personas} personas · ${d.estado}`
      )
    ])));

    el.btnConfirmarDuplicado.disabled = false;
    el.btnDescartarDuplicado.disabled = false;
    el.advertenciaDuplicado.classList.remove('hidden');
    el.btnConfirmarDuplicado.focus();
  }

  async function confirmarDuplicado() {
    if (!envioPorConfirmar) return;

    // Se desactivan al instante: un doble clic no envía dos veces
    el.btnConfirmarDuplicado.disabled = true;
    el.btnDescartarDuplicado.disabled = true;

    const datosEnvio = envioPorConfirmar;
    envioPorConfirmar = null;

    await enviarReserva(datosEnvio);
  }

  function descartarDuplicado() {
    ocultarAdvertenciaDuplicado();
    mostrarErrorFormulario('La reserva no se registró. Puede modificar los datos o cancelar.');
  }


  /* =========================================================
     DETALLE Y CAMBIO DE ESTADO
  ========================================================= */

  const ETIQUETAS_ACCION = {
    'Confirmada': 'Confirmar',
    'Pendiente': 'Volver a pendiente',
    'Cancelada': 'Cancelar reserva',
    'Completada': 'Marcar completada',
    'No asistió': 'Marcar no asistió'
  };

  async function mostrarDetalle(id) {
    const { ok, datos: reserva } = await pedir(`${API_RESERVAS}/${id}`).catch((error) => {
      mostrarAviso(error.message, 'error');
      return { ok: false, datos: {} };
    });

    if (!ok) {
      if (reserva.mensaje) mostrarAviso(reserva.mensaje, 'error');
      cerrarDetalle();
      return cargarReservas();
    }

    detalleAbiertoId = reserva.id;

    const filas = [
      ['Cliente', reserva.cliente],
      ['Teléfono', reserva.telefono],
      ['Estado', reserva.estado],
      ['Fecha', formatearFecha(reserva.fecha)],
      ['Horario', `${reserva.hora} – ${reserva.hora_fin} (${reserva.duracion_minutos} min)`],
      ['Personas', String(reserva.personas)],
      ['Mesa', `Mesa ${reserva.mesa_numero} (capacidad ${reserva.mesa_capacidad})`],
      ['Notas', reserva.notas || '—'],
      ['Registrada', formatearFechaHora(reserva.creado_en)],
      ['Última modificación', formatearFechaHora(reserva.actualizado_en)]
    ];

    const ANCHOS = ['Notas', 'Horario'];
    const lista = crear('dl', { clase: 'bloque-detalle' });
    for (const [etiqueta, valor] of filas) {
      const dd = crear('dd', { texto: valor });
      if (etiqueta === 'Estado') {
        dd.replaceChildren(crear('span', { clase: `reservation-status ${claseEstado(valor)}`, texto: valor }));
      }
      lista.appendChild(crear('div', { clase: ANCHOS.includes(etiqueta) ? 'dato dato-ancho' : 'dato' }, [
        crear('dt', { texto: etiqueta }), dd
      ]));
    }

    el.contenidoDetalle.replaceChildren(lista);

    const acciones = [];

    for (const estado of reserva.transiciones_permitidas) {
      const negativo = estado === 'Cancelada' || estado === 'No asistió';
      acciones.push(Restora.boton(ETIQUETAS_ACCION[estado] || estado,
        negativo ? 'delete-button' : 'small-button boton-compacto',
        () => cambiarEstado(reserva, estado), {}, negativo ? 'cerrar' : 'check'));
    }

    if (reserva.editable) {
      acciones.push(Restora.boton('Editar datos', 'secondary-button boton-compacto', () => abrirEdicion(reserva.id), {}, 'editar'));
    }

    if (reserva.eliminable) {
      acciones.push(Restora.boton('Eliminar', 'delete-button solo-admin', () => eliminarReserva(reserva), {}, 'eliminar'));
    }

    el.accionesDetalle.replaceChildren(...acciones);

    if (!reserva.eliminable) {
      el.contenidoDetalle.appendChild(crear('p', {
        clase: 'field-hint',
        texto: 'Para eliminar una reserva confirmada, primero cancélela.'
      }));
    }
    if (reserva.estado === 'Confirmada' && !reserva.transiciones_permitidas.includes('Completada')) {
      el.contenidoDetalle.appendChild(crear('p', {
        clase: 'field-hint',
        texto: 'Podrá marcarla como completada o no asistió cuando llegue la hora de la reserva.'
      }));
    }

    el.seccionDetalle.classList.remove('hidden');
  }

  function cerrarDetalle() {
    detalleAbiertoId = null;
    el.seccionDetalle.classList.add('hidden');
    el.contenidoDetalle.replaceChildren();
    el.accionesDetalle.replaceChildren();
  }

  async function cambiarEstado(reserva, estado) {
    if (estado === 'Cancelada' && !(await Restora.confirmar({
      titulo: `¿Cancelar la reserva de ${reserva.cliente}?`,
      mensaje: 'La mesa quedará libre en ese horario.',
      aceptar: 'Cancelar reserva', cancelar: 'Volver', peligro: true
    }))) {
      return;
    }
    if (estado === 'No asistió' && !(await Restora.confirmar({
      titulo: 'Marcar como no asistió',
      mensaje: `¿Confirmar que ${reserva.cliente} no asistió?`,
      aceptar: 'Marcar no asistió', cancelar: 'Volver', peligro: true
    }))) {
      return;
    }

    try {
      const { ok, datos } = await pedir(`${API_RESERVAS}/${reserva.id}/estado`, {
        method: 'PATCH',
        body: JSON.stringify({ estado })
      });

      if (!ok) {
        mostrarAviso(datos.mensaje || 'No se pudo cambiar el estado', 'error');
      } else {
        mostrarAviso(`${datos.mensaje} (${reserva.cliente})`);
      }

      // Solo se reabre el detalle si ya estaba abierto para esta reserva
      if (detalleAbiertoId === reserva.id) await mostrarDetalle(reserva.id);
      await Promise.all([cargarReservas(), cargarPorCerrar()]);

    } catch (error) {
      mostrarAviso(error.message, 'error');
    }
  }


  /* =========================================================
     ELIMINAR
  ========================================================= */

  async function eliminarReserva(reserva) {
    if (!(await Restora.confirmar({
      titulo: `¿Eliminar la reserva de ${reserva.cliente}?`,
      mensaje: 'Se eliminará definitivamente. Esta acción no se puede deshacer.',
      aceptar: 'Eliminar', peligro: true
    }))) {
      return;
    }

    try {
      const { ok, datos } = await pedir(`${API_RESERVAS}/${reserva.id}`, { method: 'DELETE' });

      if (!ok) {
        mostrarAviso(datos.mensaje || 'No se pudo eliminar la reserva', 'error');
      } else {
        mostrarAviso('Reserva eliminada');
        if (detalleAbiertoId === reserva.id) cerrarDetalle();
        if (reservaEditando && reservaEditando.id === reserva.id) cerrarFormulario();
      }

      await Promise.all([cargarReservas(), cargarPorCerrar()]);

    } catch (error) {
      mostrarAviso(error.message, 'error');
    }
  }


  /* =========================================================
     RESERVAS POR CERRAR
     Pendientes o Confirmadas cuyo horario ya terminó. Nada se
     cierra solo: el empleado decide con las transiciones que
     el backend permite para cada una.
  ========================================================= */

  const ACCIONES_CIERRE = {
    'Completada': 'Completada',
    'No asistió': 'No asistió',
    'Confirmada': 'Confirmar',
    'Cancelada': 'Cancelar'
  };

  async function cargarPorCerrar() {
    let respuesta;
    try {
      respuesta = await pedir(`${API_RESERVAS}/por-cerrar`);
    } catch {
      return;   // el listado principal ya muestra el error de conexión
    }

    const reservas = respuesta.ok ? respuesta.datos : [];

    if (!Array.isArray(reservas) || reservas.length === 0) {
      el.panelPorCerrar.classList.add('hidden');
      el.listaPorCerrar.replaceChildren();
      return;
    }

    el.resumenPorCerrar.textContent = reservas.length === 1
      ? '1 reserva por cerrar: su horario ya terminó y sigue pendiente o confirmada.'
      : `${reservas.length} reservas por cerrar: su horario ya terminó y siguen pendientes o confirmadas.`;

    el.listaPorCerrar.replaceChildren(...reservas.map(crearFilaPorCerrar));
    el.panelPorCerrar.classList.remove('hidden');
  }

  function crearFilaPorCerrar(reserva) {
    const fila = crear('div', { clase: 'por-cerrar-fila' });

    fila.appendChild(crear('div', { clase: 'por-cerrar-datos' }, [
      crear('strong', { texto: reserva.cliente }),
      crear('span', {
        texto: `${formatearFecha(reserva.fecha)} · ${reserva.hora}–${reserva.hora_fin} · ` +
          `Mesa ${reserva.mesa_numero} · ${reserva.personas} personas`
      }),
      crear('span', { clase: `reservation-status ${claseEstado(reserva.estado)}`, texto: reserva.estado })
    ]));

    const acciones = crear('div', { clase: 'por-cerrar-acciones' });

    // Volver a Pendiente no ayuda a cerrar: no se ofrece aquí
    for (const estado of reserva.transiciones_permitidas.filter((e) => e !== 'Pendiente')) {
      const positivo = estado === 'Completada' || estado === 'Confirmada';
      acciones.appendChild(Restora.boton(ACCIONES_CIERRE[estado] || estado,
        positivo ? 'small-button boton-compacto' : 'delete-button',
        () => cambiarEstado(reserva, estado)));
    }

    acciones.appendChild(Restora.boton('Ver detalle', 'secondary-button boton-compacto', () => mostrarDetalle(reserva.id)));

    fila.appendChild(acciones);

    if (reserva.estado === 'Pendiente') {
      fila.appendChild(crear('p', {
        clase: 'field-hint',
        texto: 'Nunca se confirmó. Para marcarla como completada o no asistió, primero confírmela; si no se realizó, cancélela.'
      }));
    }

    return fila;
  }

  function alternarPorCerrar() {
    const abrir = el.listaPorCerrar.classList.contains('hidden');
    el.listaPorCerrar.classList.toggle('hidden', !abrir);
    el.btnVerPorCerrar.textContent = abrir ? 'Ocultar' : 'Revisar';
    el.btnVerPorCerrar.setAttribute('aria-expanded', String(abrir));
  }


  /* =========================================================
     EVENTOS E INICIO
  ========================================================= */

  el.btnConfirmarDuplicado.addEventListener('click', confirmarDuplicado);
  el.btnDescartarDuplicado.addEventListener('click', descartarDuplicado);
  el.btnVerPorCerrar.addEventListener('click', alternarPorCerrar);

  el.btnNueva.addEventListener('click', abrirNueva);
  el.btnCancelar.addEventListener('click', cerrarFormulario);
  el.btnCerrarDetalle.addEventListener('click', cerrarDetalle);
  el.form.addEventListener('submit', guardarReserva);

  for (const input of [el.fecha, el.hora, el.personas]) {
    input.addEventListener('input', programarActualizacionMesas);
    input.addEventListener('change', programarActualizacionMesas);
  }

  // Al corregir un campo se borra su mensaje de error. Si había una
  // advertencia de duplicado, deja de valer: los datos cambiaron.
  for (const [campo, input] of Object.entries(CAMPOS)) {
    input.addEventListener('input', () => {
      if (envioPorConfirmar) ocultarAdvertenciaDuplicado();
      input.classList.remove('input-error');
      input.removeAttribute('aria-invalid');
      const destino = el.form.querySelector(`[data-error-de="${campo}"]`);
      if (destino) destino.textContent = '';
    });
  }

  el.filtroFecha.addEventListener('change', cargarReservas);
  el.filtroEstado.addEventListener('change', cargarReservas);
  el.filtroAnteriores.addEventListener('change', cargarReservas);
  el.filtroTexto.addEventListener('input', () => {
    clearTimeout(temporizadorBusqueda);
    temporizadorBusqueda = setTimeout(cargarReservas, 300);
  });

  el.btnLimpiarFiltros.addEventListener('click', () => {
    el.filtroFecha.value = '';
    el.filtroEstado.value = '';
    el.filtroTexto.value = '';
    el.filtroAnteriores.checked = false;
    cargarReservas();
  });

  async function iniciar() {
    el.btnNueva.disabled = true;
    try {
      await cargarConfiguracion();
      el.btnNueva.disabled = false;
    } catch (error) {
      mostrarAviso(error.message, 'error');
    }
    await Promise.all([cargarReservas(), cargarPorCerrar()]);

    if (new URLSearchParams(location.search).get('nueva') === '1' && config) {
      history.replaceState(null, '', location.pathname);
      abrirNueva();
    }

    // Una reserva pasa a "por cerrar" cuando termina su horario
    setInterval(cargarPorCerrar, 60000);
  }

  iniciar();

})();

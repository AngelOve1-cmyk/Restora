/* =========================================================
   RESTORA - CONFIGURACIÓN DEL RESTAURANTE (solo Administrador)
   Datos del restaurante, moneda e impuestos para los documentos
   imprimibles (facturas internas y comandas de las próximas fases).
   La API valida todo de nuevo; aquí solo se muestran sus errores.
========================================================= */

(() => {
  const { pedir, enviar, crearAvisador, mostrarErroresCampos, fechaHora } = Restora;
  const $ = (id) => document.getElementById(id);
  const form = $('formConfiguracion');
  if (!form) return;

  const avisar = crearAvisador($('avisoConfiguracion'));
  const error = $('errorConfiguracion');
  const btnGuardar = $('btnGuardarConfiguracion');
  const btnDescartar = $('btnDescartar');
  const estadoCambios = $('estadoCambios');

  const campos = {
    nombre: $('nombreRestaurante'),
    rnc: $('rncRestaurante'),
    direccion: $('direccionRestaurante'),
    telefono: $('telefonoRestaurante'),
    moneda: $('monedaRestaurante'),
    itbis_porcentaje: $('itbisRestaurante'),
    servicio_porcentaje: $('servicioRestaurante'),
    pie_documentos: $('pieDocumentos')
  };
  const incluyen = $('preciosIncluyen');

  const formatoPorcentaje = new Intl.NumberFormat('es-DO', { maximumFractionDigits: 2 });
  let original = null;   // valores guardados (para saber si hay cambios)
  let guardando = false;

  /* ---------- Formulario <-> datos ---------- */

  function rellenar(config) {
    campos.nombre.value = config.nombre ?? '';
    campos.rnc.value = formatearRnc(config.rnc);
    campos.direccion.value = config.direccion ?? '';
    campos.telefono.value = config.telefono ?? '';
    campos.moneda.value = config.moneda ?? '';
    campos.itbis_porcentaje.value = String(config.itbis_porcentaje ?? 0);
    campos.servicio_porcentaje.value = String(config.servicio_porcentaje ?? 0);
    campos.pie_documentos.value = config.pie_documentos ?? '';
    incluyen.checked = Boolean(config.precios_incluyen_impuestos);
  }

  // Lo que se envía a la API (los porcentajes admiten coma decimal)
  function leer() {
    const porcentaje = (input) => input.value.trim().replace(',', '.');
    return {
      nombre: campos.nombre.value,
      rnc: campos.rnc.value,
      direccion: campos.direccion.value,
      telefono: campos.telefono.value,
      moneda: campos.moneda.value,
      itbis_porcentaje: porcentaje(campos.itbis_porcentaje),
      servicio_porcentaje: porcentaje(campos.servicio_porcentaje),
      precios_incluyen_impuestos: incluyen.checked,
      pie_documentos: campos.pie_documentos.value
    };
  }

  const huella = () => JSON.stringify(leer());

  function actualizarEstado() {
    const cambiado = original !== null && huella() !== original;
    btnGuardar.disabled = !cambiado || guardando;
    btnDescartar.disabled = !cambiado || guardando;
    estadoCambios.textContent = original === null ? '' : (cambiado ? 'Hay cambios sin guardar' : 'Sin cambios pendientes');
    estadoCambios.classList.toggle('con-cambios', cambiado);
  }

  /* ---------- Vista previa del documento ---------- */

  // 9 dígitos: 1-01-12345-6 (RNC); 11 dígitos: 001-1234567-8 (cédula)
  function formatearRnc(rnc) {
    const d = String(rnc ?? '').replace(/\D/g, '');
    if (d.length === 9) return `${d[0]}-${d.slice(1, 3)}-${d.slice(3, 8)}-${d[8]}`;
    if (d.length === 11) return `${d.slice(0, 3)}-${d.slice(3, 10)}-${d[10]}`;
    return rnc ?? '';
  }

  function lineaOpcional(elemento, texto) {
    elemento.textContent = texto;
    elemento.classList.toggle('hidden', !texto);
  }

  function porcentajeTexto(valor) {
    const n = Number(String(valor).trim().replace(',', '.'));
    return Number.isFinite(n) ? `${formatoPorcentaje.format(n)} %` : '—';
  }

  function actualizarVistaPrevia() {
    const v = leer();
    $('previaNombre').textContent = v.nombre.trim() || 'Nombre del restaurante';
    lineaOpcional($('previaRnc'), v.rnc.trim() ? `RNC: ${formatearRnc(v.rnc.trim())}` : '');
    lineaOpcional($('previaDireccion'), v.direccion.trim());
    lineaOpcional($('previaTelefono'), v.telefono.trim() ? `Tel.: ${v.telefono.trim()}` : '');
    $('previaImpuestos').textContent =
      `Moneda: ${v.moneda.trim() || '—'} · ITBIS ${porcentajeTexto(v.itbis_porcentaje)} · ` +
      `Servicio ${porcentajeTexto(v.servicio_porcentaje)} · ` +
      (v.precios_incluyen_impuestos ? 'Precios con impuestos incluidos' : 'Impuestos añadidos al precio');
    lineaOpcional($('previaPie'), v.pie_documentos.trim());
  }

  function mostrarActualizacion(config) {
    $('infoActualizacion').textContent = config.actualizado_por
      ? `Última modificación: ${fechaHora(config.actualizado_en)} por ${config.actualizado_por.nombre}.`
      : 'Valores iniciales: todavía no se ha modificado la configuración.';
  }

  function aplicar(config) {
    rellenar(config);
    original = huella();
    actualizarVistaPrevia();
    mostrarActualizacion(config);
    actualizarEstado();
  }

  function mostrarError(mensaje) {
    error.textContent = mensaje || '';
    error.classList.toggle('hidden', !mensaje);
  }

  /* ---------- Eventos ---------- */

  form.addEventListener('input', () => {
    actualizarVistaPrevia();
    actualizarEstado();
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (btnGuardar.disabled) return;
    guardando = true;
    actualizarEstado();
    try {
      const { ok, datos } = await enviar('/configuracion', 'PUT', leer());
      mostrarErroresCampos(form, ok ? {} : datos.errores);
      mostrarError(ok ? '' : (datos.mensaje || 'No se pudo guardar la configuración'));
      if (!ok) {
        form.querySelector('.input-error')?.focus();
        return;
      }
      aplicar(datos.configuracion);
      avisar(datos.mensaje);
    } catch (err) {
      mostrarError(err.message);
    } finally {
      guardando = false;
      actualizarEstado();
    }
  });

  btnDescartar.addEventListener('click', () => {
    // `original` tiene la misma forma que leer(): sirve para rellenar el formulario
    rellenar(JSON.parse(original));
    mostrarErroresCampos(form, {});
    mostrarError('');
    actualizarVistaPrevia();
    actualizarEstado();
  });

  $('btnProbarImpresion').addEventListener('click', () => window.print());

  // Aviso del navegador si se sale de la página con cambios sin guardar
  window.addEventListener('beforeunload', (e) => {
    if (original !== null && huella() !== original) e.preventDefault();
  });

  /* ---------- Carga inicial ---------- */

  (async () => {
    const usuario = await window.RestoraSesion;
    if (!usuario) return;
    try {
      const { ok, datos } = await pedir('/configuracion');
      if (!ok) throw new Error(datos.mensaje || 'No se pudo cargar la configuración');
      aplicar(datos);
    } catch (err) {
      mostrarError(err.message);
    }
  })();
})();

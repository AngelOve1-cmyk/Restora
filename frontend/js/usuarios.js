/* =========================================================
   RESTORA - ADMINISTRACIÓN DE USUARIOS (solo Administrador)
   El servidor exige el rol en cada petición (/api/usuarios).
========================================================= */

(() => {
  const { pedir, enviar, crear, boton, fechaHora, crearAvisador, mostrarErroresCampos, vaciar } = Restora;
  const $ = (id) => document.getElementById(id);

  const el = {
    aviso: $('avisoUsuarios'), tabla: $('tablaUsuarios'), resumen: $('resumenUsuarios'),
    btnNuevo: $('btnNuevoUsuario'),
    seccionForm: $('formularioUsuario'), tituloForm: $('tituloFormUsuario'), form: $('formUsuario'),
    errorForm: $('errorFormUsuario'), btnGuardar: $('btnGuardarUsuario'), btnCancelar: $('btnCancelarUsuario'),
    nombre: $('nombreUsuarioForm'), email: $('emailUsuario'), rol: $('rolUsuario'), password: $('passwordUsuario'),
    activo: $('activoUsuario'), grupoPassword: $('grupoPasswordUsuario'), grupoActivo: $('grupoActivoUsuario'),
    seccionPassword: $('formularioPassword'), tituloPassword: $('tituloFormPassword'), formPassword: $('formPassword'),
    errorPassword: $('errorFormPassword'), btnGuardarPassword: $('btnGuardarPassword'), btnCancelarPassword: $('btnCancelarPassword'),
    passwordNueva: $('passwordNueva'), passwordConfirmacion: $('passwordConfirmacion')
  };
  if (!el.tabla) return;

  const avisar = crearAvisador(el.aviso);
  let yo = null;
  let editando = null;
  let cambiandoPassword = null;

  function cerrarFormularios() {
    el.seccionForm.classList.add('hidden');
    el.seccionPassword.classList.add('hidden');
    editando = null;
    cambiandoPassword = null;
  }

  async function cargarUsuarios() {
    const { ok, datos } = await pedir('/usuarios');
    vaciar(el.tabla);
    if (!ok) {
      el.tabla.append(crear('tr', {}, [crear('td', { texto: datos.mensaje || 'No se pudieron cargar los usuarios', atributos: { colspan: 6 } })]));
      return;
    }
    const activos = datos.filter((u) => u.activo).length;
    el.resumen.textContent = `${datos.length} usuario${datos.length === 1 ? '' : 's'} · ${activos} activo${activos === 1 ? '' : 's'}`;

    for (const u of datos) {
      const propio = yo && u.id === yo.id;
      const acciones = crear('td', { clase: 'acciones-fila' }, [
        boton('Editar', 'edit-button', () => abrirEdicion(u)),
        propio
          ? crear('small', { clase: 'field-hint', texto: 'Su contraseña: Mi cuenta' })
          : boton('Contraseña', 'secondary-button boton-compacto', () => abrirPassword(u)),
        propio ? null : boton(u.activo ? 'Desactivar' : 'Activar', 'delete-button', () => cambiarActivo(u))
      ]);
      el.tabla.append(crear('tr', { clase: u.activo ? '' : 'fila-inactiva' }, [
        crear('td', {}, [crear('strong', { texto: u.nombre }), propio ? crear('span', { clase: 'tag tag-verde', texto: 'Usted' }) : null]),
        crear('td', { texto: u.email }),
        crear('td', { texto: u.rol }),
        crear('td', {}, [crear('span', { clase: `tag ${u.activo ? 'tag-verde' : 'tag-gris'}`, texto: u.activo ? 'Activa' : 'Desactivada' })]),
        crear('td', { texto: u.ultimo_acceso ? fechaHora(u.ultimo_acceso) : 'Nunca' }),
        acciones
      ]));
    }
  }

  function abrirNuevo() {
    cerrarFormularios();
    el.form.reset();
    mostrarErroresCampos(el.form);
    el.errorForm.classList.add('hidden');
    el.tituloForm.textContent = 'Nuevo usuario';
    el.grupoPassword.classList.remove('hidden');
    el.grupoActivo.classList.add('hidden');
    el.rol.disabled = false;
    el.seccionForm.classList.remove('hidden');
    el.nombre.focus();
  }

  function abrirEdicion(u) {
    abrirNuevo();
    editando = u;
    el.tituloForm.textContent = `Editar usuario: ${u.nombre}`;
    el.nombre.value = u.nombre;
    el.email.value = u.email;
    el.rol.value = u.rol;
    el.activo.checked = u.activo;
    el.grupoPassword.classList.add('hidden');
    // Un administrador no puede cambiar su propio rol ni desactivarse
    const propio = yo && u.id === yo.id;
    el.rol.disabled = propio;
    el.grupoActivo.classList.toggle('hidden', propio);
    el.seccionForm.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function abrirPassword(u) {
    cerrarFormularios();
    cambiandoPassword = u;
    el.formPassword.reset();
    mostrarErroresCampos(el.formPassword);
    el.errorPassword.classList.add('hidden');
    el.tituloPassword.textContent = `Restablecer contraseña: ${u.nombre}`;
    el.seccionPassword.classList.remove('hidden');
    el.seccionPassword.scrollIntoView({ behavior: 'smooth', block: 'start' });
    el.passwordNueva.focus();
  }

  el.form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const cuerpo = { nombre: el.nombre.value, email: el.email.value, rol: el.rol.value };
    if (editando) {
      if (!(yo && editando.id === yo.id)) cuerpo.activo = el.activo.checked;
    } else {
      cuerpo.password = el.password.value;
    }
    el.btnGuardar.disabled = true;
    try {
      const { ok, datos } = editando
        ? await enviar(`/usuarios/${editando.id}`, 'PUT', cuerpo)
        : await enviar('/usuarios', 'POST', cuerpo);
      mostrarErroresCampos(el.form, ok ? {} : datos.errores);
      el.errorForm.textContent = ok ? '' : (datos.mensaje || 'No se pudo guardar');
      el.errorForm.classList.toggle('hidden', ok);
      if (!ok) return;
      avisar(datos.mensaje);
      cerrarFormularios();
      await cargarUsuarios();
    } finally {
      el.btnGuardar.disabled = false;
    }
  });

  el.formPassword.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!cambiandoPassword) return;
    if (el.passwordNueva.value !== el.passwordConfirmacion.value) {
      mostrarErroresCampos(el.formPassword, { confirmacion: 'Las contraseñas no coinciden' });
      return;
    }
    el.btnGuardarPassword.disabled = true;
    try {
      const { ok, datos } = await enviar(`/usuarios/${cambiandoPassword.id}/password`, 'PATCH', { password: el.passwordNueva.value });
      mostrarErroresCampos(el.formPassword, ok ? {} : datos.errores);
      el.errorPassword.textContent = ok ? '' : (datos.mensaje || 'No se pudo cambiar la contraseña');
      el.errorPassword.classList.toggle('hidden', ok);
      if (!ok) return;
      avisar(datos.mensaje);
      cerrarFormularios();
      await cargarUsuarios();
    } finally {
      el.btnGuardarPassword.disabled = false;
    }
  });

  async function cambiarActivo(u) {
    const pregunta = u.activo
      ? `¿Desactivar la cuenta de ${u.nombre}? No podrá iniciar sesión y se cerrarán sus sesiones abiertas.`
      : `¿Activar la cuenta de ${u.nombre}?`;
    if (!confirm(pregunta)) return;
    const { ok, datos } = await enviar(`/usuarios/${u.id}`, 'PUT', { nombre: u.nombre, email: u.email, rol: u.rol, activo: !u.activo });
    avisar(datos.mensaje || 'No se pudo cambiar el estado', ok ? 'exito' : 'error');
    if (ok) await cargarUsuarios();
  }

  el.btnNuevo.addEventListener('click', abrirNuevo);
  el.btnCancelar.addEventListener('click', cerrarFormularios);
  el.btnCancelarPassword.addEventListener('click', cerrarFormularios);

  (async () => {
    yo = await window.RestoraSesion;
    if (yo) await cargarUsuarios();
  })();
})();

/* =========================================================
   RESTORA - MI CUENTA (cualquier usuario con sesión)
========================================================= */

(() => {
  const { pedir, enviar, crearAvisador, mostrarErroresCampos } = Restora;
  const $ = (id) => document.getElementById(id);
  const form = $('formCambioPassword');
  if (!form) return;

  const avisar = crearAvisador($('avisoCuenta'));
  const error = $('errorCambioPassword');
  const boton = $('btnCambiarPassword');

  (async () => {
    const usuario = await window.RestoraSesion;
    if (!usuario) return;
    $('correoCuenta').textContent = usuario.email;
    const { ok, datos } = await pedir('/auth/sesion');
    if (ok) {
      $('infoSesion').textContent =
        `Se cierra tras ${datos.sesion.inactividad_minutos} minutos sin actividad ` +
        `o ${datos.sesion.duracion_maxima_horas} horas después de iniciarla.`;
    }
  })();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const actual = $('passwordActual').value;
    const nueva = $('passwordNuevaCuenta').value;
    if (nueva !== $('passwordRepetida').value) {
      mostrarErroresCampos(form, { repetida: 'Las contraseñas no coinciden' });
      return;
    }
    boton.disabled = true;
    try {
      const { ok, datos } = await enviar('/auth/password', 'PATCH', { actual, nueva });
      mostrarErroresCampos(form, ok ? {} : datos.errores);
      error.textContent = ok ? '' : (datos.mensaje || 'No se pudo cambiar la contraseña');
      error.classList.toggle('hidden', ok);
      if (!ok) return;
      form.reset();
      avisar(datos.mensaje);
    } catch (err) {
      error.textContent = err.message;
      error.classList.remove('hidden');
    } finally {
      boton.disabled = false;
    }
  });
})();

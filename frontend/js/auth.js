/* =========================================================
   RESTORA - SESIÓN EN EL NAVEGADOR

   La sesión la valida el SERVIDOR: el navegador guarda una cookie
   HttpOnly (JavaScript no puede leerla) y cada petición a la API la
   envía automáticamente. Este archivo solo:
   - en login.html: envía las credenciales y redirige;
   - en las páginas privadas: pregunta al servidor quién es el usuario
     (GET /api/auth/sesion); si no hay sesión, vuelve al login;
   - muestra u oculta lo que depende del rol (la API lo vuelve a
     comprobar: ocultar un botón no es la protección real);
   - cierra la sesión en el servidor (POST /api/auth/logout).
   No se guarda ningún dato de la sesión en localStorage.
========================================================= */

const API_AUTH = '/api/auth';

// Sesiones antiguas guardadas por versiones anteriores
try { localStorage.removeItem('restoraUsuario'); } catch { /* sin acceso */ }

const formLogin = document.getElementById('loginForm');

if (formLogin) {

  /* ---------- PÁGINA DE LOGIN ---------- */

  const errorLogin = document.getElementById('loginError');
  const btnLogin = document.getElementById('btnLogin');

  function mostrarError(mensaje) {
    errorLogin.textContent = mensaje;
    errorLogin.hidden = false;
  }

  // Si ya hay una sesión válida, ir directamente al dashboard
  fetch(`${API_AUTH}/sesion`).then((r) => { if (r.ok) window.location.replace('dashboard.html'); }).catch(() => {});

  const motivo = new URLSearchParams(window.location.search).get('motivo');
  if (motivo === 'expirada') mostrarError('Su sesión ha caducado o se cerró. Inicie sesión de nuevo.');

  formLogin.addEventListener('submit', async (e) => {
    e.preventDefault();
    errorLogin.hidden = true;

    const email = document.getElementById('email').value.trim();
    const password = document.getElementById('password').value;
    if (!email || !password) {
      mostrarError('Ingrese su correo y su contraseña');
      return;
    }

    btnLogin.disabled = true;
    try {
      const respuesta = await fetch(`${API_AUTH}/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password })
      });
      const resultado = await respuesta.json().catch(() => ({}));

      if (!respuesta.ok) {
        mostrarError(resultado.mensaje || 'No se pudo iniciar sesión');
        return;
      }
      window.location.replace('dashboard.html');
    } catch {
      mostrarError('No se pudo conectar con el servidor');
    } finally {
      btnLogin.disabled = false;
    }
  });

} else {

  /* ---------- PÁGINAS PRIVADAS ---------- */

  const irAlLogin = (motivo) => {
    window.location.replace(`login.html${motivo ? `?motivo=${motivo}` : ''}`);
  };

  // Cualquier respuesta 401 de la API (sesión caducada o cerrada en
  // otra pestaña) devuelve al usuario al login.
  const fetchOriginal = window.fetch.bind(window);
  window.fetch = async (...argumentos) => {
    const respuesta = await fetchOriginal(...argumentos);
    const url = String(argumentos[0] instanceof Request ? argumentos[0].url : argumentos[0]);
    if (respuesta.status === 401 && url.includes('/api/') && !url.includes('/api/auth/login')) {
      const { codigo } = await respuesta.clone().json().catch(() => ({}));
      irAlLogin(codigo === 'sesion_expirada' ? 'expirada' : null);
    }
    return respuesta;
  };

  // Promesa con el usuario de la sesión (la usan otras páginas)
  window.RestoraSesion = (async () => {
    try {
      const respuesta = await fetchOriginal(`${API_AUTH}/sesion`);
      if (!respuesta.ok) {
        const { codigo } = await respuesta.json().catch(() => ({}));
        irAlLogin(codigo === 'sesion_expirada' ? 'expirada' : null);
        return null;
      }
      const { usuario } = await respuesta.json();

      // Páginas reservadas a un rol: <body data-requiere-rol="Administrador">
      const requerido = document.body.dataset.requiereRol;
      if (requerido && usuario.rol !== requerido) {
        window.location.replace('dashboard.html');
        return null;
      }

      document.body.dataset.rol = usuario.rol;
      document.querySelectorAll('[data-sesion="nombre"]').forEach((n) => { n.textContent = usuario.nombre; });
      document.querySelectorAll('[data-sesion="rol"]').forEach((n) => { n.textContent = usuario.rol; });
      document.documentElement.classList.remove('verificando-sesion');
      return usuario;
    } catch {
      document.documentElement.classList.remove('verificando-sesion');
      document.body.prepend(Object.assign(document.createElement('div'), {
        className: 'aviso aviso-error',
        textContent: 'No se pudo conectar con el servidor. Verifique que el backend esté en ejecución.'
      }));
      return null;
    }
  })();

  const btnCerrarSesion = document.getElementById('btnCerrarSesion');
  if (btnCerrarSesion) {
    btnCerrarSesion.addEventListener('click', async (e) => {
      e.preventDefault();
      try {
        await fetchOriginal(`${API_AUTH}/logout`, { method: 'POST' });
      } finally {
        window.location.replace('login.html');
      }
    });
  }
}

/* =========================================================
   RESTORA - COMPONENTES DE INTERFAZ COMPARTIDOS
   Solo presentación: no cambia ninguna regla ni llamada a la API.

   - Modales: cualquier elemento .modal se abre al quitarle la
     clase "hidden" y se cierra al ponérsela (así la lógica de cada
     módulo sigue usando classList como antes). Aquí se añaden la
     animación, el fondo, Escape, clic fuera, foco y apilado.
     data-cancelar="idBoton": botón del módulo que se pulsa al
     cerrar con Escape, el fondo o la X (para que el módulo limpie
     su estado igual que con "Cancelar").
   - Restora.ui.confirmar(): confirmación en ventana propia (en
     lugar de confirm() del navegador). Devuelve una promesa.
   - Restora.ui.pedirTexto(): pide un dato (en lugar de prompt()).
   - Barra de carga superior y botón "ocupado" mientras hay
     peticiones en curso.
   - Menú lateral desplegable en pantallas pequeñas.
========================================================= */

(() => {
  // Amplía el objeto Restora de comun.js (const global); en el login no existe
  const R = typeof Restora !== 'undefined' ? Restora : (window.Restora = {});
  const SPRITE = 'img/iconos.svg';
  const NS = 'http://www.w3.org/2000/svg';

  /* ---------- Iconos ---------- */

  function icono(nombre, clase = '') {
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', `icono ${clase}`.trim());
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS(NS, 'use');
    use.setAttribute('href', `${SPRITE}#i-${nombre}`);
    svg.appendChild(use);
    return svg;
  }

  // Añade un icono al principio de un botón (el texto no cambia)
  function conIcono(elemento, nombre) {
    if (elemento && nombre) elemento.prepend(icono(nombre, 'icono-s'));
    return elemento;
  }

  /* ---------- Peticiones en curso: barra y botones ocupados ---------- */

  const barra = document.createElement('div');
  barra.className = 'barra-carga';
  barra.setAttribute('aria-hidden', 'true');

  let enCurso = 0;
  let temporizadorBarra = null;
  const botonesOcupados = new Set();

  function actualizarCarga() {
    if (enCurso > 0) {
      if (!temporizadorBarra) temporizadorBarra = setTimeout(() => barra.classList.add('activa'), 150);
      return;
    }
    clearTimeout(temporizadorBarra);
    temporizadorBarra = null;
    barra.classList.remove('activa');
    for (const b of botonesOcupados) delete b.dataset.cargando;
    botonesOcupados.clear();
  }

  const fetchAnterior = window.fetch;
  window.fetch = function (...argumentos) {
    enCurso += 1;
    actualizarCarga();
    return fetchAnterior.apply(this, argumentos).finally(() => {
      enCurso -= 1;
      actualizarCarga();
    });
  };

  // El botón que envía un formulario muestra un indicador mientras dura la petición
  document.addEventListener('submit', (evento) => {
    const boton = evento.submitter;
    if (!boton) return;
    setTimeout(() => {
      if (enCurso > 0 && boton.isConnected) {
        boton.dataset.cargando = '';
        botonesOcupados.add(boton);
      }
    }, 0);
  }, true);

  /* ---------- Modales ---------- */

  const pila = [];          // modales abiertos, el último encima
  const origenFoco = new Map();
  const ENFOCABLES = 'input:not([type="hidden"]):not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled), a[href]';

  function visibles(modal) {
    return [...modal.querySelectorAll(ENFOCABLES)].filter((e) => e.offsetParent !== null || e === document.activeElement);
  }

  function alAbrir(modal) {
    if (pila.includes(modal)) return;
    pila.push(modal);
    modal.style.zIndex = String(200 + pila.length * 10);
    origenFoco.set(modal, document.activeElement);
    document.body.classList.add('modal-abierto');
    setTimeout(() => {
      if (modal.contains(document.activeElement)) return;
      const campo = modal.querySelector('.modal-cuerpo input:not(:disabled):not([type="checkbox"]), .modal-cuerpo select:not(:disabled), .modal-cuerpo textarea')
        || visibles(modal).find((e) => !e.classList.contains('modal-cerrar'))
        || modal.querySelector('.modal-cerrar');
      if (campo && campo.offsetParent !== null) campo.focus({ preventScroll: true });
    }, 60);
  }

  function alCerrar(modal) {
    const i = pila.indexOf(modal);
    if (i === -1) return;
    pila.splice(i, 1);
    if (pila.length === 0) document.body.classList.remove('modal-abierto');
    const anterior = origenFoco.get(modal);
    origenFoco.delete(modal);
    if (anterior && anterior.isConnected && typeof anterior.focus === 'function' && !pila.length) {
      anterior.focus({ preventScroll: true });
    }
  }

  function cerrarModal(modal) {
    const id = modal.dataset.cancelar;
    const boton = id && document.getElementById(id);
    if (boton) boton.click();
    else modal.classList.add('hidden');
  }

  const observador = new MutationObserver((cambios) => {
    for (const { target } of cambios) {
      if (target.classList.contains('hidden')) alCerrar(target);
      else alAbrir(target);
    }
  });

  function prepararModal(modal) {
    if (modal.dataset.preparado) return;
    modal.dataset.preparado = '1';
    if (!modal.hasAttribute('role')) modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    observador.observe(modal, { attributes: true, attributeFilter: ['class'] });

    // Cerrar al pulsar el fondo (solo si el clic empieza y termina fuera de la caja)
    let inicioFuera = false;
    modal.addEventListener('mousedown', (e) => { inicioFuera = e.target === modal; });
    modal.addEventListener('click', (e) => {
      if (e.target === modal && inicioFuera) cerrarModal(modal);
    });
    modal.querySelectorAll('[data-cerrar-modal]').forEach((b) => b.addEventListener('click', () => cerrarModal(modal)));
    if (!modal.classList.contains('hidden')) alAbrir(modal);
  }

  document.addEventListener('keydown', (e) => {
    const superior = pila[pila.length - 1];
    if (!superior) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      cerrarModal(superior);
      return;
    }
    // Mantener el foco dentro del modal superior
    if (e.key === 'Tab') {
      const elementos = visibles(superior);
      if (elementos.length === 0) return;
      const primero = elementos[0];
      const ultimo = elementos[elementos.length - 1];
      if (e.shiftKey && document.activeElement === primero) { e.preventDefault(); ultimo.focus(); }
      else if (!e.shiftKey && document.activeElement === ultimo) { e.preventDefault(); primero.focus(); }
      else if (!superior.contains(document.activeElement)) { e.preventDefault(); primero.focus(); }
    }
  });

  /* ---------- Diálogos (confirmar / pedir un texto) ---------- */

  let contadorDialogos = 0;

  function crearDialogo({ titulo, mensaje, aceptar, cancelar, peligro, campo }) {
    contadorDialogos += 1;
    const id = `dialogo${contadorDialogos}`;
    const crear = (etiqueta, clase, texto) => {
      const n = document.createElement(etiqueta);
      if (clase) n.className = clase;
      if (texto !== undefined) n.textContent = texto;
      return n;
    };

    const modal = crear('div', 'modal modal-estrecho dialogo hidden');
    modal.setAttribute('role', 'alertdialog');
    modal.setAttribute('aria-labelledby', `${id}-titulo`);
    modal.setAttribute('aria-describedby', `${id}-mensaje`);

    const caja = crear('div', 'modal-caja');
    const cabecera = crear('div', 'modal-cabecera');
    const marca = crear('div', `modal-icono${peligro ? ' peligro' : ''}`);
    marca.appendChild(icono(peligro ? 'alerta' : campo ? 'editar' : 'info'));
    const textos = crear('div');
    const h = crear('h2', '', titulo);
    h.id = `${id}-titulo`;
    const p = crear('p', 'dialogo-mensaje', mensaje || '');
    p.id = `${id}-mensaje`;
    textos.append(h, p);
    cabecera.append(marca, textos);
    caja.appendChild(cabecera);

    const form = crear('form', 'modal-formulario');
    form.noValidate = true;
    let input = null;
    if (campo) {
      const cuerpo = crear('div', 'modal-cuerpo');
      const grupo = crear('div', 'form-group');
      const label = crear('label', '', campo.etiqueta);
      label.htmlFor = `${id}-campo`;
      input = crear('input');
      input.id = `${id}-campo`;
      input.type = 'text';
      input.value = campo.valor || '';
      if (campo.max) input.maxLength = campo.max;
      input.autocomplete = 'off';
      const error = crear('small', 'field-error');
      grupo.append(label, input, error);
      cuerpo.appendChild(grupo);
      form.appendChild(cuerpo);
    }

    const pie = crear('div', 'modal-pie');
    const btnCancelar = crear('button', 'secondary-button', cancelar || 'Cancelar');
    btnCancelar.type = 'button';
    btnCancelar.id = `${id}-cancelar`;
    const btnAceptar = crear('button', peligro ? 'small-button boton-peligro' : 'small-button', aceptar || 'Confirmar');
    btnAceptar.type = 'submit';
    btnAceptar.dataset.dialogoAceptar = '';
    pie.append(btnCancelar, btnAceptar);
    form.appendChild(pie);
    caja.appendChild(form);
    modal.appendChild(caja);
    modal.dataset.cancelar = btnCancelar.id;
    document.body.appendChild(modal);
    prepararModal(modal);

    return { modal, form, input, btnCancelar, btnAceptar };
  }

  function abrirDialogo(opciones) {
    return new Promise((resolver) => {
      const d = crearDialogo(opciones);
      let resuelto = false;
      const terminar = (valor) => {
        if (resuelto) return;
        resuelto = true;
        d.modal.classList.add('hidden');
        setTimeout(() => d.modal.remove(), 300);
        resolver(valor);
      };
      d.btnCancelar.addEventListener('click', () => terminar(opciones.campo ? null : false));
      d.form.addEventListener('submit', (e) => {
        e.preventDefault();
        terminar(opciones.campo ? d.input.value : true);
      });
      requestAnimationFrame(() => {
        d.modal.classList.remove('hidden');
        setTimeout(() => (d.input || d.btnAceptar).focus(), 60);
      });
    });
  }

  const confirmar = (opciones) => abrirDialogo(typeof opciones === 'string' ? { titulo: '¿Continuar?', mensaje: opciones } : opciones);
  const pedirTexto = (opciones) => abrirDialogo({ aceptar: 'Guardar', ...opciones, campo: opciones.campo || {} });

  /* ---------- Menú lateral (pantallas pequeñas) ---------- */

  function prepararMenu() {
    const lateral = document.querySelector('.sidebar');
    if (!lateral) return;
    const capa = document.createElement('div');
    capa.className = 'capa-lateral';
    lateral.after(capa);
    const cerrar = () => document.body.classList.remove('menu-abierto');
    capa.addEventListener('click', cerrar);
    document.querySelectorAll('.boton-menu').forEach((b) => b.addEventListener('click', () => {
      document.body.classList.toggle('menu-abierto');
    }));
    lateral.querySelectorAll('nav a').forEach((a) => a.addEventListener('click', cerrar));
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !pila.length) cerrar(); });
  }

  /* ---------- Datos de la sesión: iniciales y saludo ---------- */

  function iniciales(nombre = '') {
    const partes = nombre.trim().split(/\s+/).filter(Boolean);
    return ((partes[0]?.[0] || '') + (partes.length > 1 ? partes[partes.length - 1][0] : '')).toUpperCase() || '?';
  }

  function saludo() {
    const h = new Date().getHours();
    return h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches';
  }

  /* ---------- Contraseña visible (login y formularios) ---------- */

  function prepararPasswords() {
    document.querySelectorAll('[data-mostrar-password]').forEach((boton) => {
      const input = document.getElementById(boton.dataset.mostrarPassword);
      if (!input) return;
      boton.addEventListener('click', () => {
        const visible = input.type === 'text';
        input.type = visible ? 'password' : 'text';
        boton.setAttribute('aria-label', visible ? 'Mostrar contraseña' : 'Ocultar contraseña');
        boton.setAttribute('aria-pressed', String(!visible));
      });
    });
  }

  /* ---------- Inicio ---------- */

  function iniciar() {
    document.body.appendChild(barra);
    document.querySelectorAll('.modal').forEach(prepararModal);
    prepararMenu();
    prepararPasswords();

    if (window.RestoraSesion) {
      window.RestoraSesion.then((usuario) => {
        if (!usuario) return;
        document.querySelectorAll('[data-sesion="iniciales"]').forEach((n) => { n.textContent = iniciales(usuario.nombre); });
        document.querySelectorAll('[data-sesion="saludo"]').forEach((n) => {
          n.textContent = `${saludo()}, ${usuario.nombre.split(/\s+/)[0]}`;
        });
      });
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
  else iniciar();

  R.icono = icono;
  R.conIcono = conIcono;
  R.iniciales = iniciales;
  R.ui = { confirmar, pedirTexto, prepararModal, cerrarModal };
})();

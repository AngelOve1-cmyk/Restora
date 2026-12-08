/* =========================================================
   RESTORA - utilidades compartidas por Inventario, Pedidos
   y Dashboard. Todo el contenido de usuario se inserta con
   textContent (nunca innerHTML) para evitar XSS.
========================================================= */

const Restora = (() => {

  const API = 'http://localhost:3000/api';

  async function pedir(ruta, opciones = {}) {
    let respuesta;
    try {
      respuesta = await fetch(`${API}${ruta}`, {
        ...opciones,
        headers: opciones.body ? { 'Content-Type': 'application/json' } : undefined
      });
    } catch {
      throw new Error('No se pudo conectar con el servidor. Verifique que el backend esté en ejecución.');
    }
    let datos = null;
    try { datos = await respuesta.json(); } catch { datos = null; }
    return { ok: respuesta.ok, status: respuesta.status, datos: datos || {} };
  }

  const enviar = (ruta, metodo, cuerpo) => pedir(ruta, { method: metodo, body: JSON.stringify(cuerpo) });

  // Crea un elemento con texto seguro e hijos opcionales
  function crear(etiqueta, { clase, texto, atributos } = {}, hijos = []) {
    const nodo = document.createElement(etiqueta);
    if (clase) nodo.className = clase;
    if (texto !== undefined && texto !== null) nodo.textContent = String(texto);
    if (atributos) for (const [n, v] of Object.entries(atributos)) nodo.setAttribute(n, v);
    for (const hijo of hijos) if (hijo) nodo.appendChild(hijo);
    return nodo;
  }

  function boton(texto, clase, alHacerClic, atributos = {}) {
    const b = crear('button', { clase, texto, atributos: { type: 'button', ...atributos } });
    b.addEventListener('click', alHacerClic);
    return b;
  }

  function claseEstado(estado) {
    return 'estado-' + estado.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, '-');
  }

  const formatoMoneda = new Intl.NumberFormat('es-DO', { style: 'currency', currency: 'DOP' });
  const moneda = (valor) => formatoMoneda.format(Number(valor) || 0);

  function fechaHora(valor) {
    const d = new Date(valor);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('es-DO', { dateStyle: 'short', timeStyle: 'short' });
  }

  function hora(valor) {
    const d = new Date(valor);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('es-DO', { hour: '2-digit', minute: '2-digit' });
  }

  function hoy() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  // Aviso temporal (éxito / error) en un elemento .aviso
  function crearAvisador(elemento) {
    let temporizador = null;
    return (mensaje, tipo = 'exito') => {
      clearTimeout(temporizador);
      elemento.textContent = mensaje;
      elemento.className = `aviso aviso-${tipo}`;
      temporizador = setTimeout(() => elemento.classList.add('hidden'), tipo === 'error' ? 7000 : 4000);
    };
  }

  // Muestra los errores por campo devueltos por la API (body.errores)
  function mostrarErroresCampos(form, errores = {}) {
    form.querySelectorAll('.field-error[data-error-de]').forEach((n) => { n.textContent = ''; });
    form.querySelectorAll('.input-error').forEach((n) => n.classList.remove('input-error'));
    for (const [campo, mensaje] of Object.entries(errores)) {
      const destino = form.querySelector(`.field-error[data-error-de="${campo}"]`);
      if (destino) destino.textContent = mensaje;
      const input = form.querySelector(`[name="${campo}"]`);
      if (input) input.classList.add('input-error');
    }
  }

  function vaciar(nodo) {
    while (nodo.firstChild) nodo.removeChild(nodo.firstChild);
  }

  return { pedir, enviar, crear, boton, claseEstado, moneda, fechaHora, hora, hoy, crearAvisador, mostrarErroresCampos, vaciar };
})();

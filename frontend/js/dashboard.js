/* =========================================================
   RESTORA - DASHBOARD
   Resumen real de todos los módulos (GET /api/dashboard/resumen).
========================================================= */

(() => {
  const { pedir, crear, moneda, fechaHora, vaciar } = Restora;
  const $ = (id) => document.getElementById(id);
  if (!$('statPedidos')) return;

  const ETIQUETAS = { pedido: 'Pedido', reserva: 'Reserva', inventario: 'Inventario' };
  const ENLACES = { pedido: 'pedidos.html', reserva: 'reservas.html', inventario: 'inventario.html' };

  function lista(nodo, elementos, vacio) {
    vaciar(nodo);
    if (elementos.length === 0) nodo.append(crear('li', { clase: 'field-hint', texto: vacio }));
    elementos.forEach((e) => nodo.append(e));
  }

  async function cargar() {
    const aviso = $('avisoDashboard');
    try {
      const { ok, datos: d } = await pedir('/dashboard/resumen');
      if (!ok) throw new Error(d.mensaje || 'No se pudo cargar el resumen');
      aviso.classList.add('hidden');

      $('statPedidos').textContent = d.pedidos_hoy;
      $('statPedidosDetalle').textContent = `${d.pedidos_activos} en curso · Entregado: ${moneda(d.ventas_hoy)}`;
      $('statReservas').textContent = d.reservas_hoy;
      $('statReservasDetalle').textContent = d.reservas_por_cerrar ? `${d.reservas_por_cerrar} por cerrar` : 'Pendientes y confirmadas';
      $('statMesas').textContent = `${d.mesas_ocupadas}/${d.mesas_total}`;
      $('statMesasDetalle').textContent = 'Estado físico actual';
      $('statAlertas').textContent = d.alertas_inventario.length;

      lista($('listaActividad'), d.actividad.map((a) => crear('li', {}, [
        crear('span', { clase: 'tag tag-gris', texto: ETIQUETAS[a.tipo] || a.tipo }),
        crear('a', { texto: a.descripcion, atributos: { href: ENLACES[a.tipo] || '#' } }),
        crear('small', { clase: 'field-hint', texto: fechaHora(a.momento) })
      ])), 'Aún no existen registros recientes.');

      const alertas = d.alertas_inventario.map((p) => crear('li', {}, [
        crear('span', { clase: `tag ${p.cantidad === 0 ? 'tag-rojo' : 'tag-ambar'}`, texto: p.cantidad === 0 ? 'Agotado' : 'Bajo' }),
        crear('a', { texto: `${p.nombre}: ${p.cantidad} (mín. ${p.stock_minimo})`, atributos: { href: 'inventario.html' } })
      ]));
      if (d.reservas_por_cerrar > 0) {
        alertas.unshift(crear('li', {}, [
          crear('span', { clase: 'tag tag-ambar', texto: 'Reservas' }),
          crear('a', { texto: `${d.reservas_por_cerrar} reserva(s) por cerrar`, atributos: { href: 'reservas.html' } })
        ]));
      }
      lista($('listaAlertasDashboard'), alertas, 'No existen alertas pendientes.');
    } catch (error) {
      aviso.textContent = error.message;
      aviso.classList.remove('hidden');
    }
  }

  cargar();
  setInterval(cargar, 60000);
})();

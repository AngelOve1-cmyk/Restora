/* =========================================================
   RESTORA - DASHBOARD
   Resumen real de todos los módulos (GET /api/dashboard/resumen).
========================================================= */

(() => {
  const { pedir, crear, moneda, fechaHora, vaciar } = Restora;
  const $ = (id) => document.getElementById(id);
  if (!$('statPedidos')) return;

  const ICONOS = { pedido: 'pedido', reserva: 'calendario', inventario: 'inventario' };
  const ETIQUETAS = { pedido: 'Pedido', reserva: 'Reserva', inventario: 'Inventario' };
  const ENLACES = { pedido: 'pedidos.html', reserva: 'reservas.html', inventario: 'inventario.html' };

  // Fecha de hoy en el encabezado ("martes, 9 de diciembre de 2026")
  const fecha = new Date().toLocaleDateString('es-DO', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  $('fechaDashboard').textContent = `${fecha.charAt(0).toUpperCase()}${fecha.slice(1)} · así va el restaurante hoy`;

  function lista(nodo, elementos, vacio, icono) {
    vaciar(nodo);
    if (elementos.length === 0) {
      nodo.append(crear('li', { clase: 'lista-vacia' }, [Restora.icono(icono, 'icono-s'), crear('span', { texto: vacio })]));
    }
    elementos.forEach((e) => nodo.append(e));
  }

  function itemActividad(a) {
    return crear('li', {}, [
      crear('span', { clase: `actividad-icono ${a.tipo}`, atributos: { 'aria-hidden': 'true' } }, [Restora.icono(ICONOS[a.tipo] || 'info', 'icono-s')]),
      crear('div', { clase: 'actividad-texto' }, [
        crear('a', { texto: a.descripcion, atributos: { href: ENLACES[a.tipo] || '#' } }),
        crear('small', { texto: `${ETIQUETAS[a.tipo] || a.tipo} · ${fechaHora(a.momento)}` })
      ])
    ]);
  }

  function itemAlerta(etiqueta, claseTag, texto, href) {
    return crear('li', {}, [
      crear('span', { clase: `tag ${claseTag}`, texto: etiqueta }),
      crear('a', { texto, atributos: { href } })
    ]);
  }

  async function cargar() {
    const aviso = $('avisoDashboard');
    try {
      const { ok, datos: d } = await pedir('/dashboard/resumen');
      if (!ok) throw new Error(d.mensaje || 'No se pudo cargar el resumen');
      aviso.classList.add('hidden');

      $('statVentas').textContent = moneda(d.ventas_hoy);
      $('statPedidos').textContent = d.pedidos_hoy;
      $('statPedidosDetalle').textContent = d.pedidos_activos === 1 ? '1 en curso' : `${d.pedidos_activos} en curso`;
      $('statReservas').textContent = d.reservas_hoy;
      $('statReservasDetalle').textContent = d.reservas_por_cerrar ? `${d.reservas_por_cerrar} por cerrar` : 'Pendientes y confirmadas';
      $('statMesas').textContent = `${d.mesas_ocupadas}/${d.mesas_total}`;
      const porcentaje = d.mesas_total ? Math.round((d.mesas_ocupadas / d.mesas_total) * 100) : 0;
      $('medidorMesas').style.width = `${porcentaje}%`;
      $('statMesasDetalle').textContent = `${porcentaje}% de ocupación`;
      const totalAlertas = d.alertas_inventario.length;
      $('statAlertas').textContent = totalAlertas;
      $('iconoAlertas').className = `stat-icono ${totalAlertas ? 'rojo' : 'ambar'}`;

      lista($('listaActividad'), d.actividad.map(itemActividad), 'Aún no existen registros recientes.', 'historial');

      const alertas = d.alertas_inventario.map((p) => itemAlerta(
        p.cantidad === 0 ? 'Agotado' : 'Bajo', p.cantidad === 0 ? 'tag-rojo' : 'tag-ambar',
        `${p.nombre}: ${p.cantidad} (mín. ${p.stock_minimo})`, 'inventario.html'));
      if (d.reservas_por_cerrar > 0) {
        alertas.unshift(itemAlerta('Reservas', 'tag-ambar', `${d.reservas_por_cerrar} reserva(s) por cerrar`, 'reservas.html'));
      }
      lista($('listaAlertasDashboard'), alertas, 'No existen alertas pendientes.', 'exito');
    } catch (error) {
      aviso.textContent = error.message;
      aviso.classList.remove('hidden');
    }
  }

  cargar();
  setInterval(cargar, 60000);
})();

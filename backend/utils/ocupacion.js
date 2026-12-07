/* =========================================================
   OCUPACIÓN DEL DÍA (funciones puras, sin base de datos)

   A partir de las reservas activas de hoy de una mesa decide qué
   mostrar en la página de Mesas y si hay que avisar.
========================================================= */

const { aMinutos, compararMomentos } = require('./tiempo');

/*
  reservas: reservas ACTIVAS de hoy de una mesa, con hora y hora_fin
            ('HH:MM'), ordenadas por hora.
  ahora:    { fecha, hora }
  opciones: { minutosAviso, estadoFisico }

  Devuelve:
    reservas_hoy: las que aún no terminaron (en curso o futuras),
                  cada una con `situacion`: 'en_curso' | 'proxima' | 'mas_tarde'
    alerta:       null o { tipo: 'en_curso' | 'proxima', conflicto,
                  minutos_para_inicio, reserva_id, hora, hora_fin,
                  cliente, estado }
                  conflicto = true si la mesa está físicamente Ocupada.
*/
function resumirReservasDelDia(reservas, ahora, { minutosAviso, estadoFisico }) {
  const minutoActual = aMinutos(ahora.hora);

  const pendientes = reservas
    .filter((r) => compararMomentos(ahora.fecha, r.hora_fin, ahora.fecha, ahora.hora) > 0)
    .map((r) => {
      const minutosParaInicio = aMinutos(r.hora) - minutoActual;
      let situacion = 'mas_tarde';
      if (minutosParaInicio <= 0) situacion = 'en_curso';
      else if (minutosParaInicio <= minutosAviso) situacion = 'proxima';
      return { ...r, situacion, minutos_para_inicio: minutosParaInicio };
    });

  const relevante = pendientes.find((r) => r.situacion === 'en_curso') ||
    pendientes.find((r) => r.situacion === 'proxima') ||
    null;

  const alerta = relevante
    ? {
        tipo: relevante.situacion,
        conflicto: estadoFisico === 'Ocupada',
        minutos_para_inicio: Math.max(relevante.minutos_para_inicio, 0),
        reserva_id: relevante.id,
        hora: relevante.hora,
        hora_fin: relevante.hora_fin,
        cliente: relevante.cliente,
        estado: relevante.estado
      }
    : null;

  return { reservas_hoy: pendientes, alerta };
}

module.exports = { resumirReservasDelDia };

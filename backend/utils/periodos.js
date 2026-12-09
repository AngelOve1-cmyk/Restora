/* =========================================================
   PERÍODOS DE LOS REPORTES
   Convierte los parámetros de la consulta en un rango de
   fechas (ambos extremos incluidos), el período anterior
   equivalente para comparar y la agrupación de la serie.

     periodo=dia            fecha=YYYY-MM-DD (por defecto hoy)
     periodo=semana         semana de lunes a domingo que contiene `fecha`
     periodo=mes            mes calendario que contiene `fecha`
     periodo=personalizado  desde=YYYY-MM-DD & hasta=YYYY-MM-DD

   Funciones puras (sin base de datos) para poder probarlas.
========================================================= */

const { esFechaValida, fechaLocal, sumarDias } = require('./tiempo');

const PERIODOS = ['dia', 'semana', 'mes', 'personalizado'];

// Rango personalizado máximo (un año, incluido el bisiesto)
const MAX_DIAS_PERSONALIZADO = 366;

// Hasta esta cantidad de días la serie se agrupa por día; más, por mes
const MAX_DIAS_SERIE_DIARIA = 92;

const aFecha = (texto) => {
  const [a, m, d] = texto.split('-').map(Number);
  return new Date(a, m - 1, d);
};

// Días entre dos fechas, ambos extremos incluidos
function diasEntre(desde, hasta) {
  return Math.round((aFecha(hasta) - aFecha(desde)) / 86400000) + 1;
}

function inicioDeSemana(fecha) {
  const diaSemana = (aFecha(fecha).getDay() + 6) % 7;   // lunes = 0
  return sumarDias(fecha, -diaSemana);
}

function rangoDelMes(fecha) {
  const d = aFecha(fecha);
  return {
    desde: fechaLocal(new Date(d.getFullYear(), d.getMonth(), 1)),
    hasta: fechaLocal(new Date(d.getFullYear(), d.getMonth() + 1, 0))
  };
}

/*
  Devuelve { valor } o { error, campo }.
  valor = { periodo, desde, hasta, dias, agrupacion, anterior: { desde, hasta } }
*/
function resolverPeriodo(consulta = {}, hoy = fechaLocal()) {
  const periodo = consulta.periodo || 'mes';
  if (!PERIODOS.includes(periodo)) {
    return { error: `Período no válido. Use: ${PERIODOS.join(', ')}`, campo: 'periodo' };
  }

  let desde;
  let hasta;
  let anterior;

  if (periodo === 'personalizado') {
    if (!esFechaValida(consulta.desde)) return { error: 'La fecha inicial no es válida (YYYY-MM-DD)', campo: 'desde' };
    if (!esFechaValida(consulta.hasta)) return { error: 'La fecha final no es válida (YYYY-MM-DD)', campo: 'hasta' };
    ({ desde, hasta } = consulta);
    if (desde > hasta) return { error: 'La fecha inicial no puede ser posterior a la final', campo: 'desde' };
    const dias = diasEntre(desde, hasta);
    if (dias > MAX_DIAS_PERSONALIZADO) {
      return { error: `El período no puede superar ${MAX_DIAS_PERSONALIZADO} días`, campo: 'hasta' };
    }
    // Mismo número de días inmediatamente antes
    anterior = { desde: sumarDias(desde, -dias), hasta: sumarDias(desde, -1) };
  } else {
    const fecha = consulta.fecha === undefined || consulta.fecha === '' ? hoy : consulta.fecha;
    if (!esFechaValida(fecha)) return { error: 'La fecha de referencia no es válida (YYYY-MM-DD)', campo: 'fecha' };

    if (periodo === 'dia') {
      desde = fecha;
      hasta = fecha;
      anterior = { desde: sumarDias(fecha, -1), hasta: sumarDias(fecha, -1) };
    } else if (periodo === 'semana') {
      desde = inicioDeSemana(fecha);
      hasta = sumarDias(desde, 6);
      anterior = { desde: sumarDias(desde, -7), hasta: sumarDias(desde, -1) };
    } else {
      ({ desde, hasta } = rangoDelMes(fecha));
      anterior = rangoDelMes(sumarDias(desde, -1));
    }
  }

  const dias = diasEntre(desde, hasta);
  let agrupacion = 'mes';
  if (dias === 1) agrupacion = 'hora';
  else if (dias <= MAX_DIAS_SERIE_DIARIA) agrupacion = 'dia';

  return { valor: { periodo, desde, hasta, dias, agrupacion, anterior } };
}

/*
  Límites para SQL: [inicio, fin) con fin = día siguiente a las 00:00.
  Así se incluye todo el último día sin depender de los segundos.
*/
function limitesSql({ desde, hasta }) {
  return [`${desde} 00:00:00`, `${sumarDias(hasta, 1)} 00:00:00`];
}

// Claves vacías de la serie, en orden, para rellenar los huecos con cero
function clavesDeSerie({ desde, hasta, agrupacion }) {
  const claves = [];
  if (agrupacion === 'hora') {
    for (let h = 0; h < 24; h += 1) claves.push(String(h).padStart(2, '0'));
  } else if (agrupacion === 'dia') {
    for (let f = desde; f <= hasta; f = sumarDias(f, 1)) claves.push(f);
  } else {
    let [a, m] = desde.split('-').map(Number);
    const fin = hasta.substring(0, 7);
    for (;;) {
      const clave = `${a}-${String(m).padStart(2, '0')}`;
      claves.push(clave);
      if (clave >= fin) break;
      m += 1;
      if (m > 12) { m = 1; a += 1; }
    }
  }
  return claves;
}

module.exports = {
  PERIODOS,
  MAX_DIAS_PERSONALIZADO,
  MAX_DIAS_SERIE_DIARIA,
  resolverPeriodo,
  limitesSql,
  clavesDeSerie,
  diasEntre
};

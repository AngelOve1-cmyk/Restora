/*
  Pruebas de integración de los tres ajustes:
    1. Duplicados por teléfono (advertir / bloquear / desactivar)
    2. Reservas por cerrar
    3. Reservas del día en GET /api/mesas
*/
const { describe, it, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const {
  pool,
  iniciarServidor,
  detenerServidor,
  api,
  limpiarBase,
  crearMesas,
  enDias,
  hoy,
  reservaBase,
  insertarDirecto,
  contarReservas
} = require('../helpers');

const config = require('../../config/reservas');
const { aMinutos, deMinutos, horaLocal } = require('../../utils/tiempo');

before(iniciarServidor);
after(detenerServidor);

beforeEach(async () => {
  await limpiarBase();
  await crearMesas();
});

const crear = (cambios) => api('POST', '/api/reservas', reservaBase(cambios));


/* =========================================================
   1. DUPLICADOS POR TELÉFONO
========================================================= */
describe('Duplicados por teléfono', () => {

  const TELEFONO = '809-555-7777';
  let existente;

  beforeEach(async () => {
    config.DUPLICADOS_TELEFONO = 'advertir';
    ({ body: { reserva: existente } } = await crear({
      cliente: 'Grupo Martínez', telefono: TELEFONO, mesa_id: 4, hora: '19:00', personas: 6
    }));
  });

  afterEach(() => {
    config.DUPLICADOS_TELEFONO = 'advertir';
  });

  describe('modo advertir (predeterminado)', () => {

    it('es el modo por defecto y se publica en /configuracion', async () => {
      const { body } = await api('GET', '/api/reservas/configuracion');
      assert.equal(body.duplicados_telefono, 'advertir');
      assert.equal(body.minutos_aviso_proxima, 30);
    });

    it('advierte con los datos de la reserva existente y no guarda nada', async () => {
      const { status, body } = await crear({ telefono: TELEFONO, mesa_id: 5, hora: '20:00' });

      assert.equal(status, 409);
      assert.equal(body.codigo, 'posible_duplicado');
      assert.equal(body.requiere_confirmacion, true);
      assert.equal(body.duplicados.length, 1);
      assert.deepEqual(
        { ...body.duplicados[0], fecha: undefined },
        {
          id: existente.id, cliente: 'Grupo Martínez', telefono: TELEFONO, fecha: undefined,
          hora: '19:00', hora_fin: '21:00', personas: 6, estado: 'Pendiente', mesa_numero: 4
        }
      );
      assert.match(body.mensaje, /Grupo Martínez, 19:00 a 21:00 en la Mesa 4/);
      assert.equal(await contarReservas(), 1);
    });

    it('detecta el mismo número escrito con otro formato o con +1', async () => {
      for (const telefono of ['(809) 555 7777', '+1 809.555.7777', '18095557777']) {
        const { status, body } = await crear({ telefono, mesa_id: 5, hora: '19:30' });
        assert.equal(status, 409, telefono);
        assert.equal(body.codigo, 'posible_duplicado');
      }
    });

    it('registra la reserva si el empleado confirma la advertencia', async () => {
      const { status, body } = await crear({
        telefono: TELEFONO, mesa_id: 5, hora: '19:00', personas: 6, confirmar_duplicados: [existente.id]
      });
      assert.equal(status, 201);
      assert.equal(body.reserva.mesa_numero, 5);
      assert.equal(await contarReservas(), 2);
    });

    it('no advierte si no hay solapamiento o si la otra reserva está cancelada', async () => {
      assert.equal((await crear({ telefono: TELEFONO, mesa_id: 5, hora: '21:00' })).status, 201);

      await api('PATCH', `/api/reservas/${existente.id}/estado`, { estado: 'Cancelada' });
      assert.equal((await crear({ telefono: TELEFONO, mesa_id: 2, hora: '19:00' })).status, 201);
    });

    it('un reenvío accidental de la confirmación (doble clic) no crea un duplicado más', async () => {
      const datos = reservaBase({ telefono: TELEFONO, mesa_id: 5, hora: '19:00', confirmar_duplicados: [existente.id] });

      const respuestas = await Promise.all([
        api('POST', '/api/reservas', datos),
        api('POST', '/api/reservas', datos)
      ]);
      assert.deepEqual(respuestas.map((r) => r.status).sort(), [201, 409]);
      assert.equal(await contarReservas(), 2);
    });

    it('la confirmación solo cubre las reservas que el empleado vio', async () => {
      // Se confirma el duplicado de la reserva existente y se registra en la Mesa 5
      const { body: { reserva: segunda } } = await crear({
        telefono: TELEFONO, mesa_id: 5, hora: '19:00', personas: 6, confirmar_duplicados: [existente.id]
      });

      // Repetir la MISMA confirmación hacia otra mesa: ahora hay un duplicado nuevo
      const { status, body } = await crear({
        telefono: TELEFONO, mesa_id: 2, hora: '19:00', confirmar_duplicados: [existente.id]
      });
      assert.equal(status, 409);
      assert.equal(body.codigo, 'posible_duplicado');
      assert.deepEqual(body.duplicados.map((d) => d.id), [existente.id, segunda.id]);
      assert.equal(await contarReservas(), 2);

      // Con ambas confirmadas sí se registra
      const r = await crear({
        telefono: TELEFONO, mesa_id: 2, hora: '19:00', confirmar_duplicados: [existente.id, segunda.id]
      });
      assert.equal(r.status, 201);
    });

    it('peticiones simultáneas del mismo teléfono en mesas distintas: solo una sin advertencia', async () => {
      const telefono = '829-000-1111';
      const respuestas = await Promise.all([1, 2, 3, 5].map((mesa_id) =>
        crear({ telefono, mesa_id, hora: '13:00', personas: 2 })
      ));

      assert.equal(respuestas.filter((r) => r.status === 201).length, 1);
      const advertidas = respuestas.filter((r) => r.status === 409);
      assert.equal(advertidas.length, 3);
      assert.ok(advertidas.every((r) => r.body.codigo === 'posible_duplicado'));
    });

    it('también advierte al editar una reserva hacia un horario solapado del mismo teléfono', async () => {
      const { body: { reserva: otra } } = await crear({ telefono: '809-111-2222', mesa_id: 5, hora: '19:00' });

      let r = await api('PUT', `/api/reservas/${otra.id}`, { ...otra, telefono: TELEFONO });
      assert.equal(r.status, 409);
      assert.equal(r.body.codigo, 'posible_duplicado');

      r = await api('PUT', `/api/reservas/${otra.id}`, { ...otra, telefono: TELEFONO, confirmar_duplicados: [existente.id] });
      assert.equal(r.status, 200);
      assert.equal(r.body.reserva.telefono, TELEFONO);
    });

    it('una reserva no se considera duplicada de sí misma al editarla', async () => {
      const r = await api('PUT', `/api/reservas/${existente.id}`, { ...existente, cliente: 'Grupo Martínez Lora' });
      assert.equal(r.status, 200);
    });

    it('rechaza confirmar_duplicados con formato inválido', async () => {
      const { status, body } = await crear({ telefono: TELEFONO, mesa_id: 5, confirmar_duplicados: 'si' });
      assert.equal(status, 400);
      assert.ok(body.errores.confirmar_duplicados);
    });

    it('el choque de mesa sigue teniendo prioridad y su propio código', async () => {
      const { status, body } = await crear({ telefono: TELEFONO, mesa_id: 4, hora: '20:00', confirmar_duplicados: [existente.id] });
      assert.equal(status, 409);
      assert.equal(body.codigo, 'mesa_ocupada');
    });
  });

  describe('modo bloquear', () => {
    it('rechaza aunque se envíe confirmación', async () => {
      config.DUPLICADOS_TELEFONO = 'bloquear';
      const { status, body } = await crear({
        telefono: TELEFONO, mesa_id: 5, hora: '19:00', confirmar_duplicados: [existente.id]
      });
      assert.equal(status, 409);
      assert.equal(body.codigo, 'telefono_duplicado');
      assert.equal(body.requiere_confirmacion, undefined);
      assert.equal(body.duplicados[0].id, existente.id);
      assert.equal(await contarReservas(), 1);
    });
  });

  describe('modo desactivar', () => {
    it('no comprueba duplicados por teléfono', async () => {
      config.DUPLICADOS_TELEFONO = 'desactivar';
      assert.equal((await crear({ telefono: TELEFONO, mesa_id: 5, hora: '19:00' })).status, 201);
      assert.equal(await contarReservas(), 2);
    });
  });

  it('los bloqueos por teléfono se liberan siempre (también tras errores)', async () => {
    // Una petición que falla dentro de la transacción no debe dejar el teléfono bloqueado
    await crear({ telefono: TELEFONO, mesa_id: 4, hora: '19:30' });            // 409 mesa ocupada
    const [[{ libre }]] = await pool.query(
      'SELECT IS_FREE_LOCK(?) AS libre', ['restora_test:tel:8095557777']
    );
    assert.equal(libre, 1);
  });
});


/* =========================================================
   2. RESERVAS POR CERRAR
========================================================= */
describe('GET /api/reservas/por-cerrar', () => {

  it('lista solo Pendientes/Confirmadas cuyo horario ya terminó, de la más antigua a la más reciente', async () => {
    const ayerConf = await insertarDirecto({ fecha: enDias(-1), hora: '20:00', estado: 'Confirmada', mesa_id: 2 });
    const anteayerPend = await insertarDirecto({ fecha: enDias(-2), hora: '13:00', estado: 'Pendiente', mesa_id: 3 });
    await insertarDirecto({ fecha: enDias(-1), hora: '14:00', estado: 'Cancelada', mesa_id: 4 });
    await insertarDirecto({ fecha: enDias(-1), hora: '15:00', estado: 'Completada', mesa_id: 4 });
    await insertarDirecto({ fecha: enDias(1), hora: '13:00', estado: 'Confirmada', mesa_id: 4 });

    const { status, body } = await api('GET', '/api/reservas/por-cerrar');
    assert.equal(status, 200);
    assert.deepEqual(body.map((r) => r.id), [anteayerPend, ayerConf]);
    assert.ok(body.every((r) => r.por_cerrar === true));
  });

  it('ofrece Completada y No asistió a una Confirmada, y respeta las reglas para una Pendiente', async () => {
    await insertarDirecto({ fecha: enDias(-1), hora: '20:00', estado: 'Confirmada', mesa_id: 2 });
    await insertarDirecto({ fecha: enDias(-1), hora: '13:00', estado: 'Pendiente', mesa_id: 3 });

    const { body } = await api('GET', '/api/reservas/por-cerrar');
    const pendiente = body.find((r) => r.estado === 'Pendiente');
    const confirmada = body.find((r) => r.estado === 'Confirmada');

    assert.deepEqual(confirmada.transiciones_permitidas, ['Pendiente', 'Completada', 'No asistió', 'Cancelada']);
    assert.deepEqual(pendiente.transiciones_permitidas, ['Confirmada', 'Cancelada']);

    // Las reglas de transición no cambian: Pendiente no pasa directo a Completada
    assert.equal((await api('PATCH', `/api/reservas/${pendiente.id}/estado`, { estado: 'Completada' })).status, 409);
  });

  it('al cerrarla desaparece de la lista; nada se cierra automáticamente', async () => {
    const id = await insertarDirecto({ fecha: enDias(-1), hora: '20:00', estado: 'Confirmada', mesa_id: 2 });

    // Consultar varias veces no cambia ningún estado
    await api('GET', '/api/reservas/por-cerrar');
    await api('GET', '/api/reservas');
    const [[{ estado }]] = await pool.query('SELECT estado FROM reservas WHERE id = ?', [id]);
    assert.equal(estado, 'Confirmada');

    assert.equal((await api('PATCH', `/api/reservas/${id}/estado`, { estado: 'No asistió' })).status, 200);
    assert.deepEqual((await api('GET', '/api/reservas/por-cerrar')).body, []);
  });

  it('el listado general marca por_cerrar en cada reserva', async () => {
    await insertarDirecto({ fecha: enDias(-1), hora: '20:00', estado: 'Confirmada', mesa_id: 2 });
    await crear({ mesa_id: 3 });   // futura

    const { body } = await api('GET', `/api/reservas?desde=${enDias(-3)}`);
    assert.deepEqual(body.map((r) => r.por_cerrar), [true, false]);
  });

  it('no captura /por-cerrar como si fuera un id', async () => {
    const { status, body } = await api('GET', '/api/reservas/por-cerrar');
    assert.equal(status, 200);
    assert.ok(Array.isArray(body));
  });
});


/* =========================================================
   3. RESERVAS DEL DÍA EN MESAS
   Dependen de la hora real: se insertan reservas relativas a
   "ahora" directamente en la base (sin el filtro de horario).
========================================================= */

const minutosAhora = aMinutos(horaLocal());
const horaRelativa = (delta) => deMinutos(minutosAhora + delta);
// Necesitamos poder poner reservas desde ahora-150 min hasta ahora+90 min dentro del día
const horarioUtil = minutosAhora >= 150 && minutosAhora + 90 <= 23 * 60 + 59;

describe('GET /api/mesas: estado físico y reservas del día', { skip: !horarioUtil && 'fuera del rango horario de la prueba (02:30-22:29)' }, () => {

  beforeEach(async () => {
    // Mesa 2: en curso (empezó hace 30 min) + otra más tarde
    await insertarDirecto({ fecha: hoy(), hora: horaRelativa(-30), mesa_id: 2, estado: 'Confirmada', cliente: 'En Curso' });
    // Mesa 3 (físicamente Ocupada): próxima en 20 min -> conflicto
    await insertarDirecto({ fecha: hoy(), hora: horaRelativa(20), mesa_id: 3, estado: 'Pendiente', cliente: 'Próxima' });
    // Mesa 4: más tarde (90 min) -> sin alerta
    await insertarDirecto({ fecha: hoy(), hora: horaRelativa(90), mesa_id: 4, estado: 'Confirmada', cliente: 'Más Tarde' });
    // Mesa 5: ya terminada (no se muestra), cancelada (no se muestra) y de mañana (no se muestra)
    await insertarDirecto({ fecha: hoy(), hora: horaRelativa(-150), mesa_id: 5, estado: 'Confirmada', cliente: 'Terminada' });
    await insertarDirecto({ fecha: hoy(), hora: horaRelativa(10), mesa_id: 5, estado: 'Cancelada', cliente: 'Cancelada' });
    await insertarDirecto({ fecha: enDias(1), hora: horaRelativa(0), mesa_id: 5, estado: 'Confirmada', cliente: 'Mañana' });
  });

  const obtener = async () => {
    const { status, body } = await api('GET', '/api/mesas');
    assert.equal(status, 200);
    return Object.fromEntries(body.map((m) => [m.id, m]));
  };

  it('conserva los campos originales de cada mesa', async () => {
    const mesas = await obtener();
    assert.deepEqual(
      { id: mesas[3].id, numero: mesas[3].numero, capacidad: mesas[3].capacidad, estado: mesas[3].estado },
      { id: 3, numero: 3, capacidad: 4, estado: 'Ocupada' }
    );
  });

  it('muestra solo reservas activas de hoy que no han terminado, con horario, cliente y estado', async () => {
    const mesas = await obtener();
    assert.deepEqual(mesas[1].reservas_hoy, []);
    assert.deepEqual(mesas[5].reservas_hoy, []);

    const [r] = mesas[4].reservas_hoy;
    assert.equal(r.cliente, 'Más Tarde');
    assert.equal(r.hora, horaRelativa(90));
    assert.equal(r.hora_fin, horaRelativa(210));
    assert.equal(r.estado, 'Confirmada');
    assert.equal(r.situacion, 'mas_tarde');
  });

  it('alerta de reserva en curso en una mesa físicamente disponible', async () => {
    const { alerta, estado } = (await obtener())[2];
    assert.equal(estado, 'Disponible', 'el estado físico no cambia');
    assert.equal(alerta.tipo, 'en_curso');
    assert.equal(alerta.cliente, 'En Curso');
    assert.equal(alerta.conflicto, false);
  });

  it('alerta de reserva próxima con conflicto si la mesa está ocupada', async () => {
    const { alerta } = (await obtener())[3];
    assert.equal(alerta.tipo, 'proxima');
    assert.equal(alerta.conflicto, true);
    assert.ok(alerta.minutos_para_inicio >= 19 && alerta.minutos_para_inicio <= 20);
    assert.equal(alerta.estado, 'Pendiente');
  });

  it('sin alerta si la reserva es más tarde que el margen de aviso', async () => {
    assert.equal((await obtener())[4].alerta, null);
  });

  it('las reservas no modifican el estado físico guardado', async () => {
    const [filas] = await pool.query('SELECT estado FROM mesas ORDER BY id');
    assert.deepEqual(filas.map((f) => f.estado), ['Disponible', 'Disponible', 'Ocupada', 'Disponible', 'Disponible']);
  });
});

/*
  Pruebas de integración del módulo de reservas.
  API HTTP real + MariaDB real (base restora_test).
*/
const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const {
  pool,
  iniciarServidor,
  detenerServidor,
  api,
  limpiarBase,
  crearMesas,
  hoy,
  enDias,
  telefonoUnico,
  reservaBase,
  insertarDirecto,
  contarReservas
} = require('../helpers');

const mysql = require('mysql2/promise');
const { conTransaccion } = require('../../utils/transaccion');

before(iniciarServidor);
after(detenerServidor);

beforeEach(async () => {
  await limpiarBase();
  await crearMesas();
});

const crear = (cambios) => api('POST', '/api/reservas', reservaBase(cambios));

async function estadosDeMesas() {
  const [filas] = await pool.query('SELECT id, estado FROM mesas ORDER BY id');
  return filas;
}


/* =========================================================
   CREAR
========================================================= */
describe('POST /api/reservas (crear)', () => {

  it('crea una reserva válida y la guarda en la base de datos', async () => {
    const { status, body } = await crear({ cliente: 'Laura Gómez', personas: 3, notas: 'Ventana' });

    assert.equal(status, 201);
    const r = body.reserva;
    assert.ok(r.id > 0);
    assert.equal(r.cliente, 'Laura Gómez');
    assert.equal(r.fecha, enDias(7));
    assert.equal(r.hora, '19:00');
    assert.equal(r.hora_fin, '21:00');
    assert.equal(r.estado, 'Pendiente');
    assert.equal(r.mesa_numero, 2);
    assert.equal(r.notas, 'Ventana');
    assert.deepEqual(r.transiciones_permitidas, ['Confirmada', 'Cancelada']);

    const [[fila]] = await pool.query(
      "SELECT cliente, fecha, TIME_FORMAT(hora,'%H:%i') hora, personas, mesa_id, estado FROM reservas WHERE id = ?",
      [r.id]
    );
    assert.deepEqual({ ...fila }, {
      cliente: 'Laura Gómez', fecha: enDias(7), hora: '19:00', personas: 3, mesa_id: 2, estado: 'Pendiente'
    });
  });

  it('acepta crear directamente como Confirmada', async () => {
    const { status, body } = await crear({ estado: 'Confirmada' });
    assert.equal(status, 201);
    assert.equal(body.reserva.estado, 'Confirmada');
  });

  it('NO cambia el estado físico de la mesa al reservar', async () => {
    const antes = await estadosDeMesas();
    await crear({ estado: 'Confirmada', mesa_id: 2 });
    await crear({ estado: 'Confirmada', mesa_id: 3, hora: '12:00' });
    assert.deepEqual(await estadosDeMesas(), antes);
  });

  it('devuelve 400 con errores por campo si faltan datos', async () => {
    const { status, body } = await api('POST', '/api/reservas', {});
    assert.equal(status, 400);
    for (const campo of ['cliente', 'telefono', 'fecha', 'hora', 'personas', 'mesa_id']) {
      assert.ok(body.errores[campo], `falta error de ${campo}`);
    }
    assert.equal(await contarReservas(), 0);
  });

  it('rechaza cantidades de personas inválidas', async () => {
    for (const personas of [0, -2, 51, 2.5, 'dos']) {
      const { status, body } = await crear({ personas });
      assert.equal(status, 400, `personas=${personas}`);
      assert.ok(body.errores.personas);
    }
  });

  it('rechaza fechas pasadas, inexistentes y demasiado lejanas', async () => {
    for (const fecha of [enDias(-1), '2026-02-30', enDias(91), 'mañana']) {
      const { status, body } = await crear({ fecha });
      assert.equal(status, 400, `fecha=${fecha}`);
      assert.ok(body.errores.fecha);
    }
    assert.equal((await crear({ fecha: enDias(90) })).status, 201);
  });

  it('respeta el horario de servicio', async () => {
    assert.equal((await crear({ hora: '10:59' })).status, 400);
    assert.equal((await crear({ hora: '21:01' })).status, 400);
    assert.equal((await crear({ hora: '11:00' })).status, 201);
    assert.equal((await crear({ hora: '21:00', mesa_id: 4 })).status, 201);
  });

  it('rechaza más personas que la capacidad de la mesa', async () => {
    const { status, body } = await crear({ mesa_id: 1, personas: 3 });   // mesa 1 = 2 personas
    assert.equal(status, 400);
    assert.match(body.errores.personas, /capacidad para 2/);
  });

  it('devuelve 404 si la mesa no existe', async () => {
    const { status, body } = await crear({ mesa_id: 999 });
    assert.equal(status, 404);
    assert.ok(body.errores.mesa_id);
  });

  it('solo acepta Pendiente o Confirmada como estado inicial', async () => {
    for (const estado of ['Cancelada', 'Completada', 'Reservada']) {
      assert.equal((await crear({ estado })).status, 400, estado);
    }
  });

  it('rechaza teléfonos inválidos y notas demasiado largas', async () => {
    assert.equal((await crear({ telefono: 'llamar luego' })).status, 400);
    assert.equal((await crear({ notas: 'x'.repeat(256) })).status, 400);
  });

  it('guarda texto con HTML tal cual (se escapa al mostrarlo)', async () => {
    const nombre = '<img src=x onerror=alert(1)>';
    const { status, body } = await crear({ cliente: nombre });
    assert.equal(status, 201);
    assert.equal(body.reserva.cliente, nombre);
  });

  it('responde 400 en JSON si el cuerpo no es JSON válido', async () => {
    const { status, body } = await api('POST', '/api/reservas', '{ esto no es json');
    assert.equal(status, 400);
    assert.ok(body.mensaje);
  });
});


/* =========================================================
   SOLAPAMIENTOS
========================================================= */
describe('Solapamientos de horario (duración 120 min)', () => {

  beforeEach(async () => {
    const { status } = await crear({ hora: '19:00', mesa_id: 2, estado: 'Confirmada' });
    assert.equal(status, 201);
  });

  it('rechaza con 409 una reserva que se solapa en la misma mesa', async () => {
    for (const hora of ['19:00', '20:00', '17:30', '20:59']) {
      const { status, body } = await crear({ hora, mesa_id: 2 });
      assert.equal(status, 409, `hora=${hora}`);
      assert.equal(body.conflicto.hora, '19:00');
      assert.equal(body.conflicto.hora_fin, '21:00');
    }
    assert.equal(await contarReservas(), 1);
  });

  it('acepta reservas que empiezan justo al terminar o terminan justo al empezar', async () => {
    assert.equal((await crear({ hora: '21:00', mesa_id: 2 })).status, 201);
    assert.equal((await crear({ hora: '17:00', mesa_id: 2 })).status, 201);
  });

  it('acepta la misma hora en otra mesa o en otra fecha', async () => {
    assert.equal((await crear({ hora: '19:00', mesa_id: 3 })).status, 201);
    assert.equal((await crear({ hora: '19:00', mesa_id: 2, fecha: enDias(8) })).status, 201);
  });

  it('una reserva cancelada libera el horario', async () => {
    const [[{ id }]] = await pool.query('SELECT id FROM reservas LIMIT 1');
    assert.equal((await api('PATCH', `/api/reservas/${id}/estado`, { estado: 'Cancelada' })).status, 200);
    assert.equal((await crear({ hora: '19:30', mesa_id: 2 })).status, 201);
  });

  it('reservas Completada / No asistió no bloquean la mesa', async () => {
    await insertarDirecto({ fecha: enDias(9), hora: '13:00', mesa_id: 4, estado: 'Completada' });
    await insertarDirecto({ fecha: enDias(9), hora: '15:00', mesa_id: 4, estado: 'No asistió' });
    assert.equal((await crear({ fecha: enDias(9), hora: '14:00', mesa_id: 4 })).status, 201);
  });

  it('advierte si el mismo teléfono tiene otra reserva solapada (aunque sea otra mesa)', async () => {
    const telefono = '(809) 777-1111';
    assert.equal((await crear({ telefono, hora: '13:00', mesa_id: 4 })).status, 201);

    // Mismo número escrito distinto, otra mesa, horario solapado
    const { status, body } = await crear({ telefono: '809.777.1111', hora: '14:00', mesa_id: 5 });
    assert.equal(status, 409);
    assert.equal(body.codigo, 'posible_duplicado');
    assert.match(body.mensaje, /teléfono/);

    // Sin solapamiento sí se permite
    assert.equal((await crear({ telefono, hora: '15:00', mesa_id: 5 })).status, 201);
  });
});


/* =========================================================
   CONCURRENCIA
========================================================= */
describe('Reservas simultáneas', () => {

  it('dos peticiones idénticas a la vez: exactamente una se guarda', async () => {
    const datos = reservaBase({ hora: '20:00', mesa_id: 4 });
    const respuestas = await Promise.all([
      api('POST', '/api/reservas', datos),
      api('POST', '/api/reservas', datos)
    ]);
    const codigos = respuestas.map((r) => r.status).sort();
    assert.deepEqual(codigos, [201, 409]);
    assert.equal(await contarReservas(), 1);
  });

  it('10 clientes distintos compiten por la misma mesa y horario: solo uno gana', async () => {
    const horas = ['19:00', '19:05', '19:10', '19:15', '19:20', '19:25', '19:30', '19:35', '19:40', '19:45'];
    const respuestas = await Promise.all(
      horas.map((hora) => crear({ hora, mesa_id: 5, telefono: telefonoUnico() }))
    );
    const creadas = respuestas.filter((r) => r.status === 201).length;
    const rechazadas = respuestas.filter((r) => r.status === 409).length;
    assert.equal(creadas, 1);
    assert.equal(rechazadas, 9);

    const [[{ n }]] = await pool.query('SELECT COUNT(*) n FROM reservas WHERE mesa_id = 5');
    assert.equal(n, 1);
  });

  it('varias ediciones simultáneas hacia la misma mesa y horario: solo una gana', async () => {
    const ids = [];
    for (const mesa_id of [1, 2, 3, 4]) {
      const { body } = await crear({ mesa_id, hora: '12:00' });
      ids.push(body.reserva.id);
    }

    const respuestas = await Promise.all(ids.map((id) =>
      api('PUT', `/api/reservas/${id}`, reservaBase({ mesa_id: 5, hora: '18:00', telefono: telefonoUnico() }))
    ));

    assert.equal(respuestas.filter((r) => r.status === 200).length, 1);
    assert.equal(respuestas.filter((r) => r.status === 409).length, 3);
    const [[{ n }]] = await pool.query('SELECT COUNT(*) n FROM reservas WHERE mesa_id = 5');
    assert.equal(n, 1);
  });
});


/* =========================================================
   DISPONIBILIDAD
========================================================= */
describe('GET /api/reservas/disponibilidad', () => {

  it('marca como no disponible la mesa con una reserva solapada', async () => {
    await crear({ mesa_id: 2, hora: '19:00' });

    const { status, body } = await api('GET', `/api/reservas/disponibilidad?fecha=${enDias(7)}&hora=20:00&personas=2`);
    assert.equal(status, 200);
    assert.equal(body.hora_fin, '22:00');
    assert.equal(body.mesas.length, 5);

    const mesa2 = body.mesas.find((m) => m.id === 2);
    assert.equal(mesa2.disponible, false);
    assert.equal(mesa2.motivo, 'Reservada de 19:00 a 21:00');

    const mesa3 = body.mesas.find((m) => m.id === 3);
    assert.equal(mesa3.disponible, true, 'una mesa físicamente Ocupada sí se puede reservar a futuro');
    assert.equal(mesa3.estado_fisico, 'Ocupada');
  });

  it('marca capacidad insuficiente según la cantidad de personas', async () => {
    const { body } = await api('GET', `/api/reservas/disponibilidad?fecha=${enDias(7)}&hora=13:00&personas=5`);
    const libres = body.mesas.filter((m) => m.disponible).map((m) => m.id);
    assert.deepEqual(libres, [4, 5]);
    assert.match(body.mesas[0].motivo, /Capacidad insuficiente/);
  });

  it('muestra libre un horario contiguo y respeta excluir (al editar)', async () => {
    const { body: creada } = await crear({ mesa_id: 2, hora: '19:00' });

    let { body } = await api('GET', `/api/reservas/disponibilidad?fecha=${enDias(7)}&hora=21:00`);
    assert.equal(body.mesas.find((m) => m.id === 2).disponible, true);

    ({ body } = await api('GET', `/api/reservas/disponibilidad?fecha=${enDias(7)}&hora=19:30&excluir=${creada.reserva.id}`));
    assert.equal(body.mesas.find((m) => m.id === 2).disponible, true);
  });

  it('valida los parámetros', async () => {
    assert.equal((await api('GET', '/api/reservas/disponibilidad')).status, 400);
    assert.equal((await api('GET', `/api/reservas/disponibilidad?fecha=${enDias(1)}&hora=23:30`)).status, 400);
  });
});


/* =========================================================
   LISTAR Y DETALLE
========================================================= */
describe('GET /api/reservas y /api/reservas/:id', () => {

  beforeEach(async () => {
    await crear({ cliente: 'Carlos Ruiz', fecha: enDias(3), hora: '20:00', mesa_id: 1 });
    await crear({ cliente: 'Ana Pérez', fecha: enDias(3), hora: '13:00', mesa_id: 2, estado: 'Confirmada' });
    await crear({ cliente: 'Beatriz Lora', fecha: enDias(5), hora: '12:00', mesa_id: 4, telefono: '829-111-2233' });
  });

  it('lista ordenado por fecha y hora', async () => {
    const { status, body } = await api('GET', '/api/reservas');
    assert.equal(status, 200);
    assert.deepEqual(body.map((r) => r.cliente), ['Ana Pérez', 'Carlos Ruiz', 'Beatriz Lora']);
  });

  it('filtra por fecha, estado, mesa, rango y texto', async () => {
    assert.equal((await api('GET', `/api/reservas?fecha=${enDias(3)}`)).body.length, 2);
    assert.equal((await api('GET', '/api/reservas?estado=Confirmada')).body.length, 1);
    assert.equal((await api('GET', '/api/reservas?mesa_id=4')).body.length, 1);
    assert.equal((await api('GET', `/api/reservas?desde=${enDias(4)}`)).body.length, 1);
    assert.equal((await api('GET', `/api/reservas?hasta=${enDias(4)}`)).body.length, 2);
    assert.equal((await api('GET', '/api/reservas?q=lora')).body[0].cliente, 'Beatriz Lora');
    assert.equal((await api('GET', '/api/reservas?q=829-111')).body.length, 1);
    assert.equal((await api('GET', '/api/reservas?q=%25')).body.length, 0, '% se busca literal');
  });

  it('rechaza filtros inválidos', async () => {
    assert.equal((await api('GET', '/api/reservas?estado=Reservada')).status, 400);
    assert.equal((await api('GET', '/api/reservas?fecha=ayer')).status, 400);
  });

  it('devuelve el detalle completo de una reserva', async () => {
    const { body: lista } = await api('GET', '/api/reservas?q=Ana');
    const { status, body } = await api('GET', `/api/reservas/${lista[0].id}`);
    assert.equal(status, 200);
    assert.equal(body.cliente, 'Ana Pérez');
    assert.equal(body.mesa_capacidad, 4);
    assert.equal(body.duracion_minutos, 120);
    assert.equal(body.eliminable, false, 'Confirmada no se elimina sin cancelar');
    assert.ok(body.creado_en && body.actualizado_en);
    // Futura: aún no se puede marcar Completada / No asistió
    assert.deepEqual(body.transiciones_permitidas, ['Pendiente', 'Cancelada']);
  });

  it('404 si no existe y 400 si el id no es válido', async () => {
    assert.equal((await api('GET', '/api/reservas/99999')).status, 404);
    assert.equal((await api('GET', '/api/reservas/abc')).status, 400);
  });

  it('los datos persisten: una conexión nueva e independiente los ve', async () => {
    const conexion = await mysql.createConnection({
      host: process.env.DB_HOST || 'localhost',
      user: process.env.DB_USER || 'root',
      password: process.env.DB_PASSWORD,
      database: 'restora_test'
    });
    const [[{ n }]] = await conexion.query('SELECT COUNT(*) n FROM reservas');
    await conexion.end();
    assert.equal(n, 3);
  });
});


/* =========================================================
   EDITAR
========================================================= */
describe('PUT /api/reservas/:id (editar)', () => {

  let reserva;
  beforeEach(async () => {
    ({ body: { reserva } } = await crear({ mesa_id: 2, hora: '19:00', estado: 'Confirmada' }));
  });

  const editar = (cambios, id = reserva.id) =>
    api('PUT', `/api/reservas/${id}`, { ...reserva, ...cambios });

  it('actualiza los datos y los guarda', async () => {
    const { status, body } = await editar({ cliente: 'Ana María Pérez', personas: 4, notas: 'Alergia al maní' });
    assert.equal(status, 200);
    assert.equal(body.reserva.cliente, 'Ana María Pérez');
    const [[fila]] = await pool.query('SELECT cliente, personas, notas FROM reservas WHERE id = ?', [reserva.id]);
    assert.deepEqual({ ...fila }, { cliente: 'Ana María Pérez', personas: 4, notas: 'Alergia al maní' });
  });

  it('no entra en conflicto consigo misma al mantener o desplazar un poco su horario', async () => {
    assert.equal((await editar({ cliente: 'Otro nombre' })).status, 200);
    assert.equal((await editar({ hora: '19:30' })).status, 200);
  });

  it('cambia de mesa a una libre sin tocar el estado físico de ninguna mesa', async () => {
    const antes = await estadosDeMesas();
    const { status, body } = await editar({ mesa_id: 4 });
    assert.equal(status, 200);
    assert.equal(body.reserva.mesa_numero, 4);
    assert.deepEqual(await estadosDeMesas(), antes);

    // La mesa anterior queda libre en ese horario
    assert.equal((await crear({ mesa_id: 2, hora: '19:00' })).status, 201);
  });

  it('rechaza mover la reserva a una mesa/horario ocupado y no deja cambios a medias', async () => {
    await crear({ mesa_id: 4, hora: '20:00' });
    const { status } = await editar({ mesa_id: 4, cliente: 'NO DEBE GUARDARSE' });
    assert.equal(status, 409);

    const [[fila]] = await pool.query('SELECT mesa_id, cliente FROM reservas WHERE id = ?', [reserva.id]);
    assert.equal(fila.mesa_id, 2);
    assert.equal(fila.cliente, 'Ana Pérez');
  });

  it('rechaza cambiar la hora para que se solape con otra reserva de la misma mesa', async () => {
    await crear({ mesa_id: 2, hora: '15:00' });
    assert.equal((await editar({ hora: '16:00' })).status, 409);
  });

  it('valida capacidad y datos al editar', async () => {
    assert.equal((await editar({ mesa_id: 1, personas: 3 })).status, 400);
    assert.equal((await editar({ fecha: enDias(-1) })).status, 400);
    assert.equal((await editar({ telefono: '' })).status, 400);
  });

  it('no cambia el estado aunque se envíe en el cuerpo', async () => {
    const { body } = await editar({ estado: 'Cancelada' });
    assert.equal(body.reserva.estado, 'Confirmada');
  });

  it('no permite editar reservas canceladas', async () => {
    await api('PATCH', `/api/reservas/${reserva.id}/estado`, { estado: 'Cancelada' });
    assert.equal((await editar({ cliente: 'X Y' })).status, 409);
  });

  it('permite corregir el teléfono de una reserva de hoy cuya hora ya pasó', async () => {
    const id = await insertarDirecto({ fecha: enDias(-1), hora: '12:00', mesa_id: 5, estado: 'Confirmada' });
    const { body: original } = await api('GET', `/api/reservas/${id}`);
    const { status } = await api('PUT', `/api/reservas/${id}`, { ...original, telefono: '809-999-0000' });
    assert.equal(status, 200);
  });

  it('404 si la reserva no existe', async () => {
    assert.equal((await editar({}, 99999)).status, 404);
  });
});


/* =========================================================
   CAMBIAR ESTADO
========================================================= */
describe('PATCH /api/reservas/:id/estado', () => {

  const cambiar = (id, estado) => api('PATCH', `/api/reservas/${id}/estado`, { estado });

  it('sigue el ciclo Pendiente -> Confirmada -> Pendiente -> Cancelada', async () => {
    const { body: { reserva } } = await crear();
    assert.equal((await cambiar(reserva.id, 'Confirmada')).status, 200);
    assert.equal((await cambiar(reserva.id, 'Pendiente')).status, 200);
    const { status, body } = await cambiar(reserva.id, 'Cancelada');
    assert.equal(status, 200);
    assert.equal(body.reserva.estado, 'Cancelada');
    assert.deepEqual(body.reserva.transiciones_permitidas, []);
  });

  it('rechaza transiciones no permitidas', async () => {
    const { body: { reserva } } = await crear();
    assert.equal((await cambiar(reserva.id, 'Completada')).status, 409);   // Pendiente -> Completada
    await cambiar(reserva.id, 'Cancelada');
    assert.equal((await cambiar(reserva.id, 'Confirmada')).status, 409);   // final
    assert.equal((await cambiar(reserva.id, 'Cancelada')).status, 409);    // mismo estado
  });

  it('solo permite Completada / No asistió cuando ya llegó la hora', async () => {
    const { body: { reserva } } = await crear({ estado: 'Confirmada' });
    const { status, body } = await cambiar(reserva.id, 'Completada');
    assert.equal(status, 409);
    assert.match(body.mensaje, /haya llegado la hora/);

    const pasada = await insertarDirecto({ fecha: enDias(-1), hora: '20:00', estado: 'Confirmada' });
    assert.equal((await cambiar(pasada, 'Completada')).status, 200);
    const otra = await insertarDirecto({ fecha: enDias(-1), hora: '13:00', estado: 'Confirmada', mesa_id: 4 });
    assert.equal((await cambiar(otra, 'No asistió')).status, 200);
  });

  it('valida el estado enviado', async () => {
    const { body: { reserva } } = await crear();
    assert.equal((await cambiar(reserva.id, 'Reservada')).status, 400);
    assert.equal((await api('PATCH', `/api/reservas/${reserva.id}/estado`, {})).status, 400);
    assert.equal((await cambiar(99999, 'Confirmada')).status, 404);
  });

  it('confirmar o cancelar no modifica el estado físico de la mesa', async () => {
    const antes = await estadosDeMesas();
    const { body: { reserva } } = await crear({ mesa_id: 3 });
    await cambiar(reserva.id, 'Confirmada');
    await cambiar(reserva.id, 'Cancelada');
    assert.deepEqual(await estadosDeMesas(), antes);
  });
});


/* =========================================================
   ELIMINAR
========================================================= */
describe('DELETE /api/reservas/:id', () => {

  it('elimina una reserva pendiente', async () => {
    const { body: { reserva } } = await crear();
    assert.equal((await api('DELETE', `/api/reservas/${reserva.id}`)).status, 200);
    assert.equal((await api('GET', `/api/reservas/${reserva.id}`)).status, 404);
    assert.equal(await contarReservas(), 0);
  });

  it('exige cancelar una reserva confirmada antes de eliminarla', async () => {
    const { body: { reserva } } = await crear({ estado: 'Confirmada' });
    const { status, body } = await api('DELETE', `/api/reservas/${reserva.id}`);
    assert.equal(status, 409);
    assert.match(body.mensaje, /cancelarse/);
    assert.equal(await contarReservas(), 1);

    await api('PATCH', `/api/reservas/${reserva.id}/estado`, { estado: 'Cancelada' });
    assert.equal((await api('DELETE', `/api/reservas/${reserva.id}`)).status, 200);
  });

  it('no modifica el estado físico de la mesa al eliminar', async () => {
    const antes = await estadosDeMesas();
    const { body: { reserva } } = await crear({ mesa_id: 3 });
    await api('DELETE', `/api/reservas/${reserva.id}`);
    assert.deepEqual(await estadosDeMesas(), antes);
  });

  it('404 si no existe', async () => {
    assert.equal((await api('DELETE', '/api/reservas/99999')).status, 404);
  });
});


/* =========================================================
   INTEGRIDAD EN LA BASE DE DATOS
========================================================= */
describe('Integridad de la base de datos', () => {

  it('las restricciones CHECK rechazan personas y estados inválidos', async () => {
    await assert.rejects(insertarDirecto({ personas: 0 }));
    await assert.rejects(insertarDirecto({ estado: 'Reservada' }));
  });

  it('el modo estricto rechaza textos demasiado largos en lugar de recortarlos', async () => {
    await assert.rejects(insertarDirecto({ cliente: 'x'.repeat(101) }), { code: 'ER_DATA_TOO_LONG' });
  });

  it('la clave foránea impide borrar una mesa con reservas (RESTRICT)', async () => {
    await crear({ mesa_id: 2 });
    await assert.rejects(pool.query('DELETE FROM mesas WHERE id = 2'), { code: 'ER_ROW_IS_REFERENCED_2' });
    assert.equal(await contarReservas(), 1);
  });

  it('una transacción que falla no deja cambios (ROLLBACK)', async () => {
    await assert.rejects(conTransaccion(async (conexion) => {
      await conexion.query("INSERT INTO mesas (numero, capacidad, estado) VALUES (99, 4, 'Disponible')");
      throw new Error('fallo simulado');
    }), /fallo simulado/);

    const [filas] = await pool.query('SELECT id FROM mesas WHERE numero = 99');
    assert.equal(filas.length, 0);
  });

  it('las fechas se devuelven como texto sin desplazamiento de zona horaria', async () => {
    const { body } = await crear({ fecha: enDias(10) });
    assert.equal(body.reserva.fecha, enDias(10));
    assert.equal(hoy().length, 10);
  });
});

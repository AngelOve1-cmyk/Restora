/*
  Regresión: los módulos de Mesas y Autenticación siguen funcionando
  después de los cambios del módulo de reservas.
*/
const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const {
  pool,
  iniciarServidor,
  detenerServidor,
  api,
  limpiarBase,
  crearMesas,
  reservaBase,
  contarReservas
} = require('../helpers');

before(iniciarServidor);
after(detenerServidor);

beforeEach(async () => {
  await limpiarBase();
  await crearMesas();
});

describe('Mesas (regresión)', () => {

  it('lista las mesas ordenadas por número', async () => {
    const { status, body } = await api('GET', '/api/mesas');
    assert.equal(status, 200);
    assert.deepEqual(body.map((m) => m.numero), [1, 2, 3, 4, 5]);
  });

  it('GET /api/mesas mantiene los campos originales y solo añade reservas_hoy y alerta', async () => {
    const { body } = await api('GET', '/api/mesas');
    assert.deepEqual(Object.keys(body[0]).sort(), ['alerta', 'capacidad', 'estado', 'id', 'numero', 'reservas_hoy']);
    assert.deepEqual(body[0].reservas_hoy, []);
    assert.equal(body[0].alerta, null);

    // GET /api/mesas/:id no cambia
    const { body: una } = await api('GET', '/api/mesas/1');
    assert.deepEqual(Object.keys(una).sort(), ['capacidad', 'estado', 'id', 'numero']);
  });

  it('crea, consulta, actualiza y elimina una mesa', async () => {
    let r = await api('POST', '/api/mesas', { numero: 10, capacidad: 4, estado: 'Disponible' });
    assert.equal(r.status, 201);
    const id = r.body.mesa.id;

    assert.equal((await api('GET', `/api/mesas/${id}`)).body.numero, 10);

    r = await api('PUT', `/api/mesas/${id}`, { numero: 10, capacidad: 6, estado: 'Ocupada' });
    assert.equal(r.status, 200);
    assert.equal(r.body.mesa.capacidad, 6);

    assert.equal((await api('DELETE', `/api/mesas/${id}`)).status, 200);
    assert.equal((await api('GET', `/api/mesas/${id}`)).status, 404);
  });

  it('mantiene la validación de número duplicado y campos obligatorios', async () => {
    assert.equal((await api('POST', '/api/mesas', { numero: 1, capacidad: 2, estado: 'Disponible' })).status, 400);
    assert.equal((await api('POST', '/api/mesas', { numero: 11 })).status, 400);
  });

  it('ya no acepta "Reservada" como estado físico de mesa', async () => {
    assert.equal((await api('POST', '/api/mesas', { numero: 12, capacidad: 2, estado: 'Reservada' })).status, 400);
    assert.equal((await api('PUT', '/api/mesas/1', { numero: 1, capacidad: 2, estado: 'Reservada' })).status, 400);
  });

  it('no elimina una mesa con reservas (409) y las reservas se conservan', async () => {
    const { status } = await api('POST', '/api/reservas', reservaBase({ mesa_id: 2 }));
    assert.equal(status, 201);

    const r = await api('DELETE', '/api/mesas/2');
    assert.equal(r.status, 409);
    assert.match(r.body.mensaje, /tiene reservas/);
    assert.equal(await contarReservas(), 1);
    assert.equal((await api('GET', '/api/mesas/2')).status, 200);
  });
});

describe('Autenticación (regresión)', () => {

  beforeEach(async () => {
    const hash = await bcrypt.hash('clave-de-prueba', 10);
    await pool.query(
      "INSERT INTO usuarios (nombre, email, password, rol) VALUES ('Prueba', 'prueba@restora.test', ?, 'Administrador')",
      [hash]
    );
  });

  it('inicia sesión con credenciales correctas', async () => {
    const { status, body } = await api('POST', '/api/auth/login', {
      email: 'Prueba@Restora.test', password: 'clave-de-prueba'
    });
    assert.equal(status, 200);
    assert.equal(body.usuario.email, 'prueba@restora.test');
    assert.equal(body.usuario.password, undefined, 'nunca devuelve el hash');
  });

  it('rechaza contraseña incorrecta, usuario inexistente y campos vacíos', async () => {
    assert.equal((await api('POST', '/api/auth/login', { email: 'prueba@restora.test', password: 'mala' })).status, 401);
    assert.equal((await api('POST', '/api/auth/login', { email: 'nadie@restora.test', password: 'x' })).status, 401);
    assert.equal((await api('POST', '/api/auth/login', {})).status, 400);
  });
});

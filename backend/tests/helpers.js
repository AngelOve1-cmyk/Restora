/*
  Utilidades para las pruebas de integración.

  Fuerza el uso de la base `restora_test` ANTES de cargar la app,
  y comprueba contra el servidor que realmente estamos conectados
  a ella antes de borrar nada.
*/
process.env.DB_NAME = 'restora_test';

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });

const app = require('../app');
const pool = require('../config/database');
const { fechaLocal, sumarDias } = require('../utils/tiempo');

const BASE_PRUEBAS = 'restora_test';

let servidor = null;
let urlBase = '';

async function iniciarServidor() {
  const [[{ base }]] = await pool.query('SELECT DATABASE() AS base');
  if (base !== BASE_PRUEBAS) {
    throw new Error(`Las pruebas solo pueden ejecutarse sobre ${BASE_PRUEBAS} (conectado a ${base})`);
  }

  await new Promise((resolver) => {
    servidor = app.listen(0, '127.0.0.1', resolver);
  });
  urlBase = `http://127.0.0.1:${servidor.address().port}`;
}

async function detenerServidor() {
  if (servidor) await new Promise((resolver) => servidor.close(resolver));
  await pool.end();
}

async function api(metodo, ruta, cuerpo) {
  const opciones = { method: metodo, headers: {} };
  if (cuerpo !== undefined) {
    opciones.headers['Content-Type'] = 'application/json';
    opciones.body = typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo);
  }
  const respuesta = await fetch(`${urlBase}${ruta}`, opciones);
  const texto = await respuesta.text();
  let body;
  try { body = JSON.parse(texto); } catch { body = texto; }
  return { status: respuesta.status, body };
}

// Vacía las tablas de restora_test (y SOLO de restora_test)
async function limpiarBase() {
  const conexion = await pool.getConnection();
  try {
    const [[{ base }]] = await conexion.query('SELECT DATABASE() AS base');
    if (base !== BASE_PRUEBAS) throw new Error('Limpieza bloqueada: no es la base de pruebas');

    await conexion.query('SET FOREIGN_KEY_CHECKS = 0');
    await conexion.query('TRUNCATE TABLE movimientos_inventario');
    await conexion.query('TRUNCATE TABLE pedido_detalle');
    await conexion.query('TRUNCATE TABLE pedidos');
    await conexion.query('TRUNCATE TABLE productos');
    await conexion.query('TRUNCATE TABLE categorias');
    await conexion.query('TRUNCATE TABLE reservas');
    await conexion.query('TRUNCATE TABLE mesas');
    await conexion.query('TRUNCATE TABLE usuarios');
    await conexion.query('SET FOREIGN_KEY_CHECKS = 1');
  } finally {
    conexion.release();
  }
}

/*
  Mesas de prueba (ids 1-5 tras TRUNCATE):
  id 1 cap 2 · id 2 cap 4 · id 3 cap 4 · id 4 cap 6 · id 5 cap 8
*/
async function crearMesas() {
  await pool.query(`
    INSERT INTO mesas (numero, capacidad, estado) VALUES
      (1, 2, 'Disponible'),
      (2, 4, 'Disponible'),
      (3, 4, 'Ocupada'),
      (4, 6, 'Disponible'),
      (5, 8, 'Disponible')
  `);
}

const hoy = () => fechaLocal();
const enDias = (dias) => sumarDias(hoy(), dias);

let contadorTelefono = 0;
function telefonoUnico() {
  contadorTelefono += 1;
  return `809-555-${String(1000 + contadorTelefono).slice(-4)}`;
}

function reservaBase(cambios = {}) {
  return {
    cliente: 'Ana Pérez',
    telefono: telefonoUnico(),
    fecha: enDias(7),
    hora: '19:00',
    personas: 2,
    mesa_id: 2,
    estado: 'Pendiente',
    ...cambios
  };
}

// Inserta sin pasar por la API (para reservas en el pasado, etc.)
async function insertarDirecto(datos) {
  const r = reservaBase(datos);
  const [resultado] = await pool.query(
    `INSERT INTO reservas (cliente, telefono, fecha, hora, personas, mesa_id, estado)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [r.cliente, r.telefono, r.fecha, r.hora, r.personas, r.mesa_id, r.estado]
  );
  return resultado.insertId;
}

async function contarReservas() {
  const [[{ n }]] = await pool.query('SELECT COUNT(*) AS n FROM reservas');
  return n;
}

module.exports = {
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
};

/*
  Crea (o recrea) la base de PRUEBAS `restora_test` a partir de
  database/restora.sql.

  Uso:  npm run test:preparar   (desde backend/)

  SEGURIDAD: este script solo puede tocar una base llamada
  exactamente `restora_test`. Nunca modifica la base `restora`.
*/
require('dotenv').config({ quiet: true });

const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');

const BASE_PRUEBAS = 'restora_test';
const ESQUEMA = path.join(__dirname, '..', '..', 'database', 'restora.sql');

async function prepararBaseTest() {
  const conexion = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD,
    charset: 'utf8mb4',
    multipleStatements: true
  });

  try {
    await conexion.query(`DROP DATABASE IF EXISTS \`${BASE_PRUEBAS}\``);
    await conexion.query(
      `CREATE DATABASE \`${BASE_PRUEBAS}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`
    );
    await conexion.query(`USE \`${BASE_PRUEBAS}\``);
    await conexion.query(fs.readFileSync(ESQUEMA, 'utf8'));

    const [tablas] = await conexion.query('SHOW TABLES');
    console.log(`Base ${BASE_PRUEBAS} creada con ${tablas.length} tablas desde database/restora.sql`);

  } finally {
    await conexion.end();
  }
}

prepararBaseTest().catch((error) => {
  console.error('No se pudo preparar la base de pruebas:', error.code || error.message);
  process.exit(1);
});

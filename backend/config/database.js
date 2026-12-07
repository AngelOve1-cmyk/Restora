const mysql = require('mysql2/promise');

/*
  Configuración de conexión.
  Los valores por defecto coinciden con la configuración original
  (localhost / root / restora), así que un .env que solo tenga
  DB_PASSWORD sigue funcionando igual que antes.
*/
const pool = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME || 'restora',
  waitForConnections: true,
  connectionLimit: 10,
  charset: 'utf8mb4',

  // Las columnas DATE se devuelven como texto 'YYYY-MM-DD'.
  // Evita que se conviertan a Date de JavaScript y cambien
  // de día según la zona horaria.
  dateStrings: ['DATE']
});

/*
  Modo estricto en cada conexión nueva: MariaDB rechaza valores
  inválidos o demasiado largos en lugar de recortarlos en silencio.
  (El evento entrega la conexión "callback"; la consulta queda en
  cola antes de cualquier otra que use esa conexión.)
*/
pool.on('connection', (conexion) => {
  conexion.query(
    "SET SESSION sql_mode = 'STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION'"
  );
});

module.exports = pool;

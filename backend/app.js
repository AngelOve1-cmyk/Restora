require('dotenv').config({ quiet: true });

const path = require('path');
const express = require('express');

const mesasRoutes = require('./routes/mesasRoutes');
const reservasRoutes = require('./routes/reservasRoutes');
const authRoutes = require('./routes/authRoutes');
const inventarioRoutes = require('./routes/inventarioRoutes');
const pedidosRoutes = require('./routes/pedidosRoutes');
const dashboardRoutes = require('./routes/dashboardRoutes');
const usuariosRoutes = require('./routes/usuariosRoutes');
const reportesRoutes = require('./routes/reportesRoutes');
const configuracionRoutes = require('./routes/configuracionRoutes');
const facturasRoutes = require('./routes/facturasRoutes');
const { requiereSesion, soloAdministrador } = require('./middleware/autenticacion');
const { cabecerasSeguridad, mismoOrigen } = require('./middleware/seguridad');

const app = express();
const PORT = Number(process.env.PORT) || 3000;

/*
  Seguridad (ver docs/seguridad.md):
  - La API y la página se sirven desde el mismo origen. No se habilita
    CORS: ningún otro sitio puede llamar a la API con la sesión.
  - Cabeceras de seguridad en todas las respuestas.
  - Las operaciones que modifican datos se rechazan si vienen de otro origen.
*/
app.disable('x-powered-by');
app.use(cabecerasSeguridad);
app.use('/api', mismoOrigen);
app.use(express.json({ limit: '100kb' }));


/*
  La página web (carpeta frontend) se sirve desde el mismo servidor:
  http://localhost:3000 abre el inicio de sesión. Así no hace falta
  un segundo servidor (Live Server) para probar la aplicación.
*/
app.get('/', (req, res) => {
  res.redirect('/login.html');
});

app.use(express.static(path.join(__dirname, '..', 'frontend')));

// Chart.js (dependencia npm) servido desde el mismo origen: la CSP no
// permite scripts de otros dominios.
const CHART_JS = path.join(path.dirname(require.resolve('chart.js')), 'chart.umd.min.js');
app.get('/vendor/chart.umd.min.js', (req, res) => {
  res.sendFile(CHART_JS, { maxAge: '7d' });
});

// Autenticación: login y logout son públicos; el resto exige sesión
app.use('/api/auth', authRoutes);

// A partir de aquí, toda la API exige una sesión válida
app.use('/api', requiereSesion);

app.use('/api/mesas', mesasRoutes);
app.use('/api/reservas', reservasRoutes);
app.use('/api/inventario', inventarioRoutes);
app.use('/api/pedidos', pedidosRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/usuarios', soloAdministrador, usuariosRoutes);
app.use('/api/reportes', soloAdministrador, reportesRoutes);
app.use('/api/configuracion', configuracionRoutes);
app.use('/api/facturas', facturasRoutes);

// Ruta de la API inexistente: JSON en lugar de la página de error de Express
app.use('/api', (req, res) => {
  res.status(404).json({ mensaje: 'Recurso no encontrado' });
});


/*
  Errores no capturados por los controladores (por ejemplo, un
  cuerpo JSON mal formado). Responde siempre en JSON.
*/
app.use((error, req, res, next) => {
  if (error.type === 'entity.parse.failed') {
    return res.status(400).json({ mensaje: 'El cuerpo de la petición no es un JSON válido' });
  }
  if (error.type === 'entity.too.large') {
    return res.status(413).json({ mensaje: 'La petición es demasiado grande' });
  }

  console.error(error);
  res.status(500).json({ mensaje: 'Error interno del servidor' });
});


// Solo escucha si se ejecuta directamente (node app.js).
// Las pruebas importan `app` y abren su propio puerto.
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Servidor de Restora ejecutándose en http://localhost:${PORT}`);
  });
}

module.exports = app;

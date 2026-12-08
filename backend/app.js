require('dotenv').config({ quiet: true });

const path = require('path');
const express = require('express');
const cors = require('cors');

const mesasRoutes = require('./routes/mesasRoutes');
const reservasRoutes = require('./routes/reservasRoutes');
const authRoutes = require('./routes/authRoutes');
const inventarioRoutes = require('./routes/inventarioRoutes');
const pedidosRoutes = require('./routes/pedidosRoutes');
const dashboardRoutes = require('./routes/dashboardRoutes');

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(cors());
app.use(express.json());


/*
  La página web (carpeta frontend) se sirve desde el mismo servidor:
  http://localhost:3000 abre el inicio de sesión. Así no hace falta
  un segundo servidor (Live Server) para probar la aplicación.
*/
app.get('/', (req, res) => {
  res.redirect('/login.html');
});

app.use(express.static(path.join(__dirname, '..', 'frontend')));

app.use('/api/mesas', mesasRoutes);
app.use('/api/reservas', reservasRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/inventario', inventarioRoutes);
app.use('/api/pedidos', pedidosRoutes);
app.use('/api/dashboard', dashboardRoutes);


/*
  Errores no capturados por los controladores (por ejemplo, un
  cuerpo JSON mal formado). Responde siempre en JSON.
*/
app.use((error, req, res, next) => {
  if (error.type === 'entity.parse.failed') {
    return res.status(400).json({ mensaje: 'El cuerpo de la petición no es un JSON válido' });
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

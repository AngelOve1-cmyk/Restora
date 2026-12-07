require('dotenv').config({ quiet: true });

const express = require('express');
const cors = require('cors');

const mesasRoutes = require('./routes/mesasRoutes');
const reservasRoutes = require('./routes/reservasRoutes');
const authRoutes = require('./routes/authRoutes');

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(cors());
app.use(express.json());


app.get('/', (req, res) => {
  res.send('Servidor de Restora funcionando');
});

app.use('/api/mesas', mesasRoutes);
app.use('/api/reservas', reservasRoutes);
app.use('/api/auth', authRoutes);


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

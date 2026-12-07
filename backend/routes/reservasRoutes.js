const express = require('express');

const router = express.Router();

const {
  obtenerConfiguracion,
  obtenerPorCerrar,
  obtenerReservas,
  obtenerDisponibilidad,
  obtenerReservaPorId,
  crearReserva,
  actualizarReserva,
  cambiarEstadoReserva,
  eliminarReserva
} = require('../controllers/reservasController');

// Las rutas fijas van antes de '/:id' para que Express no las
// interprete como un identificador.
router.get('/configuracion', obtenerConfiguracion);
router.get('/disponibilidad', obtenerDisponibilidad);
router.get('/por-cerrar', obtenerPorCerrar);

router.get('/', obtenerReservas);
router.get('/:id', obtenerReservaPorId);
router.post('/', crearReserva);
router.put('/:id', actualizarReserva);
router.patch('/:id/estado', cambiarEstadoReserva);
router.delete('/:id', eliminarReserva);

module.exports = router;

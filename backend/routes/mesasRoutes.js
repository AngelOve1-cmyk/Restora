const express = require('express');
const { soloAdministrador } = require('../middleware/autenticacion');

const router = express.Router();

const {
  obtenerMesas,
  obtenerMesaPorId,
  crearMesa,
  actualizarMesa,
  cambiarEstadoMesa,
  eliminarMesa
} = require('../controllers/mesasController');

// Consultar y cambiar el estado físico: cualquier usuario con sesión
router.get('/', obtenerMesas);
router.get('/:id', obtenerMesaPorId);
router.patch('/:id/estado', cambiarEstadoMesa);

// Estructura del salón (crear, editar número/capacidad, eliminar): Administrador
router.post('/', soloAdministrador, crearMesa);
router.put('/:id', soloAdministrador, actualizarMesa);
router.delete('/:id', soloAdministrador, eliminarMesa);

module.exports = router;

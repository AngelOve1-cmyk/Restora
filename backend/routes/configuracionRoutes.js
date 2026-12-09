const express = require('express');
const { obtenerConfiguracion, actualizarConfiguracion } = require('../controllers/configuracionController');
const { soloAdministrador } = require('../middleware/autenticacion');

// Consultar: cualquier usuario con sesión. Modificar: solo Administrador.
const router = express.Router();

router.get('/', obtenerConfiguracion);
router.put('/', soloAdministrador, actualizarConfiguracion);

module.exports = router;

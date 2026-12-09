const express = require('express');
const { login, logout, sesionActual, cambiarMiPassword } = require('../controllers/authController');
const { requiereSesion } = require('../middleware/autenticacion');

const router = express.Router();

// Públicas
router.post('/login', login);
router.post('/logout', logout);

// Con sesión
router.get('/sesion', requiereSesion, sesionActual);
router.patch('/password', requiereSesion, cambiarMiPassword);

module.exports = router;

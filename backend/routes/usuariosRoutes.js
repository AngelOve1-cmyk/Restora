const express = require('express');
const c = require('../controllers/usuariosController');

// Todas las rutas son solo para Administrador (se aplica en app.js)
const router = express.Router();

router.get('/', c.obtenerUsuarios);
router.get('/:id', c.obtenerUsuarioPorId);
router.post('/', c.crearUsuario);
router.put('/:id', c.actualizarUsuario);
router.patch('/:id/password', c.cambiarPasswordUsuario);

module.exports = router;

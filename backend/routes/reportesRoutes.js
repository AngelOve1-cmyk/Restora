const express = require('express');
const { reporteVentas, reporteProductos } = require('../controllers/reportesController');

// Solo Administrador (se aplica en app.js)
const router = express.Router();

router.get('/ventas', reporteVentas);
router.get('/productos', reporteProductos);

module.exports = router;

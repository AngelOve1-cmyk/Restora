const express = require('express');
const c = require('../controllers/inventarioController');

const router = express.Router();

router.get('/categorias', c.obtenerCategorias);
router.post('/categorias', c.crearCategoria);
router.put('/categorias/:id', c.actualizarCategoria);
router.delete('/categorias/:id', c.eliminarCategoria);

router.get('/alertas', c.obtenerAlertas);
router.get('/movimientos', c.obtenerMovimientos);

router.get('/productos', c.obtenerProductos);
router.get('/productos/:id', c.obtenerProductoPorId);
router.post('/productos', c.crearProducto);
router.put('/productos/:id', c.actualizarProducto);
router.delete('/productos/:id', c.eliminarProducto);
router.get('/productos/:id/movimientos', c.obtenerMovimientos);
router.post('/productos/:id/movimientos', c.registrarMovimiento);

module.exports = router;

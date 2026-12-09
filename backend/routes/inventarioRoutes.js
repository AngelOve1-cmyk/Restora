const express = require('express');
const c = require('../controllers/inventarioController');
const { soloAdministrador } = require('../middleware/autenticacion');

const router = express.Router();

/*
  Consultas: cualquier usuario con sesión (Pedidos necesita ver los
  productos y sus existencias).
  Cambios en el catálogo y en las existencias: Administrador.
*/
router.get('/categorias', c.obtenerCategorias);
router.get('/alertas', c.obtenerAlertas);
router.get('/movimientos', c.obtenerMovimientos);
router.get('/productos', c.obtenerProductos);
router.get('/productos/:id', c.obtenerProductoPorId);
router.get('/productos/:id/movimientos', c.obtenerMovimientos);

router.post('/categorias', soloAdministrador, c.crearCategoria);
router.put('/categorias/:id', soloAdministrador, c.actualizarCategoria);
router.delete('/categorias/:id', soloAdministrador, c.eliminarCategoria);

router.post('/productos', soloAdministrador, c.crearProducto);
router.put('/productos/:id', soloAdministrador, c.actualizarProducto);
router.delete('/productos/:id', soloAdministrador, c.eliminarProducto);
router.post('/productos/:id/movimientos', soloAdministrador, c.registrarMovimiento);

module.exports = router;

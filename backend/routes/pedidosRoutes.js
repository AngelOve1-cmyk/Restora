const express = require('express');
const c = require('../controllers/pedidosController');

const router = express.Router();

// Rutas fijas antes de /:id
router.get('/configuracion', c.obtenerConfiguracion);
router.get('/cocina', c.obtenerPedidosCocina);

router.get('/', c.obtenerPedidos);
router.get('/:id', c.obtenerPedidoPorId);
router.post('/', c.crearPedido);
router.put('/:id', c.actualizarPedido);
router.patch('/:id/estado', c.cambiarEstadoPedido);

module.exports = router;

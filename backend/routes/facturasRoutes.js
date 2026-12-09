const express = require('express');
const c = require('../controllers/facturasController');
const { soloAdministrador } = require('../middleware/autenticacion');

/*
  Facturación interna. Consultar, calcular y emitir: cualquier usuario
  con sesión (Administrador o Empleado). Anular: solo Administrador.
*/
const router = express.Router();

// Rutas fijas antes de /:id
router.get('/configuracion', c.obtenerConfiguracionFacturas);
router.get('/facturables', c.obtenerFacturables);
router.post('/vista-previa', c.vistaPrevia);

router.get('/', c.obtenerFacturas);
router.get('/:id', c.obtenerFacturaPorId);
router.post('/', c.emitirFactura);
router.post('/:id/anular', soloAdministrador, c.anularFactura);

module.exports = router;

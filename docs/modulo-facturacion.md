# Módulo de Facturación interna (segunda etapa, Fase 3)

Emisión, consulta, impresión y anulación de **facturas internas** de los pedidos entregados.

**Rama:** `feature/fase3-facturacion`, basada en `feature/fase1-cocina`.

**Base de datos:** requiere la migración 005 (ver [migracion-005.md](migracion-005.md)).

> **Documento interno.** Las facturas llevan la leyenda "Documento interno · no válido como comprobante fiscal". No son comprobantes fiscales (NCF / e-CF de la DGII): emitirlos exige secuencias autorizadas y transmisión electrónica, y eso no se ha implementado ni se asume.

## Reglas

- **Qué se factura:** solo pedidos **Entregados** que no tengan una factura vigente.
- **Factura individual:** cualquier pedido entregado, tenga mesa o no.
- **Cuenta de mesa:** varios pedidos en una factura, siempre que sean de **la misma mesa**. Los pedidos sin mesa se facturan por separado (400 `mesas_distintas`).
- **Límite:** hasta 50 pedidos por factura.
- **Un pedido no se factura dos veces:**
  - lo comprueba el servidor (409 `pedido_ya_facturado`, indicando en qué factura está);
  - y lo garantiza la base de datos con la clave única `(pedido_id, vigente)`.
- **Impuestos:** se toman de la [configuración del restaurante](configuracion.md): ITBIS %, servicio %, moneda y si los precios incluyen impuestos. No se asume ningún porcentaje: con la configuración inicial (0 %) el total es la suma de los pedidos.
- **Copia fija:** las líneas (descripción, cantidad y precio del pedido), los datos del restaurante, los porcentajes, la moneda y el número de mesa se copian al emitir. Si después cambian los precios o la configuración, la factura no cambia.
- **Líneas:** el mismo producto al mismo precio se agrupa en una sola línea, aunque venga de varios pedidos. Si el precio cambió entre pedidos, se muestran líneas separadas.
- **Numeración:** F-000001, F-000002… Es secuencial y sin huecos, también con emisiones simultáneas o fallidas.
- **Anulación:**
  - solo el **Administrador**, con un motivo de al menos 5 caracteres;
  - la factura no se borra: queda Anulada con fecha, autor y motivo, y conserva sus líneas y sus pedidos;
  - sus pedidos vuelven a estar pendientes de facturar y pueden facturarse de nuevo, con un número nuevo.

## Cálculo de importes

Lo hace [`backend/utils/importesFactura.js`](../backend/utils/importesFactura.js): trabaja en centavos enteros y redondea a 2 decimales (mitad hacia arriba). En los dos casos el ITBIS y el servicio se calculan sobre la misma base, y siempre se cumple `total = subtotal + itbis + servicio` (también lo exige un CHECK en la base de datos).

**Precios con impuestos incluidos** (valor inicial):
- el total es la suma de las líneas, así que no cambia;
- base = total / (1 + (ITBIS % + servicio %) / 100);
- ITBIS = base × ITBIS %, redondeado;
- servicio = base × servicio %, redondeado;
- subtotal = total − ITBIS − servicio.

**Precios sin impuestos:**
- el subtotal es la suma de las líneas;
- ITBIS = subtotal × ITBIS %;
- servicio = subtotal × servicio %;
- total = subtotal + ITBIS + servicio.

Ejemplos con ITBIS 18 % y servicio 10 % sobre RD$1,000.00:

| Precios | Subtotal | ITBIS | Servicio | Total |
|---|---|---|---|---|
| Sin impuestos | 1,000.00 | 180.00 | 100.00 | 1,280.00 |
| Con impuestos incluidos | 781.24 | 140.63 | 78.13 | 1,000.00 |

## Transacciones y concurrencia

La emisión es **una sola transacción** (`conTransaccion`):

1. Bloquea los pedidos (`FOR UPDATE`, en orden de id).
2. Comprueba estado, factura vigente y mesa.
3. Copia las líneas y la configuración, y calcula los importes.
4. Bloquea la fila de la secuencia y toma el número.
5. Inserta la factura, las líneas y los vínculos con los pedidos, y avanza la secuencia.

**Si algo falla, el `ROLLBACK` lo deshace todo:** no queda factura parcial, ni líneas, ni pedidos marcados, ni número consumido. Una prueba lo comprueba provocando un fallo real de la base de datos al vincular el segundo pedido.

**Emisiones simultáneas:**
- con un pedido en común, la segunda espera al bloqueo y recibe 409;
- de pedidos distintos, quedan en fila en la secuencia y reciben números consecutivos.

**Anulación:** bloquea la factura y después sus pedidos. Como ninguna operación toma los bloqueos en orden inverso, no hay interbloqueos.

Facturar **no modifica los pedidos** ni el inventario.

## Pantalla (`facturacion.html`)

**Acceso:** Administrador y Empleado. Enlace "Facturación" en el menú de todas las páginas.

**Pendientes de facturar:** pedidos entregados sin factura, agrupados por mesa.
- Se pueden marcar varios pedidos de una mesa; marcar uno de otra mesa reinicia la selección.
- Una barra resume la selección y ofrece "Facturar selección".
- Cada grupo tiene además un botón directo: "Facturar cuenta completa" o "Facturar pedido".

**Nueva factura:**
- Vista previa calculada por el servidor (`POST /api/facturas/vista-previa`): pedidos, líneas, subtotal, ITBIS y servicio (solo si su porcentaje es mayor que 0) y total, con una nota sobre cómo se aplican los impuestos.
- Campos:
  - cliente, opcional; si los pedidos tienen un mismo cliente, se propone;
  - RNC o cédula del cliente, opcional (9 u 11 dígitos);
  - método de pago, obligatorio: Efectivo, Tarjeta, Transferencia u Otro.

**Factura:**
- Documento con:
  - emisor (nombre, RNC, dirección y teléfono);
  - número, fecha, mesa, pedidos, método de pago y quién la emitió;
  - cliente;
  - líneas y totales;
  - leyenda y pie.
- Las facturas anuladas muestran un sello "ANULADA" y el motivo.
- Botones "Imprimir" y "Anular factura" (este solo para el Administrador).

**Listado:**
- Filtros: búsqueda por número (`F-000012` o `12`) o por cliente, estado y rango de fechas.
- Resumen con el total emitido, sin contar las anuladas.

**Impresión:** con [`print.css`](../frontend/css/print.css) sale solo la factura, sin menú, paneles ni ventanas, en una página. "Guardar como PDF" del navegador genera el PDF sin librerías adicionales.

**Integración con Pedidos:** el detalle de un pedido entregado muestra su factura, con el botón "Ver factura F-…", o "Pendiente de facturar" con el botón "Facturar", que abre la página con el pedido ya seleccionado.

## API (`/api/facturas`)

| Método y ruta | Acceso | Descripción |
|---|---|---|
| `GET /configuracion` | Con sesión | Estados, métodos de pago, máximo de pedidos y leyenda |
| `GET /facturables` | Con sesión | Pedidos Entregados sin factura vigente, por mesa (sin mesa al final) |
| `POST /vista-previa` | Con sesión | `{ pedido_ids }`: importes que se emitirían con la configuración actual. No guarda nada |
| `GET /?desde=&hasta=&estado=&q=` | Con sesión | Listado, de la más reciente a la más antigua (máximo 500) |
| `GET /:id` | Con sesión | Factura con `detalle` y `pedidos` |
| `POST /` | Con sesión | `{ pedido_ids, cliente_nombre?, cliente_rnc?, metodo_pago }` → 201 |
| `POST /:id/anular` | **Administrador** | `{ motivo }` → 200 |

**Respuestas de error:**
- 400: validación (`errores` por campo) o `mesas_distintas`;
- 403: anulación por un Empleado;
- 404: `pedido_inexistente` o factura inexistente;
- 409: `pedido_no_facturable`, `pedido_ya_facturado` (con `facturados`) o `factura_anulada`.

`GET /api/pedidos/:id` incluye `factura: { id, numero, numero_formateado }`, o `null` si el pedido no tiene factura vigente.

## Archivos

| Archivo | Contenido |
|---|---|
| `database/migraciones/005_facturacion.sql` | Tablas nuevas (ver [migracion-005.md](migracion-005.md)) |
| `backend/config/facturacion.js` | Reglas, métodos de pago, formato del número y leyenda |
| `backend/utils/importesFactura.js` | Cálculo de importes, en centavos |
| `backend/validators/facturasValidator.js` | Validación. El RNC se valida con `validarRnc`, compartido con Configuración |
| `backend/controllers/facturasController.js`, `backend/routes/facturasRoutes.js` | API |
| `frontend/facturacion.html`, `frontend/js/facturacion.js` | Pantalla |
| `frontend/css/styles.css` (sección "11c. Facturación"), `frontend/css/print.css` | Estilos |
| `backend/tests/unit/importesFactura.test.js` | 8 pruebas del cálculo |
| `backend/tests/integracion/facturacion.api.test.js` | 21 pruebas: permisos, reglas, impuestos, copia fija, numeración concurrente, atomicidad y anulación |
| `backend/tests/e2e/facturacion.e2e.js` | Prueba E2E de 13 pasos (`npm run test:e2e:facturacion`) |

## Fuera del alcance

- **Comprobantes fiscales** (NCF / e-CF).
- **Pagos parciales o divididos** y **descuentos**: una factura tiene un único método de pago.
- **Facturar pedidos no entregados** (por ejemplo, cobrar antes de servir): hoy solo se facturan pedidos Entregados.

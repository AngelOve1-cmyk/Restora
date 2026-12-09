# Módulo de Cocina (segunda etapa, Fase 1)

Pantalla para el personal de cocina. Muestra los pedidos en curso, permite avanzarlos con un clic e imprimir la comanda de cada uno. También se añadió el historial de estados al detalle de cada pedido.

**Rama:** `feature/fase1-cocina`, basada en `feature/fase0-cimientos`.

**Base de datos:** no hace falta ninguna migración nueva. Usa las tablas y columnas de la migración 004, ya aplicada a `restora`: `pedido_estados`, `pedidos.usuario_id` y `pedidos.entregado_en`.

## Pantalla de cocina (`cocina.html`)

- **Acceso:**
  - Administrador y Empleado, con sesión iniciada.
  - Enlace "Cocina" en el menú lateral de todas las páginas, en la sección Operación.
- **Tres columnas:**
  - Pendientes.
  - En preparación.
  - Listos para entregar.

  Cada columna muestra cuántos pedidos tiene. Dentro de cada columna, los pedidos van del más antiguo al más reciente, según la hora de creación.
- **Cada comanda muestra:**
  - el número de pedido;
  - la mesa o "Sin mesa", y el cliente;
  - los productos con sus cantidades;
  - las notas del pedido, resaltadas;
  - la hora del pedido y el tiempo de espera;
  - fuera de Pendiente, desde qué hora está en su estado actual, según el historial.
- **Espera larga:**
  - a partir de 15 minutos la etiqueta de tiempo pasa a ámbar;
  - a partir de 30 minutos pasa a rojo.

  Además del color, el icono cambia de reloj a alerta y el texto indica los minutos, así que el aviso no depende solo del color.
- **Actualización:**
  - cada 15 segundos, sin recargar la página;
  - solo con la pestaña visible, y otra vez al volver a ella;
  - botón "Actualizar" para hacerlo a mano.

  El texto "Actualizado a las …" indica la última carga. Si se pierde la conexión, lo avisa y sigue reintentando. Al repintar se conserva el foco del teclado.
- **Datos económicos:** la cocina no recibe precios ni totales.

## Avance de estados con un clic

| Estado actual | Botón | Nuevo estado |
|---|---|---|
| Pendiente | Empezar preparación | En preparación (descuenta existencias) |
| En preparación | Marcar listo | Listo |
| Listo | Marcar entregado | Entregado (fija `entregado_en`; sale del tablero) |

- **Mismas reglas que la página Pedidos:** se usa el endpoint existente `PATCH /api/pedidos/:id/estado`. Por tanto:
  - se aplican las mismas transiciones (no se puede saltar ni repetir un estado);
  - se bloquea el pedido con `FOR UPDATE`;
  - se descuentan las existencias en una transacción;
  - el cambio se anota en `pedido_estados` con el usuario de la sesión y la fecha.
- **Errores:** si el servidor rechaza el cambio (por ejemplo, por falta de existencias), se muestra su mensaje y el pedido no se mueve.
- **Doble clic:** el botón se deshabilita mientras se guarda. Aunque dos personas pulsen a la vez, solo se registra una transición; la otra recibe 409.
- **Cancelar:** se sigue haciendo desde la página Pedidos. La cocina no cancela pedidos.

## Comanda imprimible

- **Cómo se imprime:** el botón "Imprimir" de cada comanda genera el documento de ese pedido y abre el diálogo de impresión del navegador.
- **Qué sale en el papel:** solo la comanda, gracias a [`print.css`](../frontend/css/print.css):
  - el tablero lleva `.solo-pantalla` y la comanda `.solo-impresion`;
  - el menú y la cabecera ya se ocultaban.
- **Formato:** `.documento-ticket`, pensado para impresoras de tickets de 80 mm. Ocupa una sola página, comprobado con un PDF generado en la prueba E2E. En una impresora normal sale centrada.
- **Contenido:**
  - nombre del restaurante, tomado de Configuración;
  - número de pedido, destino, cliente, hora del pedido, estado y quién lo registró;
  - tabla de cantidades y productos, y total de artículos;
  - notas;
  - la leyenda "Documento interno de cocina · sin valor fiscal";
  - la hora de impresión.
- **Limpieza:** tras imprimir, la comanda se retira de la página (evento `afterprint`).

## Historial en el detalle del pedido (`pedidos.html`)

- **Datos nuevos en el detalle:**
  - "Registrado por": quién creó el pedido, o "No registrado" en los pedidos anteriores a la migración 004;
  - "Entregado": fecha de la venta, cuando la hay.
- **Sección "Historial de estados":** muestra los cambios en orden cronológico. Cada registro indica:
  - el estado anterior y el nuevo, o "Registrado como …" en el alta;
  - la fecha;
  - el usuario.
- **Usuario NULL:** el registro se muestra con el texto "Usuario no registrado".
- **Pedidos sin historial** (anteriores a la migración 004): se muestra "Sin registros: el pedido es anterior al historial de estados."

## API

| Método y ruta | Acceso | Descripción |
|---|---|---|
| `GET /api/pedidos/cocina` | Con sesión (ambos roles) | `{ generado_en, pedidos: [...] }` |

Cada pedido incluye:
- `id`, `mesa_id`, `mesa_numero`, `cliente`, `estado`, `notas`, `creado_en`;
- `usuario_id` y `usuario`;
- `estado_desde`: última entrada en el estado actual según `pedido_estados`, o `creado_en` si no hay historial;
- `articulos`;
- `detalle: [{ producto_id, producto, cantidad }]`;
- `transiciones_permitidas`.

Solo devuelve los estados Pendiente, En preparación y Listo, ordenados por `creado_en`, con un máximo de 200. Hace dos consultas en total, no una por pedido. `generado_en` permite al navegador calcular las esperas con la hora del servidor.

## Corrección: restricciones CHECK → HTTP 400

- **El problema:** con MariaDB, mysql2 identifica mal el error de una restricción CHECK incumplida (errno 4025). Le asigna el código de MySQL `ER_INNODB_AUTOEXTEND_SIZE_OUT_OF_RANGE`, así que `responderError` respondía **500**.
- **La corrección:** `esViolacionCheck()`, en [`backend/utils/errores.js`](../backend/utils/errores.js), lo reconoce por `errno` 4025 **junto con** SQLSTATE `23000`. También reconoce el código de MySQL 8 (3819).
- **Por qué no confunde errores:** el 4025 de MySQL es otro error y tiene SQLSTATE `HY000`, así que no se trata como un CHECK. El resto de errores (claves duplicadas, tablas inexistentes…) siguen respondiendo 500 como antes.

## Archivos

| Archivo | Cambio |
|---|---|
| `frontend/cocina.html`, `frontend/js/cocina.js` | Nuevos: pantalla de cocina y comanda |
| `frontend/css/styles.css` | Sección "11b. Cocina": tablero, comandas e historial |
| `frontend/css/print.css` | Estilos de la comanda impresa |
| `frontend/js/pedidos.js` | Historial, autor y fecha de entrega en el detalle |
| `frontend/*.html` | Enlace "Cocina" en el menú |
| `backend/controllers/pedidosController.js`, `backend/routes/pedidosRoutes.js` | `GET /api/pedidos/cocina` |
| `backend/utils/errores.js` | `esViolacionCheck()` |
| `backend/tests/integracion/cocina.api.test.js` | 15 pruebas |
| `backend/tests/e2e/cocina.e2e.js` | Prueba E2E de 12 pasos (`npm run test:e2e:cocina`) |

## Fuera del alcance de esta fase

- **Notas por línea de producto** (previstas en el plan inicial): requieren una columna nueva en `pedido_detalle`, es decir, una migración. Se dejaron fuera para no cambiar el esquema de `restora`. Las notas del pedido se muestran y se imprimen.
- **Tiempo real:** las actualizaciones usan consultas periódicas cada 15 segundos, no WebSockets.

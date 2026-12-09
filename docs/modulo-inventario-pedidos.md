# Módulos de Inventario y Pedidos

Inventario es la **única fuente** de productos y existencias. Pedidos no tiene un catálogo propio: cada línea de un pedido apunta a un producto de Inventario, y las existencias solo cambian a través de un único punto del backend (`backend/utils/existencias.js`), que siempre deja un movimiento en el historial.

## Inventario

### Funciones

| Función | Detalle |
|---|---|
| Productos | Registrar, editar, eliminar (si es seguro) y activar o desactivar. Campos: nombre (único), descripción, categoría, precio, cantidad, stock mínimo. |
| Categorías | Crear, renombrar y eliminar (solo si no tiene productos). |
| Movimientos | Entradas (suman) y salidas (restan) con motivo opcional. Una salida no puede dejar existencias negativas. |
| Historial | Cada cambio guarda la cantidad anterior, la nueva, el motivo y, si lo generó un pedido, el número del pedido. |
| Alertas | Producto activo con `cantidad <= stock_minimo` (o agotado). Aparecen en Inventario y en el Dashboard. |
| Búsqueda y filtros | Por texto (nombre o descripción), categoría, activos o desactivados y solo existencias bajas. |

### Reglas

- **La cantidad no se edita directamente.** Al crear el producto se indica la existencia inicial, que queda registrada como primera entrada. Después, la cantidad solo cambia con entradas, salidas o pedidos. Así el historial siempre explica la cantidad actual.
- **Eliminar un producto** solo es posible si no aparece en ningún pedido. Al eliminarlo se borra también su historial de movimientos. Si ya se usó en pedidos, se puede **desactivar**: deja de ofrecerse en Pedidos y se conserva todo el historial.
- **Precios** con un máximo de 2 decimales. El backend calcula en centavos (enteros) para evitar errores de redondeo.

## Pedidos

### Funciones

- Crear un pedido con uno o varios productos de Inventario y sus cantidades. Se asocia a una mesa o, sin mesa, al nombre del cliente (para llevar o barra).
- Subtotales y total calculados por el backend con el precio vigente del producto. El precio se **copia** en el pedido, así que cambiar después el precio en Inventario no altera los pedidos ya registrados.
- Listado con filtros: en curso, todos o un estado concreto; fecha de creación; mesa; búsqueda por cliente o número.
- Detalle con líneas, total, fechas y estado del inventario. Fecha y hora se guardan en `creado_en` y `actualizado_en`.
- Trazabilidad (migración 004):
  - el pedido guarda **quién lo registró** (`usuario_id`; en la API, `usuario`) y la **fecha de entrega** (`entregado_en`);
  - cada cambio de estado, incluido el alta, queda en `pedido_estados` con el estado anterior, el nuevo, el usuario y la fecha;
  - `GET /api/pedidos/:id` devuelve ese `historial`;
  - los movimientos de inventario guardan también su autor.
- Edición de mesa, cliente, notas y productos mientras el pedido está **Pendiente**.

### Estados y existencias

```
Pendiente ──► En preparación ──► Listo ──► Entregado
    │               │              │
    └───────────────┴──────────────┴──► Cancelado
```

| Transición | Efecto en Inventario |
|---|---|
| Crear o editar (Pendiente) | Ninguno. Solo se comprueba que haya existencias suficientes en ese momento y que los productos estén activos. |
| Pendiente → En preparación (confirmar) | **Se descuentan** las existencias de todas las líneas. Si falta alguna, no se descuenta ninguna y el pedido sigue Pendiente (todo o nada). |
| En preparación / Listo → Cancelado | **Se devuelven** las existencias descontadas (movimientos de entrada "Devolución por cancelación"). |
| Pendiente → Cancelado | Ninguno, porque no se había descontado nada. |
| Listo → Entregado | Ninguno. Estado final. |

`Entregado` y `Cancelado` son estados finales. No se permiten saltos (por ejemplo, de Pendiente a Entregado) ni volver atrás. Los pedidos no se eliminan: se cancelan y quedan como historial.

La columna `pedidos.existencias_descontadas` indica si las existencias del pedido están descontadas en ese momento. Impide descontar o devolver dos veces.

## Transacciones y concurrencia

Toda operación que cambia existencias se ejecuta dentro de `conTransaccion()` (READ COMMITTED, COMMIT o ROLLBACK):

1. Se bloquea el **pedido** con `SELECT … FOR UPDATE`. Dos confirmaciones simultáneas del mismo pedido se ponen en fila: la segunda ve que ya está "En preparación" y responde 409, sin descontar de nuevo.
2. Se bloquean los **productos** con `SELECT … FOR UPDATE`, **siempre en orden de id**, para evitar interbloqueos.
3. Se comprueban las existencias con los datos bloqueados y se actualizan.
4. Si algo falla, el ROLLBACK deshace todo.

Además, la base tiene restricciones `CHECK (cantidad >= 0)` como última protección.

Pruebas que lo verifican (en `restora_test`):
- Dos pedidos que piden 3 unidades de un producto con 5: solo uno se confirma y quedan 2.
- Cinco confirmaciones simultáneas del mismo pedido: descuenta una sola vez.
- Seis salidas simultáneas de 3 unidades con 10 en existencia: se aceptan 3 y queda 1.

Si se quita el `FOR UPDATE` de los productos, las pruebas de concurrencia sobre un mismo producto fallan (se comprobó con una prueba de mutación).

## API

### Inventario (`/api/inventario`)

| Método y ruta | Descripción |
|---|---|
| `GET /categorias` | Lista con número de productos |
| `POST /categorias` · `PUT /categorias/:id` · `DELETE /categorias/:id` | 409 si se borra una categoría con productos o se repite un nombre |
| `GET /productos?q=&categoria_id=&estado=&bajo_stock=1` | `estado`: `activos` (por defecto), `inactivos` o `todos`. `categoria_id=sin` devuelve los que no tienen categoría |
| `GET /productos/:id` | Incluye `bajo_stock`, `agotado` y `eliminable` |
| `POST /productos` | `{ nombre, descripcion?, categoria_id?, precio, cantidad?, stock_minimo? }` |
| `PUT /productos/:id` | Igual sin `cantidad`, más `activo` |
| `DELETE /productos/:id` | 409 `producto_en_pedidos` si aparece en pedidos |
| `POST /productos/:id/movimientos` | `{ tipo: 'Entrada' \| 'Salida', cantidad, motivo? }`. 409 `existencias_insuficientes` |
| `GET /productos/:id/movimientos` · `GET /movimientos?producto_id=&tipo=&limite=` | Historial, el más reciente primero |
| `GET /alertas` | Productos activos en o bajo el mínimo |

### Pedidos (`/api/pedidos`)

| Método y ruta | Descripción |
|---|---|
| `GET /configuracion` | Estados, transiciones y límites |
| `GET /?estado=&fecha=&mesa_id=&q=` | `estado=activos` devuelve Pendiente, En preparación y Listo |
| `GET /cocina` | Pedidos en curso para la pantalla de cocina, con sus líneas. Ver [modulo-cocina.md](modulo-cocina.md) |
| `GET /:id` | Incluye `detalle`, `editable` y `transiciones_permitidas` |
| `POST /` | `{ mesa_id?, cliente?, notas?, productos: [{ producto_id, cantidad }] }`. Requiere mesa o cliente. Un producto repetido suma sus cantidades |
| `PUT /:id` | Mismo cuerpo. Solo si está Pendiente (si no, 409 `pedido_no_editable`) |
| `PATCH /:id/estado` | `{ estado }`. 409 `transicion_no_permitida`, `existencias_insuficientes` (con `faltantes`) o `transicion_duplicada`. Registra el cambio en el historial y, al entregar, `entregado_en`, en la misma transacción |

Las respuestas de pedidos incluyen `usuario_id`, `usuario` (nombre de quien lo registró, o `null` en los pedidos anteriores a la migración 004) y `entregado_en`. `GET /:id` incluye además `historial`: `[{ estado_anterior, estado_nuevo, usuario_id, usuario, creado_en }]`. Los movimientos (`GET .../movimientos`) incluyen `usuario_id` y `usuario`.

### Dashboard

`GET /api/dashboard/resumen` devuelve:
- pedidos de hoy (sin cancelados), pedidos en curso e importe entregado;
- reservas activas de hoy y reservas por cerrar;
- mesas ocupadas;
- alertas de inventario;
- actividad reciente (pedidos, reservas y movimientos).

## Archivos

| Archivo | Rol |
|---|---|
| `database/migraciones/002_inventario_pedidos.sql` | Tablas nuevas |
| `backend/config/pedidos.js` | Estados, transiciones y estado que descuenta |
| `backend/utils/existencias.js` | Bloqueo de productos y único punto que cambia existencias (exige el usuario que hace el movimiento) |
| `backend/utils/historialPedidos.js` | Registro y consulta del historial de estados (misma transacción, exige el usuario) |
| `backend/validators/comunes.js`, `inventarioValidator.js`, `pedidosValidator.js` | Validación |
| `backend/controllers/inventarioController.js`, `pedidosController.js`, `dashboardController.js` | Lógica |
| `backend/routes/inventarioRoutes.js`, `pedidosRoutes.js`, `dashboardRoutes.js` | Rutas |
| `frontend/inventario.html`, `pedidos.html`, `dashboard.html` | Páginas |
| `frontend/js/comun.js` | Utilidades compartidas (peticiones, DOM seguro, moneda) |
| `frontend/js/inventario.js`, `pedidos.js`, `dashboard.js` | Lógica de cada página |
| `backend/tests/integracion/inventario.pedidos.api.test.js` | 17 pruebas de integración y concurrencia |
| `backend/tests/integracion/historial.trazabilidad.test.js` | 15 pruebas: historial, atomicidad (ROLLBACK), concurrencia, `entregado_en` y autores |
| `frontend/cocina.html`, `frontend/js/cocina.js` | Pantalla de cocina (Fase 1, ver [modulo-cocina.md](modulo-cocina.md)) |

El detalle del pedido (`pedidos.html`) muestra quién lo registró, la fecha de entrega y el historial de estados. Los registros sin usuario aparecen como "Usuario no registrado".

## Limitaciones conocidas

- **Un pedido Pendiente no reserva existencias.** Dos pedidos pendientes pueden contar con las mismas unidades. Al confirmar, el segundo recibe un 409 claro con lo que falta. Es una decisión deliberada: así no se bloquea inventario con pedidos que quizá no se confirmen.
- **Al cancelar un pedido ya preparado se devuelven sus existencias**, aunque en la realidad parte del producto se haya consumido. Si hubo pérdida, se registra después una salida con motivo "merma".
- El inventario cuenta **unidades enteras** del producto vendido. No hay recetas (descontar ingredientes por plato) ni unidades fraccionarias (kg, litros).
- Crear un pedido para una mesa **no cambia** el estado físico de la mesa (Disponible u Ocupada); se sigue cambiando en Mesas.
- (Resuelto en la etapa de seguridad) La API exige sesión, y los cambios en Inventario (productos, categorías, entradas y salidas) son solo para el rol Administrador. Ver [seguridad.md](seguridad.md).
- El Dashboard muestra datos del día. Los reportes por período y de productos más vendidos están en [modulo-reportes.md](modulo-reportes.md).
- Los pedidos y movimientos anteriores a la migración 004 no tienen autor ni historial: no se conocen y no se inventan.

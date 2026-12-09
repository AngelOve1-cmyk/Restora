# Reportes y estadísticas

Página **Reportes** (`frontend/reportes.html`), solo para el rol **Administrador**.
Todos los datos se calculan en MariaDB a partir de los pedidos reales; la
página no contiene datos de ejemplo.

## Qué se considera una venta

| Regla | Detalle |
|---|---|
| Solo pedidos **Entregado** | Los pedidos `Cancelado` no son ventas. Tampoco los que siguen en curso (`Pendiente`, `En preparación`, `Listo`) |
| Fecha de la venta = momento de la entrega | Se usa `pedidos.entregado_en` (migración 004), que se fija al pasar a Entregado y no cambia después. Antes se usaba `actualizado_en`; la migración copió ese mismo valor en los pedidos ya entregados, así que los reportes históricos no cambian. Una modificación posterior de la fila ya no puede mover una venta de día |
| Importe | `pedidos.total` para las ventas y `pedido_detalle.subtotal` para cada producto. Son los precios del momento del pedido: cambiar un precio en Inventario no altera los reportes anteriores |
| Ticket promedio | Ingresos ÷ pedidos entregados, calculado en centavos y redondeado a 2 decimales |
| Pedidos por estado | Usa la **fecha de creación**: pedidos registrados en el período y su estado actual. Sirve para ver cuántos se cancelaron o siguen en curso |

Ejemplo: un pedido creado el 11 a las 23:50 y entregado el 12 a las 00:10 cuenta como venta del día 12.

## Períodos

| Período | Rango | Se compara con | Agrupación del gráfico |
|---|---|---|---|
| Día | La fecha elegida (por defecto, hoy) | El día anterior | Por hora |
| Semana | Lunes a domingo de la semana que contiene la fecha | La semana anterior | Por día |
| Mes | Mes calendario que contiene la fecha | El mes anterior completo | Por día |
| Personalizado | `desde` – `hasta`, ambos incluidos, máximo 366 días | Los mismos días inmediatamente antes | Por día (hasta 92 días) o por mes |

Los botones ‹ › avanzan o retroceden un período. Las fechas se interpretan en la
hora local del servidor, igual que en Reservas y en el Dashboard.

## Interfaz

- **Tarjetas:** ingresos, pedidos entregados, ticket promedio y unidades vendidas. Cada una muestra la variación respecto al período anterior; la de unidades indica además los cancelados y su importe, que no se incluyen.
- **Evolución de las ventas:** gráfico de líneas que compara el período actual (línea continua) con el anterior (línea discontinua). Puede mostrar ingresos o número de pedidos. Los intervalos que todavía no han ocurrido quedan sin dibujar, en lugar de aparecer como cero. Con "Ver datos en tabla" se consultan los valores exactos.
- **Productos más vendidos:** los 10 primeros, ordenados por cantidad o por ingresos, con una tabla de detalle (cantidad, % de unidades, ingresos, % de ingresos, pedidos y precio promedio). Los porcentajes se calculan sobre el total de **todos** los productos vendidos en el período.
- **Pedidos por estado:** barras con la distribución de los pedidos registrados en el período.

Al cambiar de período solo se piden los datos nuevos a la API; la página no se recarga. El período queda en la URL (`reportes.html?periodo=mes&fecha=2026-12-01`), así que al recargar o compartir el enlace se conserva la vista.

## Endpoints

Requieren sesión (401 sin ella) y rol Administrador (403 para Empleado).

| Método y ruta | Parámetros | Respuesta |
|---|---|---|
| `GET /api/reportes/ventas` | `periodo` (`dia`, `semana`, `mes`, `personalizado`; por defecto `mes`), `fecha` o bien `desde` y `hasta` (YYYY-MM-DD) | `periodo`; `resumen` (pedidos_entregados, ingresos, ticket_promedio, unidades_vendidas, pedidos_registrados, pedidos_cancelados, importe_cancelado); `anterior` (rango, totales y serie); `variacion` (% de ingresos, pedidos y ticket; `null` si el período anterior es 0); `serie`; `estados` |
| `GET /api/reportes/productos` | Los mismos del período, más `orden` (`cantidad` o `ingresos`) y `limite` (1–50, por defecto 10) | `totales` (productos_distintos, unidades, ingresos); `productos` (posición, nombre, categoría, cantidad, ingresos, pedidos, precio_promedio, porcentaje_unidades, porcentaje_ingresos) |

Los parámetros no válidos responden 400 con `mensaje` y `errores` por campo.

## Rendimiento

- Cada reporte ejecuta pocas consultas agregadas (4 para ventas y 2 para productos), en paralelo. El período actual y el anterior se resuelven juntos con `GROUP BY` en lugar de una consulta por día.
- Los filtros de fecha son rangos `>= inicio AND < fin` sobre la columna, sin funciones, de modo que MariaDB puede usar los índices (`idx_pedidos_estado`, `idx_pedidos_creado` y la clave de `pedido_detalle`).
- Los intervalos sin ventas los completa el servidor con ceros; no se consultan uno a uno.

## Base de datos

No hizo falta ninguna migración: el módulo usa las tablas existentes (`pedidos`, `pedido_detalle`, `productos` y `categorias`).

**Aplicado en la Fase 0 de la segunda etapa (migración 004, probada en `restora_test`):** `pedidos.entregado_en`, rellenada desde `actualizado_en` para los pedidos ya entregados, y el índice `(estado, entregado_en)`. La fecha de entrega ya no depende de que un pedido entregado nunca vuelva a actualizarse. El Dashboard ("Ventas de hoy") usa el mismo criterio: pedidos **entregados hoy**. Antes contaba los pedidos creados hoy que ya estaban entregados.

## Archivos

| Archivo | Contenido |
|---|---|
| `backend/utils/periodos.js` | Cálculo de rangos, período anterior y agrupación (funciones puras) |
| `backend/controllers/reportesController.js` | Consultas y cálculos |
| `backend/routes/reportesRoutes.js` | Rutas (se montan con `soloAdministrador` en `app.js`) |
| `frontend/reportes.html`, `frontend/js/reportes.js` | Página, tarjetas, tablas y gráficos |
| `frontend/css/styles.css` | Sección "REPORTES" |
| `backend/tests/unit/periodos.test.js` | Pruebas de los períodos |
| `backend/tests/integracion/reportes.api.test.js` | Cálculos con datos conocidos, filtros, cancelados y permisos |

## Gráficos

Se usa Chart.js 4, instalado con npm (`backend/node_modules/chart.js`) y publicado por el backend en `/vendor/chart.umd.min.js`. No se carga desde un CDN porque la CSP (`script-src 'self'`) lo impediría.

Colores: `#0f7ea6` para el período actual y `#d9731f` para el anterior. Se comprobaron el contraste y la diferencia para personas con daltonismo, y el período anterior también se distingue porque su línea es discontinua.

# Roadmap Técnico - Restora

## Etapa 1 - Configuración inicial
- Crear estructura del proyecto.
- Configurar Git y GitHub.
- Preparar entorno de desarrollo.
- Configurar Node.js y MySQL.

## Etapa 2 - Diseño de interfaces
- Login.
- Dashboard.
- Mesas.
- Reservas.
- Pedidos.
- Inventario.
- Rediseño visual completo (diciembre 2026): sistema visual compartido, modales,
  confirmaciones propias, avisos flotantes y diseño adaptable en las 9 páginas.
  Ver [diseno-visual.md](diseno-visual.md).

## Etapa 3 - Usuarios y acceso
- Inicio de sesión.
- Roles.
- Permisos.
- Estado (diciembre 2026): completo en la rama `feature/seguridad`. Sesiones
  en el servidor, API protegida, roles Administrador y Empleado,
  administración de usuarios. Migración 003 aplicada a `restora` el
  09/12/2026. Ver [seguridad.md](seguridad.md).

## Etapa 4 - Mesas y reservas
- Registrar mesas.
- Cambiar estado de mesas.
- Crear reservas.
- Modificar reservas.
- Estado (diciembre 2026): módulo de reservas completo y probado en la rama
  `feature/reservas` (disponibilidad por horario, transacciones, estados,
  validación y pruebas automatizadas). Migración 001 aplicada a la base
  `restora` el 08/12/2026. Ver [modulo-reservas.md](modulo-reservas.md).

## Etapa 5 - Pedidos
- Crear pedidos.
- Agregar productos.
- Cambiar estados.
- Calcular totales.
- Estado (diciembre 2026): completo en la rama `feature/inventario-pedidos`.
  Usa los productos de Inventario y descuenta o devuelve existencias en
  transacciones. Ver [modulo-inventario-pedidos.md](modulo-inventario-pedidos.md).

## Etapa 6 - Inventario
- Registrar productos.
- Controlar cantidades.
- Configurar niveles mínimos.
- Generar alertas.
- Estado (diciembre 2026): completo (productos, categorías, movimientos con
  historial, alertas). Migración 002 aplicada a `restora` el 08/12/2026.

## Etapa 7 - Dashboard
- Estadísticas.
- Indicadores.
- Productos más vendidos.
- Estado del inventario.
- Estado (diciembre 2026): indicadores del día, alertas y actividad reciente
  con datos reales.
- Reportes y estadísticas (diciembre 2026, solo Administrador): ventas por día,
  semana, mes o período personalizado, comparación con el período anterior,
  productos más vendidos y pedidos por estado, con gráficos de Chart.js.
  Ver [modulo-reportes.md](modulo-reportes.md).

## Etapa 8 - Pruebas
- Pruebas de los módulos.
- Corrección de errores.
- Pruebas de integración.

## Etapa 9 - Documentación
- Manual de usuario.
- Documentación técnica.
- Diagramas.
- Presentación final.

## Segunda etapa de desarrollo (diciembre 2026)

Plan por fases aprobado. Cada fase se desarrolla en su propia rama y se revisa antes de empezar la siguiente.

| Fase | Contenido | Estado |
|---|---|---|
| 0. Cimientos de datos | Historial de estados de pedidos, fecha fiable de entrega (`entregado_en`), autor de pedidos y movimientos, configuración del restaurante, `print.css`, corrección de la tarjeta de ventas | **Implementada** en la rama `feature/fase0-cimientos`. Migración 004 **aplicada a `restora` el 09/12/2026**. Ver [migracion-004.md](migracion-004.md) y [configuracion.md](configuracion.md) |
| 1. Comandas para cocina | Pantalla de cocina, avance de estados con un clic, comanda imprimible, historial en el detalle del pedido | **Implementada** en la rama `feature/fase1-cocina`, sin migraciones nuevas. Las notas por línea quedan aplazadas, porque requieren una migración. Ver [modulo-cocina.md](modulo-cocina.md) |
| 2. Clientes | Ficha, historial de reservas y pedidos, vínculo reserva → pedido | Pendiente |
| 3. Facturación interna | Una factura por uno o varios pedidos de la misma cuenta de mesa, impuestos configurables, numeración, anulación, impresión | **Implementada** en la rama `feature/fase3-facturacion`. Migración 005 **aplicada a `restora` el 09/12/2026**. Ver [modulo-facturacion.md](modulo-facturacion.md) y [migracion-005.md](migracion-005.md) |
| 4. Notificaciones | Alertas persistentes con deduplicación y lectura por usuario | Pendiente |
| 5. Inteligencia de negocio | Horas pico, clientes frecuentes, KPIs y comparaciones | Pendiente |
| 6. Empleados y turnos | Empleados, turnos y asistencia (roles: siguen siendo Administrador y Empleado) | Pendiente |

Decisiones ya tomadas:
- La facturación será **interna** (no fiscal).
- El ITBIS y el cargo por servicio son configurables y empiezan en 0 %.
- Por ahora no hay roles nuevos.
- Los clientes antiguos solo se vincularán por teléfono después de una simulación autorizada.
### Auditoría de cierre (09/12/2026, rama `feature/fase3-facturacion`)

Revisión funcional, visual y técnica de los 11 módulos (Login, Dashboard, Mesas, Reservas, Pedidos, Cocina, Inventario, Reportes, Facturación, Usuarios y Configuración). Se recorrieron con los roles Administrador y Empleado, a 1366 px y a 390 px, sobre `restora_test` con datos de ejemplo.

- **Sin hallazgos** en: errores de JavaScript, infracciones de la CSP, peticiones fallidas, enlaces rotos y desplazamiento horizontal. Las redirecciones del Empleado en Reportes, Usuarios y Configuración funcionan.
- **Corregido** en Facturación:
  - se usaba una clase `.sr-only` duplicada en lugar de la clase existente `.solo-lectores`;
  - en móvil, el número de factura (F-000001) se partía en dos líneas.
- **Resultado de las pruebas**: `npm test` 270/270 y `npm run test:e2e` 56/56 pasos (17 + 14 + 12 + 13).
- **Limitaciones conocidas**, documentadas y fuera del alcance:
  - el estado de las mesas no cambia solo con los pedidos;
  - no hay facturación fiscal.

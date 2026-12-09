# Restora

Sistema Inteligente de Gestión para Restaurantes.

## Descripción

Restora es una aplicación web diseñada para facilitar la administración de las operaciones principales de un restaurante.

El sistema permitirá gestionar mesas, reservas, pedidos, inventario, usuarios y visualizar información relevante mediante un dashboard.

## Tecnologías

### Frontend
- HTML
- CSS propio (sistema visual de RESTORA, sin frameworks)
- JavaScript

### Backend
- Node.js
- Express.js

### Base de datos
- MySQL

### Otras herramientas
- Git
- GitHub
- Chart.js
- Visual Studio Code

## Módulos principales

- Inicio de sesión y usuarios
- Gestión de mesas
- Gestión de reservas
- Gestión de pedidos
- Gestión de inventario
- Dashboard y reportes
- Alertas y recomendaciones

## Estructura del proyecto

- `frontend`: interfaces visibles para el usuario.
- `backend`: lógica y servicios del sistema.
- `database`: estructura y scripts de la base de datos.
- `docs`: documentación técnica del proyecto.

## Integrantes

- Ángel Almonte Castillo - 2022-0145
- Jostin Wilmer Perez Santana - 2022-1096

## Cómo ejecutar

1. Iniciar MySQL/MariaDB (por ejemplo, desde XAMPP).
2. Crear la base: `CREATE DATABASE restora CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci;` y cargar `database/restora.sql`.
3. Copiar `backend/.env.example` como `backend/.env` y completar `DB_PASSWORD`.
4. En `backend/`: `npm install` y luego `npm start`.
5. Si la base no tiene usuarios, crear el primer administrador (no hay registro público): `node scripts/crearUsuario.js "Nombre" correo@ejemplo.com "Clave-segura-1" Administrador`.
6. Abrir `http://localhost:3000` en el navegador e iniciar sesión. El backend sirve también la página web (carpeta `frontend`) desde el mismo origen que la API, que es necesario para la cookie de sesión. **No se usa Live Server.** Los demás usuarios se crean desde la página **Usuarios**.

Si la base `restora` ya existía, hay que aplicarle las migraciones pendientes de `database/migraciones/` en orden (ver [Base de datos](docs/base-de-datos.md)).

Pruebas (usan la base `restora_test`, nunca `restora`):
- `npm run test:preparar` y después `npm test`: pruebas unitarias y de integración.
- `npm run test:e2e`: pruebas en el navegador (reservas, configuración, cocina y facturación). Requiere Chrome o Edge y el puerto 3000 libre.

## Documentación

- [Entorno de desarrollo](docs/entorno-desarrollo.md)
- [Roadmap](docs/roadmap.md)
- [Base de datos](docs/base-de-datos.md)
- [Módulo de reservas](docs/modulo-reservas.md)
- [Módulos de inventario y pedidos](docs/modulo-inventario-pedidos.md)
- [Seguridad: autenticación, sesiones, roles y usuarios](docs/seguridad.md)
- [Reportes y estadísticas](docs/modulo-reportes.md)
- [Diseño visual](docs/diseno-visual.md)
- [Configuración del restaurante y documentos imprimibles](docs/configuracion.md)
- [Migración 004: cimientos de datos](docs/migracion-004.md)

## Estado actual

- Seguridad: sesiones en el servidor (cookie HttpOnly, caducidad, cierre real), API protegida, roles Administrador y Empleado, administración de usuarios y Mi cuenta.
- Mesas: CRUD completo.
- Reservas: completo y probado (disponibilidad por horario, sin solapamientos, estados).
- Inventario: productos, categorías, entradas y salidas con historial, alertas de existencias bajas.
- Pedidos: productos de Inventario, totales, estados; descuenta existencias al confirmar y las devuelve al cancelar (transacciones).
- Dashboard: resumen real de pedidos, reservas, mesas, alertas y actividad reciente.
- Reportes (solo Administrador): ventas por período, ticket promedio, comparación con el período anterior, productos más vendidos y pedidos por estado, con gráficos (Chart.js).
- Interfaz: diseño visual unificado en todas las páginas (formularios y detalles en ventanas modales, confirmaciones propias, avisos flotantes, indicadores de carga y adaptación a móviles).
- Segunda etapa, Fase 0 (rama `feature/fase0-cimientos`):
  - historial de estados de los pedidos;
  - fecha fiable de entrega (`entregado_en`) para los reportes;
  - registro de quién crea cada pedido y quién hace cada movimiento;
  - página **Configuración** (datos del restaurante, moneda, ITBIS y servicio, al 0 % por defecto);
  - estilos de impresión reutilizables (`print.css`).

  Requiere la migración 004, ya aplicada a `restora` el 09/12/2026. No se deben ejecutar versiones anteriores de la aplicación contra esa base.
- Segunda etapa, Fase 1 (rama `feature/fase1-cocina`, sin migraciones nuevas):
  - página **Cocina**: pedidos en curso por columnas, ordenados por antigüedad y actualizados solos cada 15 s; cada pedido avanza con un clic;
  - comanda imprimible por pedido;
  - historial de estados y autor en el detalle de cada pedido;
  - las restricciones CHECK de MariaDB responden 400 en lugar de 500.

  Ver [docs/modulo-cocina.md](docs/modulo-cocina.md).
- Segunda etapa, Fase 3 (rama `feature/fase3-facturacion`):
  - página **Facturación**: facturas internas de uno o varios pedidos entregados de la misma mesa;
  - ITBIS y servicio según la configuración;
  - copia fija de líneas y precios;
  - numeración F-000001 sin huecos;
  - anulación con motivo (solo Administrador);
  - impresión.

  Requiere la migración 005, probada en `restora_test` y **todavía no aplicada a `restora`**: hasta aplicarla, contra `restora` debe usarse `feature/fase1-cocina`. Ver [docs/modulo-facturacion.md](docs/modulo-facturacion.md) y [docs/migracion-005.md](docs/migracion-005.md).
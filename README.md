# Restora

Sistema Inteligente de Gestión para Restaurantes.

## Descripción

Restora es una aplicación web diseñada para facilitar la administración de las operaciones principales de un restaurante.

El sistema permitirá gestionar mesas, reservas, pedidos, inventario, usuarios y visualizar información relevante mediante un dashboard.

## Tecnologías

### Frontend
- HTML
- CSS
- JavaScript
- Bootstrap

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
5. Crear un usuario (si la base no tiene ninguno): `node scripts/crearUsuario.js "Nombre" correo@ejemplo.com clave`.
6. Abrir `http://localhost:3000` en el navegador. El backend sirve también la página web (carpeta `frontend`), así que no hace falta Live Server. La API está en `http://localhost:3000/api`.

Si la base `restora` ya existía, hay que aplicarle las migraciones pendientes de `database/migraciones/` en orden (ver [Base de datos](docs/base-de-datos.md)).

Pruebas: `npm run test:preparar` y después `npm test` (usan la base `restora_test`, nunca `restora`).

## Documentación

- [Entorno de desarrollo](docs/entorno-desarrollo.md)
- [Roadmap](docs/roadmap.md)
- [Base de datos](docs/base-de-datos.md)
- [Módulo de reservas](docs/modulo-reservas.md)
- [Módulos de inventario y pedidos](docs/modulo-inventario-pedidos.md)

## Estado actual

- Inicio de sesión con contraseñas cifradas (bcrypt).
- Mesas: CRUD completo.
- Reservas: completo y probado (disponibilidad por horario, sin solapamientos, estados).
- Inventario: productos, categorías, entradas y salidas con historial, alertas de existencias bajas.
- Pedidos: productos de Inventario, totales, estados; descuenta existencias al confirmar y las devuelve al cancelar (transacciones).
- Dashboard: resumen real de pedidos, reservas, mesas, alertas y actividad reciente.
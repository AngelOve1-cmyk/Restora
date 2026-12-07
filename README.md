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
4. En `backend/`: `npm install` y luego `npm start` (API en `http://localhost:3000`).
5. Crear un usuario: `node scripts/crearUsuario.js "Nombre" correo@ejemplo.com clave`.
6. Abrir `frontend/login.html` con Live Server.

Pruebas: `npm run test:preparar` y después `npm test` (usan la base `restora_test`, nunca `restora`).

## Documentación

- [Entorno de desarrollo](docs/entorno-desarrollo.md)
- [Roadmap](docs/roadmap.md)
- [Base de datos](docs/base-de-datos.md)
- [Módulo de reservas](docs/modulo-reservas.md)

## Estado actual

- Inicio de sesión con contraseñas cifradas (bcrypt).
- Mesas: CRUD completo.
- Reservas: completo y probado (disponibilidad por horario, sin solapamientos, estados).
- Pedidos, inventario y dashboard: pendientes.
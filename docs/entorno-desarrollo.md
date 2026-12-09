# Entorno de Desarrollo - Restora

## Sistema operativo
macOS

## Editor de código
Visual Studio Code

## Runtime
Node.js v26.13.0

## Gestor de paquetes
npm 11.20.0

## Control de versiones
Git 2.50.1
GitHub

## Base de datos
MySQL Community Server 26.10.0

## Tecnologías del frontend
- HTML
- CSS propio, sin frameworks (ver [diseno-visual.md](diseno-visual.md))
- JavaScript
- Fuente Inter servida desde `frontend/fonts/` e iconos SVG propios en `frontend/img/` (la CSP no permite recursos externos)

## Tecnologías del backend
- Node.js
- Express.js

## Herramientas adicionales
- Live Server (ya no se usa: el backend sirve la página en `http://localhost:3000`)
- Chart.js 4 (dependencia npm del backend; el servidor la publica en `/vendor/chart.umd.min.js` porque la CSP no permite scripts de otros dominios)

## Estado del entorno
El entorno de desarrollo se encuentra configurado para iniciar el desarrollo de los módulos principales del sistema Restora.
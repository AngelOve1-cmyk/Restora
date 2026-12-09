-- =========================================================
-- Migración 003 - Autenticación en el servidor, roles y sesiones
--
-- Aplica sobre una base que ya tiene las migraciones 001 y 002.
-- Es ADITIVA: no borra columnas, tablas ni filas, y no cambia
-- ningún valor existente (las cuentas actuales quedan activas y
-- conservan su rol y su contraseña).
--
-- ANTES DE EJECUTAR:
--   1. Hacer un respaldo (ver docs/base-de-datos.md).
--   2. Verificación previa (debe devolver 0 filas; si no, corregir
--      esos roles primero o fallará la restricción CHECK):
--      SELECT id, rol FROM usuarios WHERE rol NOT IN ('Administrador', 'Empleado');
-- =========================================================

SET NAMES utf8mb4;

-- ---------------------------------------------------------
-- usuarios: cuenta activa/inactiva, auditoría y roles válidos
-- ---------------------------------------------------------
ALTER TABLE usuarios
  ADD COLUMN activo TINYINT(1) NOT NULL DEFAULT 1 AFTER rol,
  ADD COLUMN ultimo_acceso DATETIME NULL AFTER activo,
  ADD COLUMN actualizado_en TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP AFTER creado_en,
  ADD CONSTRAINT chk_usuarios_rol CHECK (rol IN ('Administrador', 'Empleado'));

-- ---------------------------------------------------------
-- Sesiones del servidor
-- El navegador guarda un token aleatorio en una cookie HttpOnly;
-- aquí solo se guarda su hash SHA-256 (si alguien lee la tabla,
-- no puede usar los tokens).
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS sesiones (
  id           INT(11)      NOT NULL AUTO_INCREMENT,
  usuario_id   INT(11)      NOT NULL,
  token_hash   CHAR(64)     NOT NULL,
  creado_en    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ultimo_uso   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ip           VARCHAR(45)  NULL,
  agente       VARCHAR(255) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_sesiones_token (token_hash),
  KEY idx_sesiones_usuario (usuario_id),
  CONSTRAINT fk_sesiones_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios (id)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- =========================================================
-- RESTORA - Esquema completo de la base de datos
-- Motor: MySQL 8 / MariaDB 10.4+ (InnoDB, utf8mb4)
--
-- Crea todas las tablas desde cero en la base seleccionada.
-- No contiene datos. Uso:
--   CREATE DATABASE restora CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci;
--   mysql -u root -p --default-character-set=utf8mb4 restora < database/restora.sql
--
-- Para actualizar una base que ya existe, use los scripts de
-- database/migraciones/ en orden, NO este archivo.
-- =========================================================

SET NAMES utf8mb4;

-- ---------------------------------------------------------
-- Usuarios del sistema
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS usuarios (
  id         INT(11)      NOT NULL AUTO_INCREMENT,
  nombre     VARCHAR(100) NOT NULL,
  email      VARCHAR(150) NOT NULL,
  password   VARCHAR(255) NOT NULL,              -- hash bcrypt
  rol        VARCHAR(30)  NOT NULL DEFAULT 'Administrador',
  creado_en  TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- ---------------------------------------------------------
-- Mesas del restaurante
-- estado = estado FÍSICO actual (Disponible / Ocupada).
-- Si una mesa está reservada en un horario se CALCULA a
-- partir de la tabla reservas; no se guarda aquí.
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS mesas (
  id         INT(11)     NOT NULL AUTO_INCREMENT,
  numero     INT(11)     NOT NULL,
  capacidad  INT(11)     NOT NULL,
  estado     VARCHAR(20) NOT NULL DEFAULT 'Disponible',
  PRIMARY KEY (id),
  UNIQUE KEY numero (numero)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- ---------------------------------------------------------
-- Reservas
-- Cada reserva ocupa su mesa desde `hora` durante la
-- duración configurada (backend/config/reservas.js).
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS reservas (
  id              INT(11)      NOT NULL AUTO_INCREMENT,
  cliente         VARCHAR(100) NOT NULL,
  telefono        VARCHAR(30)  NOT NULL,
  fecha           DATE         NOT NULL,
  hora            TIME         NOT NULL,
  personas        INT(11)      NOT NULL,
  mesa_id         INT(11)      NOT NULL,
  estado          VARCHAR(20)  NOT NULL DEFAULT 'Pendiente',
  notas           VARCHAR(255) NULL,
  creado_en       TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  actualizado_en  TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_reservas_mesa_fecha_hora (mesa_id, fecha, hora),
  KEY idx_reservas_fecha_hora (fecha, hora),
  CONSTRAINT chk_reservas_personas CHECK (personas BETWEEN 1 AND 50),
  CONSTRAINT chk_reservas_estado CHECK (estado IN ('Pendiente', 'Confirmada', 'Cancelada', 'Completada', 'No asistió')),
  CONSTRAINT fk_reservas_mesa FOREIGN KEY (mesa_id) REFERENCES mesas (id)
    ON DELETE RESTRICT
    ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

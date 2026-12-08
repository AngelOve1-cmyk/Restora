-- =========================================================
-- Migración 001 - Módulo de reservas: disponibilidad por horario
--
-- Aplica sobre una base creada ANTES de esta migración
-- (esquema del Avance 3). No es repetible: ejecutar una sola vez.
--
-- ANTES DE EJECUTAR:
--   1. Hacer un respaldo (ver docs/base-de-datos.md).
--   2. Ejecutar las consultas de verificación previa (abajo).
--      Todas deben devolver 0 filas; si no, corregir esos datos
--      primero o la migración fallará en las restricciones CHECK.
--
-- Cambios:
--   * reservas: columnas notas, creado_en, actualizado_en.
--   * reservas: índices para buscar solapamientos.
--   * reservas: CHECK de personas (1-50) y de estados válidos.
--   * reservas.mesa_id: ON DELETE CASCADE -> ON DELETE RESTRICT
--     (antes, borrar una mesa borraba en silencio sus reservas).
--   * mesas.estado 'Reservada' -> 'Disponible': "reservada" pasa a
--     calcularse desde las reservas y deja de guardarse en la mesa.
-- =========================================================

-- ---------- Verificación previa (deben devolver 0 filas) ----------
-- SELECT id, personas FROM reservas WHERE personas NOT BETWEEN 1 AND 50;
-- SELECT id, estado FROM reservas
--   WHERE estado NOT IN ('Pendiente','Confirmada','Cancelada','Completada','No asistió');

SET NAMES utf8mb4;

ALTER TABLE reservas
  ADD COLUMN notas VARCHAR(255) NULL AFTER estado,
  ADD COLUMN creado_en TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP AFTER notas,
  ADD COLUMN actualizado_en TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP AFTER creado_en,
  ADD KEY idx_reservas_mesa_fecha_hora (mesa_id, fecha, hora),
  ADD KEY idx_reservas_fecha_hora (fecha, hora),
  ADD CONSTRAINT chk_reservas_personas CHECK (personas BETWEEN 1 AND 50),
  ADD CONSTRAINT chk_reservas_estado CHECK (estado IN ('Pendiente', 'Confirmada', 'Cancelada', 'Completada', 'No asistió'));

ALTER TABLE reservas DROP FOREIGN KEY reservas_ibfk_1;

-- El índice simple que creó la clave foránea original queda cubierto
-- por idx_reservas_mesa_fecha_hora (empieza por mesa_id).
-- IF EXISTS: si ese índice lo generó InnoDB automáticamente (base
-- original creada con FOREIGN KEY sin KEY explícito), InnoDB ya lo
-- elimina solo al añadir idx_reservas_mesa_fecha_hora; en una base
-- restaurada desde un volcado el índice es explícito y sí existe.
ALTER TABLE reservas DROP KEY IF EXISTS mesa_id;

ALTER TABLE reservas
  ADD CONSTRAINT fk_reservas_mesa FOREIGN KEY (mesa_id) REFERENCES mesas (id)
    ON DELETE RESTRICT
    ON UPDATE CASCADE;

UPDATE mesas SET estado = 'Disponible' WHERE estado = 'Reservada';

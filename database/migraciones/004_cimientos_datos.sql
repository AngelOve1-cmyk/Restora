-- =========================================================
-- Migración 004 - Cimientos de datos (segunda etapa, Fase 0)
--
--   1. pedidos: autor (usuario_id) y fecha fiable de entrega
--      (entregado_en), con relleno desde el valor histórico.
--   2. pedido_estados: historial de cambios de estado.
--   3. movimientos_inventario: autor (usuario_id).
--   4. configuracion_restaurante: datos del restaurante e
--      impuestos (una sola fila).
--
-- Aplica sobre una base que ya tiene las migraciones 001, 002 y 003.
-- Es ADITIVA: no borra tablas, columnas ni filas. El único UPDATE
-- rellena la nueva columna entregado_en de los pedidos ya entregados
-- y conserva explícitamente su actualizado_en (ver paso 1b).
-- Los registros anteriores quedan sin autor (usuario_id = NULL) y sin
-- historial: no se inventan datos que no se conocen.
--
-- ANTES DE EJECUTAR (ver docs/migracion-004.md):
--   1. Hacer un respaldo con mysqldump.
--   2. Comprobar que la migración no se aplicó ya (debe devolver 0 filas):
--      SHOW COLUMNS FROM pedidos LIKE 'entregado_en';
--   3. Ejecutar las consultas de verificación previa del documento y
--      guardar sus resultados para compararlos después.
--
-- Uso:
--   mysql -u root -p --default-character-set=utf8mb4 restora < database/migraciones/004_cimientos_datos.sql
-- =========================================================

SET NAMES utf8mb4;

-- ---------------------------------------------------------
-- 1a. pedidos: quién lo registró y cuándo se entregó
--     entregado_en es TIMESTAMP, como creado_en y actualizado_en,
--     para que las comparaciones de fechas de los reportes se
--     comporten exactamente igual que hasta ahora.
-- ---------------------------------------------------------
ALTER TABLE pedidos
  ADD COLUMN usuario_id INT(11) NULL AFTER mesa_id,
  ADD COLUMN entregado_en TIMESTAMP NULL DEFAULT NULL AFTER actualizado_en,
  ADD KEY idx_pedidos_usuario (usuario_id),
  ADD KEY idx_pedidos_estado_entregado (estado, entregado_en),
  ADD CONSTRAINT fk_pedidos_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios (id)
    ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------
-- 1b. Relleno: hasta ahora la fecha de entrega era actualizado_en
--     (Entregado es un estado final). actualizado_en tiene
--     ON UPDATE CURRENT_TIMESTAMP; asignarlo a sí mismo en el mismo
--     UPDATE evita que cambie a la fecha de hoy.
-- ---------------------------------------------------------
UPDATE pedidos
   SET entregado_en = actualizado_en,
       actualizado_en = actualizado_en
 WHERE estado = 'Entregado' AND entregado_en IS NULL;

-- 1c. Regla: un pedido tiene fecha de entrega si y solo si está Entregado
ALTER TABLE pedidos
  ADD CONSTRAINT chk_pedidos_entregado CHECK (
    (estado = 'Entregado' AND entregado_en IS NOT NULL) OR
    (estado <> 'Entregado' AND entregado_en IS NULL)
  );

-- ---------------------------------------------------------
-- 2. Historial de estados de los pedidos
--    estado_anterior NULL = registro del pedido (nace Pendiente).
--    UNIQUE (pedido_id, estado_nuevo): los estados de un pedido no
--    tienen ciclos (Pendiente -> En preparación -> Listo -> Entregado,
--    o Cancelado), así que cada estado se alcanza como mucho una vez.
--    Si en el futuro se permitiera volver a un estado anterior, habría
--    que sustituir esta clave.
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS pedido_estados (
  id               INT(11)      NOT NULL AUTO_INCREMENT,
  pedido_id        INT(11)      NOT NULL,
  estado_anterior  VARCHAR(20)  NULL,
  estado_nuevo     VARCHAR(20)  NOT NULL,
  usuario_id       INT(11)      NULL,
  creado_en        TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_pedido_estados_pedido_estado (pedido_id, estado_nuevo),
  KEY idx_pedido_estados_usuario (usuario_id),
  KEY idx_pedido_estados_fecha (creado_en),
  CONSTRAINT chk_pedido_estados_nuevo CHECK (estado_nuevo IN ('Pendiente', 'En preparación', 'Listo', 'Entregado', 'Cancelado')),
  CONSTRAINT chk_pedido_estados_anterior CHECK (estado_anterior IS NULL OR (
    estado_anterior IN ('Pendiente', 'En preparación', 'Listo', 'Entregado', 'Cancelado') AND estado_anterior <> estado_nuevo
  )),
  CONSTRAINT fk_pedido_estados_pedido FOREIGN KEY (pedido_id) REFERENCES pedidos (id)
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_pedido_estados_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios (id)
    ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- ---------------------------------------------------------
-- 3. movimientos_inventario: quién hizo el movimiento
-- ---------------------------------------------------------
ALTER TABLE movimientos_inventario
  ADD COLUMN usuario_id INT(11) NULL AFTER pedido_id,
  ADD KEY idx_movimientos_usuario (usuario_id),
  ADD CONSTRAINT fk_movimientos_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios (id)
    ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------
-- 4. Configuración del restaurante (una sola fila, id = 1)
--    Porcentajes con 2 decimales (0 a 100). Valores iniciales:
--    ITBIS 0 %, servicio 0 %, moneda RD$. precios_incluyen_impuestos
--    = 1 significa que los precios actuales ya son el importe final,
--    de modo que los totales no cambian mientras no se decida otra cosa.
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS configuracion_restaurante (
  id                          TINYINT(1)    NOT NULL DEFAULT 1,
  nombre                      VARCHAR(100)  NOT NULL DEFAULT 'RESTORA',
  rnc                         VARCHAR(11)   NULL,
  direccion                   VARCHAR(255)  NULL,
  telefono                    VARCHAR(30)   NULL,
  moneda                      VARCHAR(8)    NOT NULL DEFAULT 'RD$',
  itbis_porcentaje            DECIMAL(5,2)  NOT NULL DEFAULT 0.00,
  servicio_porcentaje         DECIMAL(5,2)  NOT NULL DEFAULT 0.00,
  precios_incluyen_impuestos  TINYINT(1)    NOT NULL DEFAULT 1,
  pie_documentos              VARCHAR(255)  NULL,
  actualizado_por             INT(11)       NULL,
  actualizado_en              TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_configuracion_usuario (actualizado_por),
  CONSTRAINT chk_configuracion_fila_unica CHECK (id = 1),
  CONSTRAINT chk_configuracion_itbis CHECK (itbis_porcentaje BETWEEN 0 AND 100),
  CONSTRAINT chk_configuracion_servicio CHECK (servicio_porcentaje BETWEEN 0 AND 100),
  CONSTRAINT fk_configuracion_usuario FOREIGN KEY (actualizado_por) REFERENCES usuarios (id)
    ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

INSERT IGNORE INTO configuracion_restaurante (id) VALUES (1);

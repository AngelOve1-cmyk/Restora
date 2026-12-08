-- =========================================================
-- Migración 002 - Módulos de Inventario y Pedidos
--
-- Aplica sobre una base que ya tiene la migración 001.
-- Solo CREA tablas nuevas: no modifica ni borra ninguna tabla
-- o dato existente (usuarios, mesas, reservas).
-- Es repetible: usa CREATE TABLE IF NOT EXISTS.
--
-- ANTES DE EJECUTAR: hacer un respaldo (ver docs/base-de-datos.md).
-- =========================================================

SET NAMES utf8mb4;

-- ---------------------------------------------------------
-- Categorías de productos
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS categorias (
  id         INT(11)     NOT NULL AUTO_INCREMENT,
  nombre     VARCHAR(60) NOT NULL,
  creado_en  TIMESTAMP   NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_categorias_nombre (nombre)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- ---------------------------------------------------------
-- Productos (fuente única de productos y existencias)
-- `cantidad` solo cambia mediante movimientos de inventario
-- o al confirmar/cancelar pedidos, siempre en transacción.
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS productos (
  id              INT(11)       NOT NULL AUTO_INCREMENT,
  nombre          VARCHAR(100)  NOT NULL,
  descripcion     VARCHAR(255)  NULL,
  categoria_id    INT(11)       NULL,
  precio          DECIMAL(10,2) NOT NULL,
  cantidad        INT(11)       NOT NULL DEFAULT 0,
  stock_minimo    INT(11)       NOT NULL DEFAULT 0,
  activo          TINYINT(1)    NOT NULL DEFAULT 1,
  creado_en       TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  actualizado_en  TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_productos_nombre (nombre),
  KEY idx_productos_categoria (categoria_id),
  CONSTRAINT chk_productos_precio CHECK (precio >= 0),
  CONSTRAINT chk_productos_cantidad CHECK (cantidad >= 0),
  CONSTRAINT chk_productos_stock_minimo CHECK (stock_minimo >= 0),
  CONSTRAINT fk_productos_categoria FOREIGN KEY (categoria_id) REFERENCES categorias (id)
    ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- ---------------------------------------------------------
-- Pedidos
-- mesa_id NULL = pedido sin mesa (para llevar / barra).
-- existencias_descontadas = 1 mientras las cantidades del
-- pedido estén descontadas del inventario. Evita descontar
-- o devolver dos veces.
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS pedidos (
  id                       INT(11)       NOT NULL AUTO_INCREMENT,
  mesa_id                  INT(11)       NULL,
  cliente                  VARCHAR(100)  NULL,
  estado                   VARCHAR(20)   NOT NULL DEFAULT 'Pendiente',
  notas                    VARCHAR(255)  NULL,
  total                    DECIMAL(10,2) NOT NULL DEFAULT 0,
  existencias_descontadas  TINYINT(1)    NOT NULL DEFAULT 0,
  creado_en                TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  actualizado_en           TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_pedidos_estado (estado),
  KEY idx_pedidos_creado (creado_en),
  KEY idx_pedidos_mesa (mesa_id),
  CONSTRAINT chk_pedidos_estado CHECK (estado IN ('Pendiente', 'En preparación', 'Listo', 'Entregado', 'Cancelado')),
  CONSTRAINT chk_pedidos_total CHECK (total >= 0),
  CONSTRAINT fk_pedidos_mesa FOREIGN KEY (mesa_id) REFERENCES mesas (id)
    ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- ---------------------------------------------------------
-- Líneas de cada pedido. precio_unitario se copia del
-- producto al crear/editar el pedido (el total no cambia si
-- después se modifica el precio en Inventario).
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS pedido_detalle (
  id               INT(11)       NOT NULL AUTO_INCREMENT,
  pedido_id        INT(11)       NOT NULL,
  producto_id      INT(11)       NOT NULL,
  cantidad         INT(11)       NOT NULL,
  precio_unitario  DECIMAL(10,2) NOT NULL,
  subtotal         DECIMAL(10,2) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_detalle_pedido_producto (pedido_id, producto_id),
  KEY idx_detalle_producto (producto_id),
  CONSTRAINT chk_detalle_cantidad CHECK (cantidad > 0),
  CONSTRAINT chk_detalle_precio CHECK (precio_unitario >= 0 AND subtotal >= 0),
  CONSTRAINT fk_detalle_pedido FOREIGN KEY (pedido_id) REFERENCES pedidos (id)
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_detalle_producto FOREIGN KEY (producto_id) REFERENCES productos (id)
    ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- ---------------------------------------------------------
-- Historial de movimientos de inventario
-- tipo: Entrada (suma) / Salida (resta).
-- pedido_id indica que el movimiento lo generó un pedido.
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS movimientos_inventario (
  id                 INT(11)      NOT NULL AUTO_INCREMENT,
  producto_id        INT(11)      NOT NULL,
  tipo               VARCHAR(10)  NOT NULL,
  cantidad           INT(11)      NOT NULL,
  cantidad_anterior  INT(11)      NOT NULL,
  cantidad_nueva     INT(11)      NOT NULL,
  motivo             VARCHAR(255) NULL,
  pedido_id          INT(11)      NULL,
  creado_en          TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_movimientos_producto_fecha (producto_id, creado_en),
  KEY idx_movimientos_pedido (pedido_id),
  CONSTRAINT chk_movimientos_tipo CHECK (tipo IN ('Entrada', 'Salida')),
  CONSTRAINT chk_movimientos_cantidad CHECK (cantidad > 0 AND cantidad_anterior >= 0 AND cantidad_nueva >= 0),
  CONSTRAINT fk_movimientos_producto FOREIGN KEY (producto_id) REFERENCES productos (id)
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_movimientos_pedido FOREIGN KEY (pedido_id) REFERENCES pedidos (id)
    ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- =========================================================
-- Migración 005 - Facturación interna (segunda etapa, Fase 3)
--
--   1. secuencias: contadores de numeración (fila 'factura').
--   2. facturas: cabecera con copia fija del emisor, del cliente,
--      de la configuración de impuestos y de los importes.
--   3. factura_detalle: copia fija de las líneas facturadas
--      (descripción, cantidad, precio y subtotal).
--   4. factura_pedidos: qué pedidos cubre cada factura. Un pedido
--      solo puede estar en UNA factura vigente.
--
-- Aplica sobre una base que ya tiene las migraciones 001 a 004.
-- Es ADITIVA: solo crea tablas nuevas e inserta la fila inicial de
-- la secuencia. No modifica ni borra tablas, columnas ni filas
-- existentes.
--
-- ANTES DE EJECUTAR (ver docs/migracion-005.md):
--   1. Hacer un respaldo con mysqldump.
--   2. Comprobar que la migración no se aplicó ya (debe devolver 0 filas):
--      SHOW TABLES LIKE 'facturas';
--
-- Uso:
--   mysql -u root -p --default-character-set=utf8mb4 restora < database/migraciones/005_facturacion.sql
-- =========================================================

SET NAMES utf8mb4;

-- ---------------------------------------------------------
-- 1. Secuencias de numeración
--    La aplicación bloquea la fila (SELECT ... FOR UPDATE) dentro
--    de la transacción que emite la factura: si la emisión falla,
--    el ROLLBACK también devuelve el contador y no quedan huecos.
--    (AUTO_INCREMENT no sirve: no retrocede tras un ROLLBACK.)
-- ---------------------------------------------------------
CREATE TABLE secuencias (
  nombre      VARCHAR(30)   NOT NULL,
  siguiente   INT UNSIGNED  NOT NULL DEFAULT 1,
  PRIMARY KEY (nombre),
  CONSTRAINT chk_secuencias_siguiente CHECK (siguiente >= 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

INSERT INTO secuencias (nombre, siguiente) VALUES ('factura', 1);

-- ---------------------------------------------------------
-- 2. Facturas (internas, sin valor fiscal)
--    Las facturas no se borran: se anulan con motivo, usuario y
--    fecha. Todos los datos que se imprimen se copian al emitir, de
--    modo que cambiar después la configuración, los precios o el
--    número de una mesa no altera una factura ya emitida.
--    Importes: total = subtotal + itbis + servicio (CHECK).
-- ---------------------------------------------------------
CREATE TABLE facturas (
  id                          INT(11)        NOT NULL AUTO_INCREMENT,
  numero                      INT UNSIGNED   NOT NULL,
  estado                      VARCHAR(10)    NOT NULL DEFAULT 'Emitida',
  mesa_id                     INT(11)        NULL,
  mesa_numero                 INT(11)        NULL,
  cliente_nombre              VARCHAR(100)   NULL,
  cliente_rnc                 VARCHAR(11)    NULL,
  metodo_pago                 VARCHAR(20)    NOT NULL,
  -- Copia fija de la configuración del restaurante al emitir
  emisor_nombre               VARCHAR(100)   NOT NULL,
  emisor_rnc                  VARCHAR(11)    NULL,
  emisor_direccion            VARCHAR(255)   NULL,
  emisor_telefono             VARCHAR(30)    NULL,
  pie_documentos              VARCHAR(255)   NULL,
  moneda                      VARCHAR(8)     NOT NULL,
  itbis_porcentaje            DECIMAL(5,2)   NOT NULL,
  servicio_porcentaje         DECIMAL(5,2)   NOT NULL,
  precios_incluyen_impuestos  TINYINT(1)     NOT NULL,
  -- Importes
  subtotal                    DECIMAL(12,2)  NOT NULL,
  itbis                       DECIMAL(12,2)  NOT NULL,
  servicio                    DECIMAL(12,2)  NOT NULL,
  total                       DECIMAL(12,2)  NOT NULL,
  -- Autoría y anulación
  usuario_id                  INT(11)        NOT NULL,
  emitida_en                  TIMESTAMP      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  anulada_por                 INT(11)        NULL,
  anulada_en                  TIMESTAMP      NULL DEFAULT NULL,
  motivo_anulacion            VARCHAR(255)   NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_facturas_numero (numero),
  KEY idx_facturas_emitida (emitida_en),
  KEY idx_facturas_estado (estado),
  KEY idx_facturas_mesa (mesa_id),
  KEY idx_facturas_usuario (usuario_id),
  KEY idx_facturas_anulada_por (anulada_por),
  CONSTRAINT chk_facturas_numero CHECK (numero >= 1),
  CONSTRAINT chk_facturas_estado CHECK (estado IN ('Emitida', 'Anulada')),
  CONSTRAINT chk_facturas_metodo CHECK (metodo_pago IN ('Efectivo', 'Tarjeta', 'Transferencia', 'Otro')),
  CONSTRAINT chk_facturas_porcentajes CHECK (itbis_porcentaje BETWEEN 0 AND 100 AND servicio_porcentaje BETWEEN 0 AND 100),
  CONSTRAINT chk_facturas_importes CHECK (subtotal >= 0 AND itbis >= 0 AND servicio >= 0 AND total = subtotal + itbis + servicio),
  CONSTRAINT chk_facturas_anulacion CHECK (
    (estado = 'Emitida' AND anulada_en IS NULL AND anulada_por IS NULL AND motivo_anulacion IS NULL) OR
    (estado = 'Anulada' AND anulada_en IS NOT NULL AND anulada_por IS NOT NULL AND motivo_anulacion IS NOT NULL)
  ),
  CONSTRAINT fk_facturas_mesa FOREIGN KEY (mesa_id) REFERENCES mesas (id)
    ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT fk_facturas_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios (id)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_facturas_anulada_por FOREIGN KEY (anulada_por) REFERENCES usuarios (id)
    ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- ---------------------------------------------------------
-- 3. Líneas de la factura: copia fija
--    producto_id solo sirve de referencia; la factura se imprime con
--    descripcion y precio_unitario, que no cambian aunque el
--    producto cambie de nombre o de precio.
-- ---------------------------------------------------------
CREATE TABLE factura_detalle (
  id               INT(11)        NOT NULL AUTO_INCREMENT,
  factura_id       INT(11)        NOT NULL,
  producto_id      INT(11)        NULL,
  descripcion      VARCHAR(100)   NOT NULL,
  cantidad         INT(11)        NOT NULL,
  precio_unitario  DECIMAL(10,2)  NOT NULL,
  subtotal         DECIMAL(12,2)  NOT NULL,
  PRIMARY KEY (id),
  KEY idx_factura_detalle_factura (factura_id),
  KEY idx_factura_detalle_producto (producto_id),
  CONSTRAINT chk_factura_detalle_cantidad CHECK (cantidad > 0),
  CONSTRAINT chk_factura_detalle_importes CHECK (precio_unitario >= 0 AND subtotal = cantidad * precio_unitario),
  CONSTRAINT fk_factura_detalle_factura FOREIGN KEY (factura_id) REFERENCES facturas (id)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_factura_detalle_producto FOREIGN KEY (producto_id) REFERENCES productos (id)
    ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- ---------------------------------------------------------
-- 4. Pedidos de cada factura
--    vigente = 1 mientras la factura está Emitida; al anularla pasa
--    a NULL. La clave única (pedido_id, vigente) impide que un pedido
--    esté en dos facturas vigentes (MariaDB admite varios NULL en
--    una clave única), pero permite volver a facturarlo después de
--    anular la factura anterior sin perder el vínculo histórico.
-- ---------------------------------------------------------
CREATE TABLE factura_pedidos (
  factura_id  INT(11)     NOT NULL,
  pedido_id   INT(11)     NOT NULL,
  vigente     TINYINT(1)  NULL DEFAULT 1,
  PRIMARY KEY (factura_id, pedido_id),
  UNIQUE KEY uq_factura_pedidos_vigente (pedido_id, vigente),
  CONSTRAINT chk_factura_pedidos_vigente CHECK (vigente IS NULL OR vigente = 1),
  CONSTRAINT fk_factura_pedidos_factura FOREIGN KEY (factura_id) REFERENCES facturas (id)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_factura_pedidos_pedido FOREIGN KEY (pedido_id) REFERENCES pedidos (id)
    ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

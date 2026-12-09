# Migración 004: cimientos de datos (segunda etapa, Fase 0)

Archivo: `database/migraciones/004_cimientos_datos.sql`.
Esquema resultante: `database/restora.sql` (ya incluye estos cambios).

> **Estado:** **aplicada a `restora` el 09/12/2026**, con autorización expresa y siguiendo este procedimiento. Resultados en "Aplicación en `restora`" al final del documento.
>
> Desde entonces **no** deben ejecutarse contra `restora` versiones anteriores de la aplicación: marcarían pedidos como Entregados sin `entregado_en` y la restricción `chk_pedidos_entregado` lo rechazaría.

## Qué cambia

| Tabla | Cambio | Para qué |
|---|---|---|
| `pedidos` | `usuario_id` INT NULL, FK → `usuarios` (RESTRICT) | Quién registró el pedido |
| `pedidos` | `entregado_en` TIMESTAMP NULL | Fecha exacta de la entrega (fecha de la venta) |
| `pedidos` | Índices `idx_pedidos_usuario` y `idx_pedidos_estado_entregado (estado, entregado_en)` | Reportes por fecha de venta |
| `pedidos` | CHECK `chk_pedidos_entregado` | Un pedido tiene `entregado_en` **si y solo si** está Entregado |
| `pedido_estados` (nueva) | Historial: `pedido_id`, `estado_anterior` (NULL = alta), `estado_nuevo`, `usuario_id`, `creado_en` | Cada cambio de estado con su autor y su fecha |
| `movimientos_inventario` | `usuario_id` INT NULL, FK → `usuarios` (RESTRICT) | Quién hizo el movimiento |
| `configuracion_restaurante` (nueva) | Una fila (id = 1): nombre, RNC, dirección, teléfono, moneda, ITBIS %, servicio %, precios con impuestos incluidos, pie de los documentos | Datos de los documentos imprimibles (ver [configuracion.md](configuracion.md)) |

### Decisiones

- **Aditiva.** No borra tablas, columnas ni filas, y no cambia ningún valor existente.
- **No se inventan datos.**
  - Los pedidos y movimientos anteriores quedan con `usuario_id = NULL`: su autor no se conoce.
  - No se crea historial para ellos: no se sabe cuándo pasaron por cada estado.
- **Relleno de `entregado_en`.** Hasta ahora, la fecha de una venta era `actualizado_en` de un pedido Entregado, porque es un estado final. La migración copia ese mismo valor:
  ```sql
  UPDATE pedidos SET entregado_en = actualizado_en, actualizado_en = actualizado_en
   WHERE estado = 'Entregado' AND entregado_en IS NULL;
  ```
  `actualizado_en` tiene `ON UPDATE CURRENT_TIMESTAMP`. Asignarlo a sí mismo en el mismo `UPDATE` evita que tome la fecha de hoy. Así los reportes históricos dan **exactamente** el mismo resultado.
- **`TIMESTAMP`** (como `creado_en` y `actualizado_en`): las comparaciones de fechas de los reportes se comportan igual que antes.
- **`UNIQUE (pedido_id, estado_nuevo)`** en el historial.
  - Los estados de un pedido no tienen ciclos: Pendiente → En preparación → Listo → Entregado, o Cancelado. Cada estado se alcanza, como mucho, una vez.
  - La base impide así registrar dos veces la misma transición.
  - Si algún día se permitiera volver a un estado anterior, habría que sustituir esta clave.
- **FK de usuario `RESTRICT`.** Las cuentas no se borran, se desactivan, y así el historial nunca pierde a su autor.
- **Configuración inicial:** ITBIS 0 %, servicio 0 %, moneda `RD$`, `precios_incluyen_impuestos = 1`. Los precios actuales ya son el importe final, de modo que nada cambia mientras no se decida otra cosa.

## Procedimiento para aplicarla en `restora` (cuando se autorice)

### 1. Respaldo

```bash
mysqldump -u root -p --default-character-set=utf8mb4 --single-transaction --routines --triggers \
  restora > database/backups/restora_AAAAMMDD_HHMMSS_pre_004.sql
```

Sin `--databases`, el respaldo no contiene `CREATE DATABASE` ni `USE restora`. Así se puede cargar en `restora_test` para verificarlo, sin riesgo para la base original.

### 2. Comprobaciones previas

Las tres deben devolver **0 filas**, porque la migración no se ha aplicado aún:

```sql
SHOW COLUMNS FROM pedidos LIKE 'entregado_en';
SHOW TABLES LIKE 'pedido_estados';
SHOW TABLES LIKE 'configuracion_restaurante';
```

Guarde el resultado de estas consultas para compararlo después:

```sql
SET SESSION group_concat_max_len = 16777216;
-- Huella de las columnas que ya existían (no deben cambiar)
SELECT COUNT(*) AS pedidos, MD5(GROUP_CONCAT(CONCAT_WS('|', id, IFNULL(mesa_id,'-'), IFNULL(cliente,'-'), estado,
       IFNULL(notas,'-'), total, existencias_descontadas, creado_en, actualizado_en) ORDER BY id SEPARATOR '\n')) AS huella_pedidos
  FROM pedidos;
SELECT COUNT(*) AS movimientos, MD5(GROUP_CONCAT(CONCAT_WS('|', id, producto_id, tipo, cantidad, cantidad_anterior,
       cantidad_nueva, IFNULL(motivo,'-'), IFNULL(pedido_id,'-'), creado_en) ORDER BY id SEPARATOR '\n')) AS huella_movimientos
  FROM movimientos_inventario;
CHECKSUM TABLE usuarios, sesiones, mesas, reservas, categorias, productos, pedido_detalle;
-- Ventas por día con el criterio anterior
SELECT DATE(actualizado_en) AS dia, COUNT(*) AS pedidos, SUM(total) AS ventas
  FROM pedidos WHERE estado = 'Entregado' GROUP BY dia ORDER BY dia;
```

`CHECKSUM TABLE` de `pedidos` y `movimientos_inventario` cambia por las columnas nuevas. Por eso se comparan las huellas MD5 de sus columnas originales.

`sesiones` cambia si alguien inicia o cierra sesión entre las dos comparaciones. Conviene detener el backend durante la migración.

### 3. Aplicar

```bash
mysql -u root -p --default-character-set=utf8mb4 restora < database/migraciones/004_cimientos_datos.sql
```

### 4. Comprobaciones posteriores

1. Las huellas MD5 y los checksums del paso 2 deben ser **idénticos**.
2. Las ventas por día deben coincidir, ahora con la fecha de entrega:
   ```sql
   SELECT DATE(entregado_en) AS dia, COUNT(*) AS pedidos, SUM(total) AS ventas
     FROM pedidos WHERE estado = 'Entregado' GROUP BY dia ORDER BY dia;
   ```
3. Las siguientes consultas deben devolver **0**:
   ```sql
   SELECT COUNT(*) FROM pedidos
    WHERE (estado = 'Entregado' AND (entregado_en IS NULL OR entregado_en <> actualizado_en))
       OR (estado <> 'Entregado' AND entregado_en IS NOT NULL);
   SELECT COUNT(*) FROM pedidos WHERE usuario_id IS NOT NULL;
   SELECT COUNT(*) FROM movimientos_inventario WHERE usuario_id IS NOT NULL;
   SELECT COUNT(*) FROM pedido_estados;
   ```
4. `SELECT * FROM configuracion_restaurante;` debe devolver una sola fila con `RESTORA`, `RD$`, 0.00, 0.00 y 1.
5. `SHOW CREATE TABLE` de cada tabla debe coincidir con una base creada desde `database/restora.sql`.

### Reversión (solo si fuera imprescindible)

Antes de revertir, hay que hacer un respaldo: se perderían el historial de estados, la configuración guardada y los autores registrados después de la migración. Además, el código de esta fase **necesita** estas columnas, así que habría que volver también a la versión anterior de la aplicación.

```sql
DROP TABLE IF EXISTS configuracion_restaurante;
DROP TABLE IF EXISTS pedido_estados;
ALTER TABLE movimientos_inventario DROP FOREIGN KEY fk_movimientos_usuario, DROP KEY idx_movimientos_usuario, DROP COLUMN usuario_id;
ALTER TABLE pedidos DROP CONSTRAINT chk_pedidos_entregado;
ALTER TABLE pedidos DROP FOREIGN KEY fk_pedidos_usuario, DROP KEY idx_pedidos_usuario,
  DROP KEY idx_pedidos_estado_entregado, DROP COLUMN usuario_id, DROP COLUMN entregado_en;
```

## Ensayo realizado (09/12/2026, solo en `restora_test`)

**Respaldo** de `restora` antes de cualquier prueba: `database/backups/restora_20261209_160754_pre_004.sql`.
- Carpeta ignorada por Git. SHA-256 `91a416b37d0649a5…`.
- Verificado cargándolo en `restora_test`: los checksums de las 9 tablas son **idénticos** a los de `restora`.

| Ensayo | Resultado |
|---|---|
| **A. Datos sintéticos** con fechas límite (entregas a las 23:59:59, a las 00:00, cruces de día, semana, mes y año): 12 pedidos en los 5 estados y 2 movimientos, sobre el esquema anterior a la migración | Columnas existentes **idénticas**. Los 8 pedidos entregados tienen `entregado_en = actualizado_en`; los demás, NULL. Ningún autor ni historial inventado. Ventas, series por hora y por día y productos vendidos **idénticos** en 9 rangos de fechas |
| Restricciones | 4 de 4 casos inválidos rechazados: Entregado sin fecha, no entregado con fecha, segunda fila de configuración e ITBIS mayor que 100 |
| **B. Copia de los datos reales** (el respaldo cargado en `restora_test`) | 3 pedidos (1 entregado) y 14 movimientos. Huellas MD5 y checksums **idénticos** antes y después; ventas por día idénticas (09/12/2026: 1 pedido, RD$75.00) |
| **C. Esquema** | Las 11 tablas de la base migrada son **idénticas** (`SHOW CREATE TABLE`) a las de `database/restora.sql` |
| **Procedimiento de este documento** (pasos 2 a 4 con el cliente `mysql`) | Ejecutado tal cual sobre la copia: todas las comprobaciones correctas |
| **Reversión** (SQL de este documento) sobre una base creada desde `restora.sql` | El esquema resultante (9 tablas) es **idéntico** al anterior a la migración |

Después de cada ensayo, `restora_test` se volvió a crear con `npm run test:preparar`, que borra la copia de los datos reales.

Durante el ensayo, la base `restora` no se modificó: sus checksums al terminar eran los mismos que al empezar.

### Revisión de seguridad previa (09/12/2026, en `restora_test`)

- **Doble ejecución:** la segunda falla en la primera sentencia (`ERROR 1060`) sin cambiar nada.
- **Interrupción:** se simuló un corte después de cada uno de los pasos 1 a 6.
  - Al relanzar el archivo, siempre se detiene sin cambios.
  - Ejecutando a mano las sentencias restantes se obtiene el esquema completo, sin incoherencias.
- **Reversión inmediata con datos:** los checksums de las 9 tablas quedan idénticos a los de `restora` original.

## Aplicación en `restora` (09/12/2026)

1. **Antes:**
   - Sin backend en ejecución ni conexiones a `restora`.
   - Checksums de las 9 tablas idénticos a los del respaldo verificado `restora_20261209_160754_pre_004.sql`.
   - Comprobaciones previas: 0 filas, es decir, migración no aplicada.
2. **Ejecución:** `mysql ... restora < database/migraciones/004_cimientos_datos.sql`, con código de salida 0.
3. **Después:**
   - Huellas MD5 de `pedidos` (3) y `movimientos_inventario` (14) y checksums de las otras 7 tablas: **idénticos**.
   - Ventas por día idénticas (09/12/2026: 1 pedido, RD$75.00).
   - Incoherencias de `entregado_en`, autores inventados e historial: **0**.
   - Configuración: una fila (RESTORA, RD$, 0 %, 0 %, precios con impuestos incluidos).
   - Pedidos: 1 Entregado con `entregado_en` fijada y 2 Cancelados sin ella.
   - Esquema de las 11 tablas **idéntico** a `database/restora.sql`.
4. **Arranque de la aplicación** de la rama `feature/fase0-cimientos` contra `restora`: páginas 200, API protegida 401 sin sesión y cabecera CSP presente.

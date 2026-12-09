# Migración 005: facturación interna (segunda etapa, Fase 3)

Archivo: `database/migraciones/005_facturacion.sql`.
Esquema resultante: `database/restora.sql`, que ya incluye estos cambios.

> **Estado:** **aplicada a `restora` el 09/12/2026**, con autorización expresa y siguiendo este procedimiento. Resultados en "Aplicación en `restora`" al final del documento.
>
> La rama `feature/fase3-facturacion` **requiere** esta migración: en una base sin migrar fallan la página Facturación y el detalle de los pedidos.

## Qué cambia

| Tabla nueva | Contenido |
|---|---|
| `secuencias` | Contador de numeración por nombre. Fila inicial `('factura', 1)` |
| `facturas` | Cabecera de la factura con su copia fija: emisor, cliente, mesa, configuración de impuestos e importes. También el estado (Emitida o Anulada), el autor y los datos de anulación |
| `factura_detalle` | Copia fija de las líneas: descripción, cantidad, precio unitario y subtotal |
| `factura_pedidos` | Pedidos que cubre cada factura, con `vigente` (1 o NULL) |

**Es aditiva:** no modifica ni borra tablas, columnas ni filas existentes. Solo crea las 4 tablas e inserta la fila de la secuencia.

### Decisiones

- **Numeración sin huecos.**
  - Se usa la fila `secuencias('factura')`, que se bloquea con `SELECT … FOR UPDATE` dentro de la transacción de emisión. Si la emisión falla, el `ROLLBACK` devuelve el contador.
  - No se usa `AUTO_INCREMENT`, porque no retrocede tras un `ROLLBACK` y dejaría huecos.
  - `facturas.numero` es `UNIQUE`.
- **Un pedido, una factura vigente.**
  - `UNIQUE (pedido_id, vigente)` en `factura_pedidos`. Al anular una factura, `vigente` pasa a `NULL`. MariaDB admite varios `NULL` en una clave única, así que el pedido se puede volver a facturar sin perder el vínculo histórico con la factura anulada.
- **Copia fija.** Al emitir se copia todo lo que se imprime: los datos del restaurante, los porcentajes, la moneda, el número de mesa y las líneas. Cambiar después la configuración, los precios o las mesas no altera una factura ya emitida.
- **Restricciones CHECK:**
  - `total = subtotal + itbis + servicio`;
  - importes ≥ 0;
  - porcentajes de 0 a 100;
  - estado y método de pago válidos;
  - coherencia de la anulación: una factura Anulada tiene fecha, autor y motivo, y una Emitida no tiene ninguno;
  - en las líneas, `subtotal = cantidad × precio_unitario` y cantidad mayor que 0.
- **Claves foráneas:**
  - `RESTRICT` hacia `usuarios`, `pedidos` y `facturas`: nada se borra en cascada;
  - `SET NULL` hacia `mesas` y `productos`: la factura conserva sus copias aunque se borre la mesa o el producto.
- **Las facturas no se borran;** se anulan.

## Ensayo en `restora_test` (09/12/2026)

Sobre una **copia de los datos reales** de `restora`. Para obtenerla, en `restora` solo se hizo un `mysqldump --single-transaction` de lectura.

1. **Copia:** `restora_test` se cargó con esa copia (11 tablas, estado de la migración 004). Sus checksums eran idénticos a los de `restora`.
2. **Aplicación:** `mysql … restora_test < 005_facturacion.sql` terminó con código 0. Quedaron 15 tablas y la secuencia `factura` = 1.
3. **Datos existentes:** los checksums de las 11 tablas anteriores eran **idénticos**.
4. **Esquema:** idéntico al que se obtiene creando la base desde `database/restora.sql` (comparación de `mysqldump --no-data`).
5. **Segunda ejecución:** se detiene en la primera sentencia (`ERROR 1050: Table 'secuencias' already exists`) sin cambiar nada: esquema idéntico y secuencia sin tocar.
6. **Uso con los datos reales:**
   - Se emitió una factura del pedido Entregado real (RD$75.00): F-000001, 1 línea, total 75.00.
   - Repetirla devolvió 409 `pedido_ya_facturado`.
   - Las 11 tablas originales siguieron idénticas, porque facturar no modifica los pedidos.
7. **Reversión:** ver abajo. Checksums y esquema quedaron **idénticos** a los de antes de migrar.

## Procedimiento para aplicarla a `restora` (requiere autorización)

1. **Detener el backend.** Comprobar que no hay conexiones a `restora`.
2. **Respaldo:**
   ```bash
   mysqldump -u root -p --default-character-set=utf8mb4 --single-transaction --routines --triggers \
     restora > database/backups/restora_AAAAMMDD_HHMMSS_pre_005.sql
   ```
   Verificarlo cargándolo en `restora_test` y comparando con `CHECKSUM TABLE` las 11 tablas.
3. **Comprobación previa:** `SHOW TABLES LIKE 'facturas';` debe devolver 0 filas.
4. **Guardar los checksums** de las 11 tablas:
   ```sql
   CHECKSUM TABLE usuarios, sesiones, mesas, reservas, categorias, productos, pedidos,
     pedido_detalle, movimientos_inventario, pedido_estados, configuracion_restaurante;
   ```
5. **Aplicar:**
   ```bash
   mysql -u root -p --default-character-set=utf8mb4 restora < database/migraciones/005_facturacion.sql
   ```
6. **Verificar:**
   - 15 tablas;
   - `SELECT * FROM secuencias;` devuelve `factura | 1`;
   - los checksums del paso 4 no cambian;
   - el esquema es igual al de `restora.sql`.
7. **Arrancar la rama `feature/fase3-facturacion`.** Desde entonces no deben ejecutarse contra `restora` ramas anteriores si se quiere conservar la coherencia de la facturación. Las ramas anteriores no conocen las tablas nuevas y no las tocan, pero dejarían de mostrar las facturas.

## Aplicación en `restora` (09/12/2026)

1. **Antes:**
   - Rama `feature/fase3-facturacion`, sin backend en ejecución y sin conexiones a `restora`.
   - Comprobación previa (`SHOW TABLES LIKE 'facturas'`): 0 filas.
   - Checksums de las 11 tablas y ventas por día guardados.
2. **Respaldo:** `database/backups/restora_20261209_180829_pre_005.sql`.
   - Es la copia de los datos actuales que se verificó en el ensayo (mismo SHA-256); `restora` no había cambiado desde entonces.
   - Se volvió a verificar restaurándolo en `restora_test`: los 11 checksums son idénticos.
   - No se sobrescribió ningún respaldo.
3. **Ejecución:** `mysql … restora < database/migraciones/005_facturacion.sql`, con código de salida 0.
4. **Después:**
   - Checksums de las 11 tablas anteriores: **idénticos**.
   - Ventas por día idénticas (09/12/2026: 1 pedido, RD$75.00).
   - 15 tablas: las 4 nuevas presentes, secuencia `factura` = 1 y ninguna factura.
   - Esquema **idéntico** a `database/restora.sql`.
5. **Arranque de la aplicación** (`feature/fase3-facturacion`) contra `restora`:
   - `facturacion.html` responde 200, la API responde 401 sin sesión y la cabecera CSP está presente; el registro no muestra errores.
   - Consultas de solo lectura con el código de la rama: pendientes de facturar (pedido #1), vista previa (RD$75.00), detalle del pedido (sin factura) y listado (0 facturas), todas con 200.
   - Los datos no cambiaron.

## Reversión

Sin pérdida **solo mientras no se haya emitido ninguna factura**. Después, borraría las facturas emitidas; en ese caso, restaurar el respaldo.

```sql
DROP TABLE factura_pedidos;
DROP TABLE factura_detalle;
DROP TABLE facturas;
DROP TABLE secuencias;
```

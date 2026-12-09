# Base de Datos - Restora

## Motor y bases

- Motor: MariaDB 10.4 (incluido en XAMPP) o MySQL 8. Tablas InnoDB, `utf8mb4`.
- XAMPP se usa **solo** como servidor de base de datos; el backend es Node.js.

| Base | Uso | Quién la modifica |
|---|---|---|
| `restora` | Base **original** con los datos reales del proyecto. | La aplicación (`npm start`). Las migraciones solo con autorización. |
| `restora_test` | Base de **pruebas**. Se borra y se recrea en cada ejecución. | `npm run test:preparar`, `npm test`, `npm run test:e2e`. |

Las pruebas comprueban con `SELECT DATABASE()` que están conectadas a `restora_test` antes de borrar nada, y el script de preparación solo acepta ese nombre.

## Archivos

| Archivo | Contenido |
|---|---|
| `database/restora.sql` | Esquema **completo y actual** (sin datos). Sirve para crear una base desde cero. |
| `database/migraciones/001_reservas_disponibilidad.sql` | Cambios para actualizar una base creada antes del módulo de reservas actual. |
| `database/migraciones/002_inventario_pedidos.sql` | Tablas de Inventario y Pedidos (solo `CREATE TABLE`). |
| `database/migraciones/003_autenticacion.sql` | Columnas de `usuarios` (activo, último acceso), CHECK de rol y tabla `sesiones`. |
| `database/migraciones/004_cimientos_datos.sql` | Autor y fecha de entrega en `pedidos`, historial `pedido_estados`, autor en `movimientos_inventario` y tabla `configuracion_restaurante`. Ver [migracion-004.md](migracion-004.md). |
| `database/migraciones/005_facturacion.sql` | Facturación interna: tablas `secuencias`, `facturas`, `factura_detalle` y `factura_pedidos`. Ver [migracion-005.md](migracion-005.md). |
| `database/usuarios.sql` | Vacío. La tabla `usuarios` está definida en `restora.sql`. |
| `database/backups/` | Respaldos locales. **Ignorada por Git** (contiene datos y hashes de contraseñas). |

## Tablas

### usuarios

| Columna | Tipo | Notas |
|---|---|---|
| id | INT PK AUTO_INCREMENT | |
| nombre | VARCHAR(100) | |
| email | VARCHAR(150) UNIQUE | Se guarda en minúsculas |
| password | VARCHAR(255) | Hash bcrypt |
| rol | VARCHAR(30) | CHECK: `Administrador` o `Empleado` |
| activo | TINYINT(1) | 0 = no puede iniciar sesión (las cuentas no se borran) |
| ultimo_acceso | DATETIME NULL | Último inicio de sesión |
| creado_en, actualizado_en | TIMESTAMP | |

### sesiones

| Columna | Tipo | Notas |
|---|---|---|
| id | INT PK AUTO_INCREMENT | |
| usuario_id | INT FK → usuarios.id | ON DELETE CASCADE |
| token_hash | CHAR(64) UNIQUE | SHA-256 del token de la cookie (el token no se guarda) |
| creado_en | DATETIME | Inicio de sesión (duración máxima) |
| ultimo_uso | DATETIME | Última actividad (caducidad por inactividad) |
| ip, agente | VARCHAR NULL | Origen de la sesión |

Funcionamiento: [seguridad.md](seguridad.md).

### mesas

| Columna | Tipo | Notas |
|---|---|---|
| id | INT PK AUTO_INCREMENT | |
| numero | INT UNIQUE | Número visible de la mesa |
| capacidad | INT | Personas |
| estado | VARCHAR(20) | Estado **físico actual**: `Disponible` u `Ocupada` |

`Reservada` ya no se guarda en esta tabla. Si una mesa está reservada en un horario se calcula a partir de `reservas` (ver [modulo-reservas.md](modulo-reservas.md)).

### reservas

| Columna | Tipo | Notas |
|---|---|---|
| id | INT PK AUTO_INCREMENT | |
| cliente | VARCHAR(100) | |
| telefono | VARCHAR(30) | |
| fecha | DATE | |
| hora | TIME | Hora de llegada; la reserva dura `RESERVA_DURACION_MIN` (120) |
| personas | INT | CHECK 1 a 50 |
| mesa_id | INT FK → mesas.id | ON DELETE **RESTRICT**, ON UPDATE CASCADE |
| estado | VARCHAR(20) | CHECK: `Pendiente`, `Confirmada`, `Cancelada`, `Completada`, `No asistió` |
| notas | VARCHAR(255) NULL | Opcional |
| creado_en | TIMESTAMP | |
| actualizado_en | TIMESTAMP | Se actualiza solo en cada UPDATE |

Índices: `idx_reservas_mesa_fecha_hora (mesa_id, fecha, hora)` para buscar solapamientos y `idx_reservas_fecha_hora (fecha, hora)` para el listado.

### categorias

| Columna | Tipo | Notas |
|---|---|---|
| id | INT PK AUTO_INCREMENT | |
| nombre | VARCHAR(60) UNIQUE | |
| creado_en | TIMESTAMP | |

### productos

| Columna | Tipo | Notas |
|---|---|---|
| id | INT PK AUTO_INCREMENT | |
| nombre | VARCHAR(100) UNIQUE | |
| descripcion | VARCHAR(255) NULL | |
| categoria_id | INT NULL FK → categorias.id | ON DELETE **RESTRICT** |
| precio | DECIMAL(10,2) | CHECK >= 0 |
| cantidad | INT | Existencias. CHECK >= 0. Solo cambia con movimientos o pedidos |
| stock_minimo | INT | CHECK >= 0. Alerta si `cantidad <= stock_minimo` |
| activo | TINYINT(1) | 0 = no se ofrece en Pedidos |
| creado_en, actualizado_en | TIMESTAMP | |

### pedidos

| Columna | Tipo | Notas |
|---|---|---|
| id | INT PK AUTO_INCREMENT | Número del pedido |
| mesa_id | INT NULL FK → mesas.id | ON DELETE **RESTRICT**. NULL = sin mesa |
| usuario_id | INT NULL FK → usuarios.id | Quién lo registró (RESTRICT). NULL en los pedidos anteriores a la migración 004 |
| cliente | VARCHAR(100) NULL | Obligatorio (en la API) si no hay mesa |
| estado | VARCHAR(20) | CHECK: `Pendiente`, `En preparación`, `Listo`, `Entregado`, `Cancelado` |
| notas | VARCHAR(255) NULL | |
| total | DECIMAL(10,2) | Calculado por el backend |
| existencias_descontadas | TINYINT(1) | 1 mientras las existencias del pedido estén descontadas |
| creado_en, actualizado_en | TIMESTAMP | Fecha y hora del pedido |
| entregado_en | TIMESTAMP NULL | Momento de la entrega = **fecha de la venta**. Se fija al pasar a Entregado y no cambia después. CHECK: no es NULL si y solo si el estado es Entregado |

Índices: `estado`, `creado_en`, `mesa_id`, `usuario_id` y `(estado, entregado_en)` (reportes de ventas).

### pedido_estados

Historial de estados de cada pedido (migración 004). Se escribe en la misma transacción que el cambio de estado.

| Columna | Tipo | Notas |
|---|---|---|
| id | INT PK AUTO_INCREMENT | |
| pedido_id | INT FK → pedidos.id | ON DELETE CASCADE |
| estado_anterior | VARCHAR(20) NULL | NULL = registro del pedido (nace Pendiente). CHECK: estado válido y distinto del nuevo |
| estado_nuevo | VARCHAR(20) | CHECK: uno de los 5 estados. **UNIQUE (pedido_id, estado_nuevo)**: sin ciclos de estados, cada uno se alcanza como mucho una vez |
| usuario_id | INT NULL FK → usuarios.id | Quién hizo el cambio (RESTRICT). La aplicación siempre lo registra |
| creado_en | TIMESTAMP | Fecha y hora del cambio |

### pedido_detalle

| Columna | Tipo | Notas |
|---|---|---|
| id | INT PK AUTO_INCREMENT | |
| pedido_id | INT FK → pedidos.id | ON DELETE CASCADE |
| producto_id | INT FK → productos.id | ON DELETE **RESTRICT**. UNIQUE (pedido_id, producto_id) |
| cantidad | INT | CHECK > 0 |
| precio_unitario, subtotal | DECIMAL(10,2) | Precio copiado del producto al crear o editar |

### movimientos_inventario

| Columna | Tipo | Notas |
|---|---|---|
| id | INT PK AUTO_INCREMENT | |
| producto_id | INT FK → productos.id | ON DELETE CASCADE (solo se borra un producto que no está en pedidos) |
| tipo | VARCHAR(10) | CHECK: `Entrada`, `Salida` |
| cantidad | INT | CHECK > 0 |
| cantidad_anterior, cantidad_nueva | INT | Existencias antes y después |
| motivo | VARCHAR(255) NULL | |
| pedido_id | INT NULL FK → pedidos.id | Movimiento generado por un pedido (confirmar o cancelar) |
| usuario_id | INT NULL FK → usuarios.id | Quién hizo el movimiento (RESTRICT). NULL en los anteriores a la migración 004 |
| creado_en | TIMESTAMP | |

Detalles y reglas: [modulo-inventario-pedidos.md](modulo-inventario-pedidos.md).

### configuracion_restaurante

Una sola fila (`id = 1`, CHECK). Datos del restaurante e impuestos para los documentos imprimibles. Ver [configuracion.md](configuracion.md).

| Columna | Tipo | Notas |
|---|---|---|
| id | TINYINT PK | Siempre 1 |
| nombre | VARCHAR(100) | Por defecto `RESTORA` |
| rnc | VARCHAR(11) NULL | Solo dígitos (9 u 11) |
| direccion | VARCHAR(255) NULL | |
| telefono | VARCHAR(30) NULL | |
| moneda | VARCHAR(8) | Por defecto `RD$` |
| itbis_porcentaje, servicio_porcentaje | DECIMAL(5,2) | Por defecto 0. CHECK de 0 a 100 |
| precios_incluyen_impuestos | TINYINT(1) | Por defecto 1 (el precio es el importe final) |
| pie_documentos | VARCHAR(255) NULL | |
| actualizado_por | INT NULL FK → usuarios.id | Autor del último cambio (RESTRICT) |
| actualizado_en | TIMESTAMP | |

### secuencias, facturas, factura_detalle, factura_pedidos

Facturación interna (migración 005). Detalle de columnas, restricciones y decisiones en [migracion-005.md](migracion-005.md); reglas en [modulo-facturacion.md](modulo-facturacion.md).

| Tabla | Claves y restricciones principales |
|---|---|
| secuencias | PK `nombre`. Fila `('factura', siguiente)`: numeración sin huecos (bloqueo `FOR UPDATE` en la transacción de emisión) |
| facturas | `numero` UNIQUE. Copia fija del emisor, cliente, mesa, porcentajes, moneda e importes. CHECK: `total = subtotal + itbis + servicio`, estado (`Emitida`/`Anulada`), método de pago y coherencia de la anulación |
| factura_detalle | Copia fija de las líneas. CHECK: `subtotal = cantidad × precio_unitario`, cantidad > 0 |
| factura_pedidos | PK `(factura_id, pedido_id)`. **UNIQUE `(pedido_id, vigente)`**: un pedido en una sola factura vigente (`vigente` = 1; NULL al anular) |

### Relaciones

```
mesas      1 ──── N reservas                (reservas.mesa_id, RESTRICT)
mesas      1 ──── N pedidos                 (pedidos.mesa_id, NULL = sin mesa, RESTRICT)
pedidos    1 ──── N pedido_detalle          (CASCADE)
productos  1 ──── N pedido_detalle          (RESTRICT)
categorias 1 ──── N productos               (productos.categoria_id, NULL = sin categoría, RESTRICT)
productos  1 ──── N movimientos_inventario  (CASCADE)
pedidos    1 ──── N movimientos_inventario  (movimientos.pedido_id, NULL si es manual, RESTRICT)
usuarios   1 ──── N sesiones                (CASCADE)
pedidos    1 ──── N pedido_estados          (CASCADE)
usuarios   1 ──── N pedidos                 (pedidos.usuario_id, autor, RESTRICT)
usuarios   1 ──── N pedido_estados          (autor de cada cambio, RESTRICT)
usuarios   1 ──── N movimientos_inventario  (autor, RESTRICT)
usuarios   1 ──── 1 configuracion_restaurante (actualizado_por, RESTRICT)
facturas   1 ──── N factura_detalle         (RESTRICT)
facturas   N ──── N pedidos                 (factura_pedidos; un pedido en una sola factura vigente)
mesas      1 ──── N facturas                (SET NULL; la factura conserva mesa_numero)
productos  1 ──── N factura_detalle         (SET NULL; la línea conserva descripción y precio)
usuarios   1 ──── N facturas                (usuario_id emisor, anulada_por; RESTRICT)
```

## Configuración de la conexión

`backend/config/database.js`:

- Lee `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD` y `DB_NAME` del `.env`. Si faltan, usa los valores originales (`localhost`, `3306`, `root`, `restora`). Ver `backend/.env.example`.
- `dateStrings: ['DATE']`: las fechas llegan como `'YYYY-MM-DD'`, sin conversión de zona horaria.
- Cada conexión activa el **modo estricto** (`STRICT_TRANS_TABLES`…). El servidor de XAMPP no lo trae activado y recortaba en silencio los valores demasiado largos.

## Bloqueos con nombre

El módulo de reservas usa `GET_LOCK` / `RELEASE_LOCK` (bloqueos con nombre de MariaDB/MySQL) para poner en fila las operaciones sobre un mismo teléfono.

- **No crean tablas ni columnas** y no modifican el esquema.
- Los nombres tienen la forma `<base>:tel:<10 dígitos>`. Por ejemplo, `restora:tel:8095551234`. Así las bases `restora` y `restora_test` no se interfieren, aunque compartan servidor.
- Se liberan siempre al terminar la transacción. Para comprobar que no queda ninguno retenido: `SELECT IS_FREE_LOCK('restora:tel:8095551234');` (1 = libre).

## Migración 001 (módulo de reservas)

Los ajustes posteriores (duplicados configurables, reservas por cerrar, reservas del día en Mesas) **no requirieron cambios de esquema**. La migración 001 es la única.

| Cambio | Motivo |
|---|---|
| `notas`, `creado_en`, `actualizado_en` | Detalle y trazabilidad de cada reserva |
| Índices `(mesa_id, fecha, hora)` y `(fecha, hora)` | Búsqueda rápida de solapamientos y listados |
| CHECK de `personas` y `estado` | La base rechaza valores imposibles aunque falle la aplicación |
| FK `ON DELETE CASCADE` → `RESTRICT` | Antes, **borrar una mesa borraba en silencio todas sus reservas** |
| `mesas.estado = 'Reservada'` → `'Disponible'` | "Reservada" pasa a ser un valor calculado |

Antes de aplicarla hay que ejecutar las dos consultas de verificación previa que están al inicio del archivo; ambas deben devolver 0 filas.

Las reservas que ya existían reciben como `creado_en` la fecha en que se aplica la migración, porque el esquema anterior no guardaba ese dato.

### Estado en cada base

| Base | Estado |
|---|---|
| `restora_test` | Creada desde `restora.sql` (equivale a tener la migración aplicada). |
| Copia temporal de `restora` (`restora_migracion_prueba`, ya eliminada) | Migración aplicada con éxito el 07/12/2026. El esquema resultante fue **idéntico** al de `restora.sql`. |
| `restora` (original) | **Aplicada el 08/12/2026.** Respaldo previo: `database/backups/restora_20261208_180358_pre_migracion_001.sql` (verificado restaurándolo en una base temporal, checksums idénticos). Esquema resultante **idéntico** al de `restora.sql`. Datos conservados: 1 usuario, 5 mesas y la reserva #1; la mesa 5 pasó de "Reservada" a "Disponible". |

### Incidencia al aplicarla en `restora` (resuelta)

La primera versión del archivo usaba `DROP KEY mesa_id`. En la base original ese índice lo había creado InnoDB automáticamente junto con la clave foránea, y InnoDB lo eliminó solo al añadirse `idx_reservas_mesa_fecha_hora`. Por eso la sentencia falló (`ERROR 1091`) después de aplicar las columnas e índices nuevos y de quitar la FK antigua. En las copias restauradas desde un volcado el índice es explícito, y por eso el ensayo previo no lo detectó.

- No se modificó ni perdió ningún dato: el fallo ocurrió antes de los pasos que tocan datos.
- Se completaron a mano los dos pasos restantes (nueva FK `fk_reservas_mesa` y el `UPDATE` de mesas).
- El archivo ahora usa `DROP KEY IF EXISTS mesa_id`, así funciona en los dos casos.

## Migración 002 (Inventario y Pedidos)

Solo crea las 5 tablas nuevas (`CREATE TABLE IF NOT EXISTS`). No modifica ni borra ninguna tabla o dato existente. Las claves foráneas hacia `mesas` son `RESTRICT`: ya no se puede borrar una mesa que tenga pedidos (la API responde 409).

| Base | Estado |
|---|---|
| `restora_test` | Creada desde `restora.sql`. |
| `restora` (original) | **Aplicada el 08/12/2026.** Respaldo previo: `database/backups/restora_20261208_184101_pre_migracion_002.sql`, verificado restaurándolo en una base temporal (checksums idénticos). Se ensayó antes en esa copia. Después de aplicarla: esquema **idéntico** al de `restora.sql` (8 tablas) y checksums de `usuarios`, `mesas` y `reservas` sin cambios. No se insertaron productos ni pedidos. |

## Migración 003 (autenticación y sesiones)

Aditiva: añade a `usuarios` las columnas `activo` (por defecto 1), `ultimo_acceso` y `actualizado_en`, una restricción CHECK del rol (`Administrador`, `Empleado`) y crea la tabla `sesiones`. No borra ni modifica ningún valor existente.

Verificación previa (debe devolver 0 filas): `SELECT id, rol FROM usuarios WHERE rol NOT IN ('Administrador', 'Empleado');`

| Base | Estado |
|---|---|
| `restora_test` | Creada desde `restora.sql`. |
| `restora` (original) | **Aplicada el 09/12/2026.** Respaldo previo: `database/backups/restora_20261209_055159_pre_migracion_003.sql`, verificado restaurándolo en una base temporal (checksums de las 8 tablas idénticos). Se ensayó antes en esa copia. Después: esquema **idéntico** al de `restora.sql` (9 tablas); las columnas originales de `usuarios` no cambiaron (comparadas con un hash MD5) y las demás tablas conservan sus checksums. La cuenta existente quedó activa y con rol Administrador. |

## Migración 004 (cimientos de datos, segunda etapa)

Aditiva. Añade:
- a `pedidos`: `usuario_id`, `entregado_en`, sus índices y el CHECK `chk_pedidos_entregado`;
- a `movimientos_inventario`: `usuario_id`;
- las tablas `pedido_estados` y `configuracion_restaurante`.

El único `UPDATE` rellena `entregado_en` con el `actualizado_en` de los pedidos ya entregados y conserva ese `actualizado_en`. Los registros anteriores quedan sin autor y sin historial: no se inventan datos.

| Base | Estado |
|---|---|
| `restora_test` | Creada desde `restora.sql`. Además, ensayo completo (datos sintéticos, copia de los datos reales, esquema y reversión) |
| `restora` (original) | **Aplicada el 09/12/2026.** Respaldo previo: `database/backups/restora_20261209_160754_pre_004.sql` (verificado restaurándolo: checksums idénticos). Después: datos originales intactos (huellas MD5 y checksums), ventas por día idénticas y esquema **idéntico** al de `restora.sql` (11 tablas). No deben ejecutarse versiones anteriores de la aplicación contra esta base |

Procedimiento, comprobaciones y resultados del ensayo: [migracion-004.md](migracion-004.md).

## Migración 005 (facturación interna, segunda etapa)

Aditiva: solo crea `secuencias`, `facturas`, `factura_detalle` y `factura_pedidos`, e inserta la fila `('factura', 1)`. No modifica datos existentes.

| Base | Estado |
|---|---|
| `restora_test` | Creada desde `restora.sql`. Además, ensayo sobre una copia de los datos reales: datos intactos, esquema idéntico a `restora.sql` (15 tablas), segunda ejecución sin efecto, emisión con los datos reales y reversión |
| `restora` (original) | **Aplicada el 09/12/2026.** Respaldo previo: `database/backups/restora_20261209_180829_pre_005.sql` (verificado restaurándolo: checksums idénticos). Después: 11 tablas anteriores con checksums idénticos, ventas por día idénticas y esquema **idéntico** al de `restora.sql` (15 tablas) |

Procedimiento y resultados del ensayo: [migracion-005.md](migracion-005.md).

## Respaldos

### Crear un respaldo

```bash
mysqldump -u root -p --default-character-set=utf8mb4 --single-transaction \
  --routines --triggers --databases restora > database/backups/restora_AAAAMMDD_HHMMSS.sql
```

En XAMPP (Windows), `mysqldump` está en `C:\xampp\mysql\bin\`.

Sin `--databases` (como el respaldo de la migración 004), el archivo no incluye `CREATE DATABASE` ni `USE`. En ese caso se carga directamente en una base de pruebas: `mysql -u root -p restora_test < respaldo.sql`.

### Verificar un respaldo sin tocar `restora`

Con `--databases`, el respaldo incluye `CREATE DATABASE restora` y `USE restora`. **No lo cargue tal cual para verificarlo:** sobrescribiría la base original. En su lugar:

1. Haga una copia del archivo cambiando el nombre de la base:
   ```bash
   sed 's/`restora`/`restora_verificacion`/g' respaldo.sql > verificacion.sql
   ```
2. Confirme que la copia ya no menciona `` `restora` ``.
3. Cargue la copia y compare las dos bases:
   ```sql
   CHECKSUM TABLE restora.reservas, restora_verificacion.reservas EXTENDED;
   ```
   (Repita con `usuarios` y `mesas`.)
4. Borre la base `restora_verificacion`.

### Respaldo existente

| Archivo | Fecha | Verificación |
|---|---|---|
| `database/backups/restora_20261207_174126_pre_reservas.sql` | 07/12/2026, antes de cualquier cambio | Restaurado en una base temporal: los checksums de `usuarios`, `mesas` y `reservas` coinciden con el original (1 usuario, 5 mesas, 1 reserva). SHA-256 `347a23b3…2c1801e`. |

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
| rol | VARCHAR(30) | Por defecto `Administrador` |
| creado_en | TIMESTAMP | |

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

### Relaciones

```
mesas 1 ──── N reservas      (reservas.mesa_id → mesas.id, RESTRICT)
usuarios                     (sin relaciones por ahora)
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

## Respaldos

### Crear un respaldo

```bash
mysqldump -u root -p --default-character-set=utf8mb4 --single-transaction \
  --routines --triggers --databases restora > database/backups/restora_AAAAMMDD_HHMMSS.sql
```

En XAMPP (Windows), `mysqldump` está en `C:\xampp\mysql\bin\`.

### Verificar un respaldo sin tocar `restora`

El respaldo incluye `CREATE DATABASE restora` y `USE restora`. **No lo cargue tal cual para verificarlo:** sobrescribiría la base original. En su lugar:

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

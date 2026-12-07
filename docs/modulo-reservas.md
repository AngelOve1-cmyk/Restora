# Módulo de Reservas - Restora

Gestión de reservas con disponibilidad por fecha y hora, sin reservas solapadas y con los datos guardados en MariaDB.

Rama: `feature/reservas` · Estructura de la base de datos: [base-de-datos.md](base-de-datos.md)

## 1. Funcionalidades

- Registrar una reserva: cliente, teléfono, personas, fecha, hora, mesa, estado inicial y notas.
- Listar reservas con filtros: fecha, estado, texto (cliente o teléfono) y, opcionalmente, fechas anteriores.
- Ver el detalle completo de una reserva, incluidas las fechas de registro y de última modificación.
- Editar los datos de una reserva activa.
- Cambiar el estado según las transiciones permitidas.
- Cancelar y eliminar reservas.
- Elegir mesa solo entre las libres para esa fecha, hora y número de personas.
- Impedir reservas solapadas en la misma mesa, **también cuando llegan al mismo tiempo**.
- Validar los datos en el navegador **y** en el servidor.

## 2. Reglas de negocio

Todas están definidas en `backend/config/reservas.js`. El frontend las obtiene de `GET /api/reservas/configuracion`, así que no hay que repetirlas a mano.

| Regla | Valor |
|---|---|
| Duración de cada reserva | 120 minutos (`RESERVA_DURACION_MIN`) |
| Horario del restaurante | 11:00 a 23:00 (`RESERVA_HORA_APERTURA` / `RESERVA_HORA_CIERRE`) |
| Primera hora de llegada | 11:00 |
| Última hora de llegada | 21:00 (cierre menos duración: ninguna reserva cruza la medianoche) |
| Anticipación máxima | 90 días |
| Personas | De 1 a 50, y nunca más que la capacidad de la mesa |
| Fecha y hora | Deben ser futuras al crear una reserva o al cambiarle la fecha u hora |

### Disponibilidad

- Una reserva ocupa su mesa de `hora` a `hora + 120 min`.
- **Estados activos** (ocupan la mesa): `Pendiente`, `Confirmada`.
- **Estados finales** (liberan la mesa): `Cancelada`, `Completada`, `No asistió`.
- Dos reservas activas de la misma mesa y fecha **chocan** si cada una empieza antes de que termine la otra.
  - Terminar justo cuando empieza la siguiente está permitido: 19:00–21:00 y 21:00–23:00 no chocan.
- **El estado físico de la mesa** (`mesas.estado`: Disponible u Ocupada) **es independiente de las reservas**. Ninguna operación de reservas lo modifica. Una mesa que ahora está "Ocupada" sí se puede reservar para otro momento; si la reserva es para hoy, el formulario lo indica.

### Duplicados

- **Misma mesa:** no puede haber dos reservas activas que se solapen → **409**.
- **Mismo cliente:** un teléfono no puede tener dos reservas activas que se solapen el mismo día, aunque sean en mesas distintas → **409**. Se comparan solo los dígitos, así que `(809) 555-1234` y `809.555.1234` cuentan como el mismo número.

### Estados y transiciones

```
Pendiente  ──► Confirmada, Cancelada
Confirmada ──► Pendiente, Completada*, No asistió*, Cancelada
Cancelada / Completada / No asistió ──► (finales)

* solo cuando ya llegó la hora de la reserva
```

- Al crear, solo se acepta `Pendiente` (valor por defecto) o `Confirmada`.
- Las reservas en un estado final no se pueden editar.
- **Eliminar:** permitido para cualquier estado excepto `Confirmada`, que debe cancelarse antes. Así se evita borrar por error una reserva ya comprometida con el cliente.
- **Editar sin cambiar la fecha ni la hora** está permitido aunque la hora ya haya pasado; por ejemplo, para corregir el teléfono de una reserva de hoy.

## 3. API

URL base: `http://localhost:3000/api/reservas`

| Método | Ruta | Descripción | Respuestas |
|---|---|---|---|
| GET | `/configuracion` | Reglas, horario, estados, transiciones y fecha y hora del servidor | 200 |
| GET | `/disponibilidad?fecha=&hora=&personas=&excluir=` | Estado de cada mesa para ese horario; `excluir` = id de la reserva que se está editando | 200, 400 |
| GET | `/?fecha=&desde=&hasta=&estado=&mesa_id=&q=` | Listado ordenado por fecha y hora (máximo 500) | 200, 400 |
| GET | `/:id` | Detalle | 200, 400, 404 |
| POST | `/` | Crear | 201, 400, 404, 409 |
| PUT | `/:id` | Editar datos (el campo `estado` se ignora) | 200, 400, 404, 409 |
| PATCH | `/:id/estado` | Cambiar estado: `{ "estado": "Confirmada" }` | 200, 400, 404, 409 |
| DELETE | `/:id` | Eliminar | 200, 400, 404, 409 |

**Cuerpo de POST y PUT:**

```json
{
  "cliente": "Ana Pérez",
  "telefono": "809-555-1234",
  "fecha": "2026-12-20",
  "hora": "19:30",
  "personas": 4,
  "mesa_id": 2,
  "estado": "Pendiente",
  "notas": "Cumpleaños"
}
```

**Cada reserva devuelta incluye**, además de sus columnas: `hora_fin`, `mesa_numero`, `mesa_capacidad`, `duracion_minutos`, `activa`, `editable`, `eliminable` y `transiciones_permitidas`. La interfaz usa estos campos para decidir qué botones mostrar.

**Formato de los errores:**

```json
// 400 - datos inválidos
{ "mensaje": "Hay datos inválidos en la reserva",
  "errores": { "personas": "La Mesa 1 tiene capacidad para 2 personas" } }

// 409 - conflicto
{ "mensaje": "La Mesa 2 ya tiene una reserva de 19:00 a 21:00 ese día",
  "conflicto": { "reserva_id": 7, "hora": "19:00", "hora_fin": "21:00", "estado": "Confirmada" } }
```

**Cambios en Mesas:**
- `DELETE /api/mesas/:id` responde **409** si la mesa tiene reservas. Antes respondía 500, o borraba las reservas.
- `POST` y `PUT /api/mesas` solo aceptan los estados `Disponible` y `Ocupada`.

## 4. Cómo se evitan los conflictos (transacciones)

`backend/utils/transaccion.js` ejecuta cada operación dentro de una transacción (nivel `READ COMMITTED`): `COMMIT` si todo va bien, `ROLLBACK` ante cualquier error, y la conexión se libera siempre.

| Operación | Pasos dentro de la transacción |
|---|---|
| Crear | `SELECT … FROM mesas … FOR UPDATE` → capacidad → solapamientos → teléfono duplicado → `INSERT` |
| Editar | Bloquear la reserva → validar → bloquear la mesa de destino → reglas (excluyéndose a sí misma) → `UPDATE` |
| Cambiar estado | Bloquear la reserva → validar la transición → `UPDATE` |
| Eliminar | Bloquear la reserva → comprobar que se puede eliminar → `DELETE` |

**Por qué funciona:** el `FOR UPDATE` sobre la fila de la mesa pone en fila todas las operaciones que intentan reservar esa mesa. La segunda espera a que la primera confirme y, cuando busca solapamientos, ya ve la reserva recién creada.

**Por qué no hay interbloqueos:** el orden de los bloqueos siempre es reserva → mesa. La mesa de origen no se bloquea, porque salir de una mesa no puede crear un conflicto en ella.

**Por qué no se usa un índice UNIQUE:** solo detectaría reservas a la misma hora exacta, no solapamientos, e impediría volver a reservar un horario después de cancelar la reserva anterior.

## 5. Archivos

### Nuevos

| Archivo | Contenido |
|---|---|
| `backend/config/reservas.js` | Reglas de negocio configurables |
| `backend/validators/reservasValidator.js` | Validaciones puras (sin base de datos) |
| `backend/utils/transaccion.js` | Helper `conTransaccion` |
| `backend/utils/tiempo.js` | Fechas, horas y cálculo de solapamiento |
| `backend/utils/errores.js` | `ErrorHttp` y respuestas de error en JSON |
| `backend/scripts/prepararBaseTest.js` | Crea `restora_test` desde `database/restora.sql` |
| `backend/tests/` | Pruebas unitarias, de integración y E2E |
| `backend/.env.example` | Variables de entorno (sin valores reales) |
| `frontend/js/reservas.js` | Interfaz del módulo |
| `database/migraciones/001_reservas_disponibilidad.sql` | Migración |
| `docs/modulo-reservas.md`, `docs/base-de-datos.md` | Esta documentación |

### Modificados

| Archivo | Cambio |
|---|---|
| `backend/controllers/reservasController.js` | Reescrito |
| `backend/routes/reservasRoutes.js` | Nuevas rutas `/configuracion`, `/disponibilidad`, `PATCH /:id/estado` |
| `backend/config/database.js` | Variables de entorno con los valores anteriores como respaldo, `dateStrings`, modo estricto |
| `backend/app.js` | `PORT` desde el entorno, manejador de errores JSON, exporta `app` para las pruebas |
| `backend/controllers/mesasController.js` | 409 al eliminar una mesa con reservas; validación del estado físico |
| `backend/package.json` | Scripts `start`, `test`, `test:unit`, `test:preparar`, `test:e2e`. **Sin dependencias nuevas.** |
| `frontend/reservas.html` | Filtros, detalle, notas, errores por campo, avisos |
| `frontend/js/app.js` | Se quitó la parte de reservas; la parte de Mesas no cambió (verificado línea por línea) |
| `frontend/css/styles.css` | Solo se **añadieron** reglas al final |
| `frontend/mesas.html` | Se quitó la opción "Reservada" |
| `frontend/*.html` (3 páginas) | El enlace "Cerrar sesión" recibe la clase `.logout` (ya existía en el CSS pero no se usaba) |
| `database/restora.sql` | Antes vacío; ahora contiene el esquema completo |
| `.gitignore` | Ignora `database/backups/` |

## 6. Problemas encontrados y soluciones

| # | Problema | Solución |
|---|---|---|
| 1 | El estado de la mesa era global: una reserva para la próxima semana la marcaba "Reservada" desde hoy | La disponibilidad se calcula por fecha y hora; las reservas ya no escriben en `mesas` |
| 2 | Cambiar el estado, cambiar de mesa o eliminar liberaba mesas indebidamente | Consecuencia de 1: ya no se toca `mesas.estado` |
| 3 | Sin transacciones: dos peticiones simultáneas podían reservar la misma mesa | Transacción + `FOR UPDATE` sobre la mesa (demostrado con pruebas de concurrencia) |
| 4 | **La FK tenía `ON DELETE CASCADE`**: borrar una mesa borraba sus reservas | `ON DELETE RESTRICT` + 409 con mensaje claro |
| 5 | MariaDB de XAMPP sin modo estricto: recortaba textos en silencio | `sql_mode` estricto en cada conexión |
| 6 | `estado` sin restricción en la base | CHECK en la base + validación en el backend |
| 7 | XSS: el nombre del cliente se insertaba con `innerHTML` | `textContent` en todo el frontend (comprobado en la prueba E2E) |
| 8 | Las fechas llegaban como `2026-11-20T04:00:00.000Z` (zona horaria) | `dateStrings: ['DATE']` |
| 9 | `database/restora.sql` vacío: la base no se podía reproducir | Esquema completo + migración |
| 10 | Endpoints de reservas dentro del mismo `app.js` que Mesas | Archivo propio `reservas.js` |

## 7. Pruebas

Todas se ejecutan sobre la base `restora_test`; nunca sobre `restora`.

| Tipo | Archivo | Cantidad | Resultado (07/12/2026) |
|---|---|---|---|
| Unitarias | `tests/unit/tiempo.test.js`, `tests/unit/reservasValidator.test.js` | 44 | ✅ 44/44 |
| Integración API + BD | `tests/integracion/reservas.api.test.js` | 56 | ✅ 56/56 |
| Regresión Mesas y Auth | `tests/integracion/regresion.mesas.auth.test.js` | 7 | ✅ 7/7 |
| E2E en navegador | `tests/e2e/reservas.e2e.js` | 14 pasos | ✅ 14/14 |

**Qué cubren:**

- **Crear:** datos válidos, persistencia en la base, cada validación (personas, fechas pasadas, inexistentes o a más de 90 días, horario, capacidad, mesa inexistente, estado inicial, teléfono, notas), JSON mal formado.
- **Solapamientos:** misma hora, cruces parciales, horarios contiguos permitidos, otra mesa u otra fecha permitidas, cancelada libera el horario, Completada y No asistió no bloquean, teléfono duplicado escrito con otro formato.
- **Concurrencia:**
  - 2 POST idénticos al mismo tiempo → un 201 y un 409.
  - 10 clientes compiten por la misma mesa → 1 gana y 9 reciben 409.
  - 4 ediciones simultáneas hacia la misma mesa → 1 gana.
- **Disponibilidad:** motivo del conflicto, capacidad insuficiente, `excluir`, validación de parámetros.
- **Listar y detalle:** filtros, búsqueda literal de `%`, 404 y 400, persistencia comprobada con una conexión nueva.
- **Editar:** cambio de mesa, conflicto sin cambios a medias (rollback), no choca consigo misma, reservas canceladas, hora ya pasada.
- **Estados:** todas las transiciones permitidas y prohibidas, la regla de "ya llegó la hora", el estado físico de la mesa sin cambios.
- **Eliminar:** Pendiente, Confirmada (409), Cancelada, 404.
- **Integridad:** CHECK, modo estricto (`ER_DATA_TOO_LONG`), FK RESTRICT, rollback de transacción.
- **E2E:** login real; validación en el navegador; selector de mesas; creación con un nombre `<img onerror>` que se muestra como texto sin ejecutarse; conflicto 409 en el último momento; detalle; confirmar; editar; cancelar; eliminar; filtros; persistencia tras recargar; regresión de Mesas; sin errores de JavaScript.

**Prueba de mutación (para comprobar que las pruebas de concurrencia sirven):**
- Al quitar `FOR UPDATE`, las 3 pruebas de concurrencia **fallan**.
- Al quitar solo `READ COMMITTED`, siguen pasando: hoy es una protección adicional, documentada en `transaccion.js`.

## 8. Cómo ejecutar y probar

Requisitos: Node.js 22 o superior, MariaDB/MySQL en marcha (en XAMPP: *Start* en MySQL) y `backend/.env` creado a partir de `.env.example`.

```bash
cd backend
npm install

# Pruebas (no tocan la base restora)
npm run test:preparar   # crea restora_test desde database/restora.sql
npm test                # unitarias + integración (107)
npm run test:e2e        # navegador; requiere Chrome o Edge y el puerto 3000 libre

# Aplicación
npm start               # http://localhost:3000
```

El frontend se abre con Live Server desde `frontend/login.html`.

Para probar la aplicación con la base de pruebas mientras `restora` no está migrada:

```bash
DB_NAME=restora_test npm start            # bash
$env:DB_NAME="restora_test"; npm start    # PowerShell
```

En una base nueva se crea un usuario con `node scripts/crearUsuario.js "Nombre" correo@ejemplo.com clave`.

### Prueba manual sugerida

1. Crear una reserva para mañana a las 19:00 en la Mesa 2.
2. Abrir otra reserva nueva para la misma fecha a las 20:00: la Mesa 2 aparece deshabilitada con el texto "Reservada de 19:00 a 21:00".
3. Elegir las 21:00: la Mesa 2 vuelve a estar disponible.
4. Confirmar la primera reserva: el botón "Eliminar" desaparece. Cancelarla: el horario queda libre y "Eliminar" vuelve a aparecer.
5. Recargar la página (F5): todo sigue igual.

## 9. Pendiente y limitaciones conocidas

- **La API no requiere autenticación** (igual que Mesas). Se resolverá en la fase de seguridad con JWT y roles, añadiendo un middleware a las rutas sin cambiar los controladores.
- Las URL de la API (`http://localhost:3000`) siguen escritas en el frontend, como en el resto de módulos.
- "Ahora" es la hora local del servidor. El servidor debe estar en la zona horaria del restaurante (en esta máquina, UTC-4).
- La duración es igual para todas las reservas; no se puede elegir por reserva.

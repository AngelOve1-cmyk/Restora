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

**Misma mesa:** nunca puede haber dos reservas activas que se solapen → **409** con `codigo: "mesa_ocupada"`. Esta regla no es configurable.

**Mismo teléfono en otra mesa:** se controla con `RESERVA_DUPLICADOS_TELEFONO`, que admite tres modos.

| Modo | Comportamiento |
|---|---|
| `advertir` *(predeterminado)* | **409** con `codigo: "posible_duplicado"`, `requiere_confirmacion: true` y la lista `duplicados` (cliente, teléfono, fecha, horario, mesa, personas, estado). El empleado puede registrar la reserva de todos modos reenviándola con `confirmar_duplicados: [ids]`. |
| `bloquear` | **409** con `codigo: "telefono_duplicado"`. No se acepta confirmación. |
| `desactivar` | No se comprueba. |

**Por qué "advertir" por defecto:** un grupo más grande que la mesa más grande (8 plazas) necesita varias mesas con el mismo teléfono. Lo mismo ocurre con teléfonos compartidos: empresas, hoteles, familias. Bloquear impediría esos casos legítimos.

**Cómo se comparan los teléfonos:** solo los dígitos y, si hay más de 10, los 10 últimos. Así, `+1 (809) 555-1234`, `1-809-555-1234` y `809.555.1234` cuentan como el mismo número.

**La confirmación solo cubre las reservas que el empleado vio.** Si al reenviar aparece otra reserva del mismo teléfono que no estaba en `confirmar_duplicados` (por ejemplo, la creada por un doble clic), el servidor vuelve a advertir en lugar de registrar otra más.

**En la interfaz:**
- Los botones "Registrar de todos modos" y "No registrar" se desactivan al primer clic.
- Cualquier cambio en el formulario anula la confirmación pendiente.

### Reservas por cerrar

- Una reserva está **por cerrar** cuando sigue `Pendiente` o `Confirmada` y su horario ya terminó (`hora + duración ≤ ahora`).
- **Nada se cierra automáticamente.** La página de Reservas muestra un aviso con el número de reservas por cerrar y un botón "Revisar". Cada una ofrece solo las transiciones permitidas:
  - **Confirmada:** Completada, No asistió, Cancelar.
  - **Pendiente:** Confirmar o Cancelar. Para marcarla como Completada hay que confirmarla primero; las reglas de transición no cambian.
- Cada reserva incluye el campo `por_cerrar`, y su tarjeta muestra la etiqueta "Por cerrar".

### Mesas: estado físico y reservas del día

La página de Mesas muestra dos datos separados en cada tarjeta:

- **Ahora:** el estado físico de la mesa (`Disponible` / `Ocupada`). Solo lo cambia el personal.
- **Reservas de hoy:** reservas activas de hoy que aún no terminaron, con horario, cliente, personas y estado. Cada una se marca como *en curso* o *próxima*.

**Avisos:**

| Situación | Aviso |
|---|---|
| Reserva en curso, mesa Disponible | Ámbar: "Reserva en curso de … Guarde la mesa." |
| Reserva en los próximos 30 minutos (`RESERVA_AVISO_MIN`) | Ámbar: "Reserva en N min … No asignar a clientes sin reserva." |
| Reserva en curso o próxima con la mesa **Ocupada** | Rojo: posible conflicto. |

La página se actualiza cada minuto.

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
| GET | `/configuracion` | Reglas, horario, estados, transiciones, modo de duplicados, minutos de aviso y fecha y hora del servidor | 200 |
| GET | `/por-cerrar` | Reservas activas cuyo horario ya terminó, de la más antigua a la más reciente | 200 |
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
  "notas": "Cumpleaños",
  "confirmar_duplicados": [12]
}
```

`confirmar_duplicados` es opcional: solo se envía después de una advertencia `posible_duplicado`.

**Cada reserva devuelta incluye**, además de sus columnas: `hora_fin`, `mesa_numero`, `mesa_capacidad`, `duracion_minutos`, `activa`, `editable`, `eliminable`, `por_cerrar` y `transiciones_permitidas`. La interfaz usa estos campos para decidir qué botones mostrar.

**Formato de los errores:**

```json
// 400 - datos inválidos
{ "mensaje": "Hay datos inválidos en la reserva",
  "errores": { "personas": "La Mesa 1 tiene capacidad para 2 personas" } }

// 409 - mesa ocupada en ese horario
{ "mensaje": "La Mesa 2 ya tiene una reserva de 19:00 a 21:00 ese día",
  "codigo": "mesa_ocupada",
  "conflicto": { "reserva_id": 7, "hora": "19:00", "hora_fin": "21:00", "estado": "Confirmada" } }

// 409 - posible duplicado por teléfono (modo advertir)
{ "mensaje": "Este teléfono ya tiene una reserva que se solapa ese día: ...",
  "codigo": "posible_duplicado",
  "requiere_confirmacion": true,
  "duplicados": [ { "id": 12, "cliente": "Grupo Martínez", "telefono": "809-555-7777",
                    "fecha": "2026-12-20", "hora": "19:00", "hora_fin": "21:00",
                    "personas": 6, "estado": "Pendiente", "mesa_numero": 4 } ] }

// 503 - otra operación del mismo teléfono tardó más de 10 s (excepcional)
```

**Cambios en Mesas:**
- `DELETE /api/mesas/:id` responde **409** si la mesa tiene reservas. Antes respondía 500, o borraba las reservas.
- `POST` y `PUT /api/mesas` solo aceptan los estados `Disponible` y `Ocupada`.
- `GET /api/mesas` añade dos campos calculados a cada mesa. **Los campos originales no cambian**, y `GET /api/mesas/:id` tampoco.
  - `reservas_hoy`: lista de `{ id, cliente, personas, estado, hora, hora_fin, situacion, minutos_para_inicio }`. `situacion` vale `en_curso`, `proxima` o `mas_tarde`.
  - `alerta`: `null` o `{ tipo: "en_curso" | "proxima", conflicto, minutos_para_inicio, reserva_id, hora, hora_fin, cliente, estado }`. `conflicto` es `true` si la mesa está físicamente Ocupada.

## 4. Cómo se evitan los conflictos (transacciones)

`backend/utils/transaccion.js` ejecuta cada operación dentro de una transacción (nivel `READ COMMITTED`): `COMMIT` si todo va bien, `ROLLBACK` ante cualquier error, y la conexión se libera siempre.

| Operación | Pasos dentro de la transacción |
|---|---|
| Crear | `GET_LOCK` del teléfono → `SELECT … FROM mesas … FOR UPDATE` → capacidad → solapamientos → duplicados por teléfono → `INSERT` |
| Editar | Bloquear la reserva → validar → `GET_LOCK` del teléfono → bloquear la mesa de destino → reglas (excluyéndose a sí misma) → `UPDATE` |
| Cambiar estado | Bloquear la reserva → validar la transición → `UPDATE` |
| Eliminar | Bloquear la reserva → comprobar que se puede eliminar → `DELETE` |

**Por qué funciona:** el `FOR UPDATE` sobre la fila de la mesa pone en fila todas las operaciones que intentan reservar esa mesa. La segunda espera a que la primera confirme y, cuando busca solapamientos, ya ve la reserva recién creada.

**Bloqueo por teléfono (`GET_LOCK`):**
- **El problema:** dos reservas del mismo teléfono en mesas *distintas* no comparten ninguna fila que se pueda bloquear con `FOR UPDATE`. Si llegaran a la vez, ninguna vería a la otra y ninguna recibiría la advertencia.
- **La solución:** antes de bloquear la mesa se toma un *bloqueo con nombre* de MariaDB (`GET_LOCK('<base>:tel:<10 dígitos>', 10)`). Funciona a nivel de servidor y no necesita tablas ni columnas nuevas.
- **Liberación:** `conTransaccion` lo libera con `RELEASE_LOCK` **después del COMMIT**, así quien espera ve la reserva ya confirmada. MariaDB 10.4 no tiene `RELEASE_ALL_LOCKS()`, así que los bloqueos se registran y se liberan uno a uno. Si alguno no se puede liberar, la conexión se descarta en lugar de volver al pool.
- **Si se desactiva:** con `RESERVA_DUPLICADOS_TELEFONO=desactivar` no se toma este bloqueo.

**Por qué no hay interbloqueos:** el orden de los bloqueos siempre es reserva → teléfono → mesa. Ninguna operación pide un bloqueo "anterior" en esa cadena mientras tiene uno "posterior". La mesa de origen no se bloquea, porque salir de una mesa no puede crear un conflicto en ella.

**Por qué no se usa un índice UNIQUE:** solo detectaría reservas a la misma hora exacta, no solapamientos, e impediría volver a reservar un horario después de cancelar la reserva anterior.

## 5. Archivos

### Nuevos

| Archivo | Contenido |
|---|---|
| `backend/config/reservas.js` | Reglas de negocio configurables |
| `backend/validators/reservasValidator.js` | Validaciones puras (sin base de datos) |
| `backend/utils/transaccion.js` | Helper `conTransaccion` |
| `backend/utils/tiempo.js` | Fechas, horas y cálculo de solapamiento |
| `backend/utils/ocupacion.js` | Reservas del día y alertas de cada mesa (funciones puras) |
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
| `backend/controllers/mesasController.js` | 409 al eliminar una mesa con reservas; validación del estado físico; `GET /api/mesas` añade `reservas_hoy` y `alerta` |
| `backend/utils/transaccion.js` | Además: `obtenerBloqueo()` (GET_LOCK) y liberación después del COMMIT |
| `frontend/js/app.js` (Mesas) | La tarjeta de mesa se construye con `textContent` y separa "Ahora" de "Reservas de hoy". La lógica del CRUD no cambió. Refresco cada minuto. |
| `frontend/mesas.html` | Leyenda que explica "Ahora" y "Reservas de hoy" |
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
| 11 | La regla del teléfono bloqueaba grupos grandes (varias mesas, mismo teléfono) | Se convirtió en advertencia configurable (`advertir` / `bloquear` / `desactivar`) |
| 12 | Reservas simultáneas del mismo teléfono en mesas distintas no se veían entre sí | Bloqueo con nombre `GET_LOCK` por teléfono (demostrado con una prueba de mutación) |
| 13 | `RELEASE_ALL_LOCKS()` no existe en MariaDB 10.4 | Registro y liberación individual de cada bloqueo; si falla, la conexión se descarta |
| 14 | Reservas pasadas que nadie cerraba se quedaban activas sin que se notara | Panel "por cerrar", sin cambios automáticos de estado |
| 15 | Una mesa con reserva próxima aparecía solo como "Disponible" | Mesas separa el estado físico de las reservas del día, con avisos |
| 16 | `+1 809…` y `809…` se trataban como teléfonos distintos | Comparación por los 10 últimos dígitos |

## 7. Pruebas

Todas se ejecutan sobre la base `restora_test`; nunca sobre `restora`.

| Tipo | Archivo | Cantidad | Resultado (07/12/2026) |
|---|---|---|---|
| Unitarias | `tests/unit/tiempo.test.js`, `tests/unit/reservasValidator.test.js` | 44 | ✅ 44/44 |
| Unitarias de los ajustes | `tests/unit/ajustes.test.js` | 13 | ✅ 13/13 |
| Integración API + BD | `tests/integracion/reservas.api.test.js` | 56 | ✅ 56/56 |
| Integración de los ajustes | `tests/integracion/ajustes.api.test.js` | 26 | ✅ 26/26 |
| Regresión Mesas y Auth | `tests/integracion/regresion.mesas.auth.test.js` | 8 | ✅ 8/8 |
| **Total `npm test`** | | **147** | ✅ **147/147** |
| E2E en navegador | `tests/e2e/reservas.e2e.js` | 17 pasos | ✅ 17/17 |

**Pruebas de los ajustes:**

- **Duplicados por teléfono:**
  - Modo por defecto; datos de la reserva existente en la advertencia; nada se guarda hasta confirmar.
  - Formatos distintos del mismo número, incluido `+1`.
  - Confirmar registra la reserva; una reserva cancelada o sin solapamiento no provoca advertencia.
  - **Doble clic al confirmar → solo una reserva.**
  - **La confirmación solo cubre las reservas vistas.**
  - **4 peticiones simultáneas del mismo teléfono en 4 mesas → 1 registrada y 3 advertidas.**
  - Edición hacia un duplicado; una reserva no se considera duplicado de sí misma.
  - Formato inválido de `confirmar_duplicados`; prioridad del choque de mesa.
  - Modos `bloquear` y `desactivar`; el teléfono no queda bloqueado después de un error.
  - Un valor inválido en la variable de entorno detiene el arranque.
- **Por cerrar:**
  - Solo aparecen las Pendientes/Confirmadas terminadas, en orden.
  - Las transiciones ofrecidas respetan las reglas (Pendiente no pasa directo a Completada).
  - Consultar la lista no cambia ningún estado; una vez cerrada, la reserva desaparece de ella.
  - El campo `por_cerrar` aparece en el listado; la ruta no se confunde con `/:id`.
- **Mesas:**
  - Los campos originales se conservan; `GET /api/mesas/:id` no cambia.
  - Solo aparecen reservas de hoy, activas y no terminadas.
  - Se distingue en curso, próxima (con minutos) y más tarde; conflicto si la mesa está Ocupada.
  - El estado físico guardado no cambia.
  - Clasificación pura probada con hora fija, incluidos los casos límite.
- **E2E (pasos 13 a 16):**
  - Advertencia con los datos de la reserva existente.
  - "No registrar" no guarda nada; doble clic en "Registrar de todos modos" crea una sola reserva.
  - Panel por cerrar: Completada en una Confirmada y Cancelar en una Pendiente.
  - Tarjetas de Mesas con aviso ámbar (próxima) y rojo (ocupada con reserva en curso).
  - Edición de una mesa desde la interfaz (regresión del CRUD).

**Segunda prueba de mutación:** al anular `bloquearTelefono`, la prueba de 4 peticiones simultáneas falló en **3 de 3 ejecuciones**. Con el bloqueo, pasa siempre.

**Pruebas que dependen de la hora real:** las de reservas del día en Mesas (integración y E2E) usan la hora actual. Fuera de la franja 02:30–22:29 se omiten y se indica en el resultado. Las reglas de clasificación están cubiertas siempre por las unitarias con hora fija.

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

La aplicación (página y API) se abre en `http://localhost:3000`; ya no se usa Live Server (ver [seguridad.md](seguridad.md)).

Para probar la aplicación con la base de pruebas:

```bash
DB_NAME=restora_test npm start            # bash
$env:DB_NAME="restora_test"; npm start    # PowerShell
```

En una base nueva se crea el primer administrador con `node scripts/crearUsuario.js "Nombre" correo@ejemplo.com "Clave-segura-1" Administrador`. Eliminar reservas es solo para el rol Administrador.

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

**Duplicados por teléfono:**
- El bloqueo con nombre funciona por **servidor de MariaDB**. Si algún día hubiera varias réplicas de la base de datos, no se compartiría entre ellas (hoy hay una sola instancia).
- Si una operación del mismo teléfono tarda más de 10 segundos, la siguiente recibe **503** y debe reintentar. No ocurrió en las pruebas; requeriría una base de datos saturada.
- La comparación por los 10 últimos dígitos supone números de 10 dígitos (plan de numeración de República Dominicana y EE. UU.). Un número local de 7 dígitos (`555-1234`) no se reconoce como igual a su versión completa (`809-555-1234`).
- Solo se detectan duplicados **solapados en horario**. El mismo teléfono con reservas a distintas horas del día se considera normal.
- Reservas grandes repartidas en varias mesas: hoy se registran como reservas separadas, confirmando la advertencia. Agruparlas en una sola reserva (combinar mesas) queda para una versión futura.

**Reservas por cerrar y Mesas:**
- El panel "por cerrar" se actualiza al cargar la página, tras cada acción y cada minuto. La página de Mesas se actualiza cada minuto. Entre actualizaciones pueden quedar desfasadas hasta un minuto.
- Las alertas de Mesas solo consideran las reservas de **hoy**. Una reserva que empieza poco después de medianoche no se avisa hasta ese día (el horario de servicio no permite reservas después de las 21:00).

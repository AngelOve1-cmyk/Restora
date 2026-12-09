# Seguridad: autenticación, sesiones, roles y usuarios

## Resumen

| Aspecto | Antes | Ahora |
|---|---|---|
| Inicio de sesión | El servidor verificaba la contraseña, pero la "sesión" era un objeto en `localStorage` que el navegador comprobaba por su cuenta | Sesión en el **servidor** (tabla `sesiones`) con un token aleatorio en una cookie **HttpOnly** |
| API | Abierta: cualquiera podía leer o modificar datos llamándola directamente | Toda la API exige sesión (401) y las operaciones administrativas exigen el rol Administrador (403) |
| Cierre de sesión | Solo borraba `localStorage` | Borra la sesión en el servidor: el token deja de servir aunque alguien lo hubiera copiado |
| Roles | Campo de texto libre, solo "Administrador" | `Administrador` y `Empleado` (CHECK en la base), con permisos en cada ruta |
| Usuarios | Solo por línea de comandos | Página **Usuarios** (solo administrador) y **Mi cuenta** (cambio de la propia contraseña) |

## Arquitectura

```
Navegador (misma origen: http://localhost:3000)
  │  cookie restora_sesion (HttpOnly, SameSite=Strict)
  ▼
Express
  ├─ cabecerasSeguridad      CSP, X-Frame-Options, nosniff, no-store en /api
  ├─ mismoOrigen (/api)      rechaza POST/PUT/PATCH/DELETE desde otro origen
  ├─ /api/auth               login y logout públicos; sesion y password con sesión
  ├─ requiereSesion (/api)   valida la cookie contra la tabla sesiones → req.usuario
  ├─ soloAdministrador       en las rutas administrativas (403)
  └─ rutas de los módulos
```

- La página web la sirve el mismo backend. **No se habilita CORS**, así que ningún otro sitio puede usar la API con la sesión del usuario. Ya no se usa Live Server: la aplicación se abre en `http://localhost:3000`.
- El frontend llama a la API con rutas relativas (`/api/...`). El navegador envía la cookie automáticamente.
- Ocultar botones en la interfaz es solo comodidad. **La protección real está en el servidor**, que comprueba la sesión y el rol en cada petición.

### Archivos

| Archivo | Rol |
|---|---|
| `backend/config/seguridad.js` | Roles y parámetros (caducidad, coste de bcrypt, intentos) |
| `backend/utils/sesiones.js` | Crear, validar y cerrar sesiones; cookie |
| `backend/utils/limitadorLogin.js` | Límite de intentos fallidos de login |
| `backend/middleware/autenticacion.js` | `requiereSesion`, `soloRoles`, `soloAdministrador` |
| `backend/middleware/seguridad.js` | Cabeceras de seguridad y comprobación de origen |
| `backend/controllers/authController.js` | Login, logout, sesión actual, cambio de la propia contraseña |
| `backend/controllers/usuariosController.js` | Administración de usuarios |
| `backend/validators/usuariosValidator.js` | Validación de usuarios y política de contraseñas |
| `frontend/js/auth.js` | Login, comprobación de sesión en cada página, 401 → login, logout |
| `frontend/usuarios.html`, `js/usuarios.js` | Página Usuarios |
| `frontend/cuenta.html`, `js/cuenta.js` | Página Mi cuenta |

## Sesiones

1. **Login** (`POST /api/auth/login`): el servidor busca el correo y compara la contraseña con `bcrypt.compare`. Si es correcta y la cuenta está activa:
   - genera un token aleatorio de 256 bits (`crypto.randomBytes(32)`);
   - guarda en `sesiones` **solo su hash SHA-256**, junto con el usuario, la IP y el navegador;
   - envía el token en la cookie `restora_sesion` con `HttpOnly; SameSite=Strict; Path=/; Max-Age=...` (y `Secure` si `COOKIE_SECURE=true`);
   - registra `usuarios.ultimo_acceso`.
2. **Cada petición a la API**: `requiereSesion` calcula el hash del token de la cookie y busca una sesión válida. Lo es si la cuenta está activa y no se superó ninguno de los dos plazos:
   - **inactividad**: `SESION_INACTIVIDAD_MIN`, 120 minutos por defecto (`ultimo_uso` se actualiza como mucho una vez por minuto);
   - **duración máxima**: `SESION_MAX_HORAS`, 12 horas por defecto, desde el login.

   El usuario (id, nombre, correo, rol) se lee de la base en cada petición, así que un cambio de rol o una desactivación se aplican de inmediato.
3. **Logout** (`POST /api/auth/logout`): borra la fila de la sesión y la cookie.
4. **Respuestas 401**:
   - `codigo: 'sesion_requerida'`: no había cookie;
   - `codigo: 'sesion_expirada'`: la cookie ya no es válida porque caducó, se cerró, se cambió la contraseña o se desactivó la cuenta. El navegador vuelve al login con el aviso "Su sesión ha caducado".
5. **Sesiones que se cierran automáticamente**:
   - las de una cuenta desactivada;
   - las de una cuenta a la que el administrador le restablece la contraseña;
   - las **demás** sesiones de un usuario que cambia su propia contraseña (la actual sigue abierta).

   Las sesiones caducadas se borran de la tabla en cada nuevo login.

### Protecciones del login

- **Mensaje genérico**: "Correo o contraseña incorrectos" en ambos casos. Si el correo no existe se compara igualmente contra un hash ficticio, para que el tiempo de respuesta no revele qué correos están registrados.
- **Cuenta desactivada**: solo se informa de ello si la contraseña es correcta (403 `cuenta_inactiva`).
- **Límite de intentos**: tras `LOGIN_MAX_INTENTOS` (5) fallos con la misma IP y el mismo correo, se responde 429 durante `LOGIN_BLOQUEO_MIN` (15) minutos. El límite se guarda en memoria y se reinicia al reiniciar el servidor.

### Contraseñas

- Se guardan con **bcrypt**. Las nuevas usan coste 12 (`BCRYPT_COSTE`); las existentes (coste 10) siguen funcionando.
- Política: de 8 a 72 caracteres (bcrypt solo usa 72 bytes), con al menos una letra y un número.
- Nunca se devuelven en ninguna respuesta de la API.

## Roles y permisos

| Módulo | Empleado | Administrador |
|---|---|---|
| Dashboard | Ver | Ver |
| Mesas | Ver y cambiar el estado físico (Disponible / Ocupada) | Además, crear, editar número y capacidad, y eliminar |
| Reservas | Ver, crear, editar, cambiar estado (confirmar, cancelar, cerrar) | Además, eliminar reservas |
| Pedidos | Todo: crear, editar, cambiar estado | Todo |
| Inventario | Consultar productos, categorías, historial y alertas | Además, gestionar productos y categorías y registrar entradas y salidas |
| Reportes | Sin acceso (ni la página ni `/api/reportes`) | Ventas, productos más vendidos y pedidos por estado |
| Usuarios | Sin acceso | Consultar, crear, editar, asignar rol, activar o desactivar, restablecer contraseñas |
| Configuración del restaurante | Consultar por la API (`GET /api/configuracion`); sin acceso a la página | Consultar y modificar (página Configuración) |
| Mi cuenta | Ver sus datos y cambiar su contraseña | Igual |

Reglas de la administración de usuarios:
- No hay registro público ni borrado de cuentas: las cuentas se **desactivan**.
- Un administrador no puede cambiar su propio rol ni desactivar su propia cuenta.
- Siempre debe quedar al menos un administrador activo; se comprueba con bloqueo de filas.
- El correo es único y se guarda en minúsculas.

## Otras protecciones

| Riesgo | Medida |
|---|---|
| Robo de la sesión por XSS | Cookie `HttpOnly`. El contenido de usuarios se inserta con `textContent`. CSP `script-src 'self'` impide ejecutar scripts en línea o de otros dominios |
| CSRF | Cookie `SameSite=Strict`. Las peticiones que modifican datos se rechazan (403) si `Origin` o `Sec-Fetch-Site` indican otro origen. No hay CORS |
| SQL Injection | Todas las consultas usan parámetros (`?`) de `mysql2` |
| Clickjacking | `X-Frame-Options: DENY` y `frame-ancestors 'none'` |
| Datos en caché | `Cache-Control: no-store` en `/api` |
| Información interna | Errores genéricos en JSON (sin trazas), sin cabecera `X-Powered-By`, 404 en JSON para rutas de la API inexistentes, 413 si el cuerpo supera 100 KB |
| Validación | El servidor valida todos los datos. En esta etapa se añadió la validación de número y capacidad de mesa, de usuarios y de contraseñas |

## Endpoints nuevos o modificados

| Método y ruta | Acceso | Descripción |
|---|---|---|
| `POST /api/auth/login` | Público | `{ email, password }` → cookie y `{ usuario, sesion }`. 400, 401, 403 `cuenta_inactiva`, 429 `demasiados_intentos` |
| `POST /api/auth/logout` | Público | Cierra la sesión de la cookie (si existe) |
| `GET /api/auth/sesion` | Con sesión | `{ usuario: { id, nombre, email, rol }, sesion: { inactividad_minutos, duracion_maxima_horas } }` |
| `PATCH /api/auth/password` | Con sesión | `{ actual, nueva }`: cambio de la propia contraseña |
| `GET /api/usuarios` | Administrador | Lista, sin contraseñas. Incluye `activo`, `ultimo_acceso` y `sesiones_activas` |
| `GET /api/usuarios/:id` | Administrador | Detalle |
| `POST /api/usuarios` | Administrador | `{ nombre, email, rol, password, activo? }` (409 si el correo existe) |
| `PUT /api/usuarios/:id` | Administrador | `{ nombre, email, rol, activo? }` (409 `propia_cuenta` o `ultimo_administrador`) |
| `PATCH /api/usuarios/:id/password` | Administrador | `{ password }`: restablece la contraseña de **otra** cuenta y cierra sus sesiones |
| `PATCH /api/mesas/:id/estado` | Con sesión | `{ estado: 'Disponible' \| 'Ocupada' }` |
| `POST/PUT/DELETE /api/mesas` | Administrador | Antes abiertos |
| `DELETE /api/reservas/:id` | Administrador | Antes abierto |
| `POST/PUT/DELETE /api/inventario/...` y `POST .../movimientos` | Administrador | Antes abiertos |
| Resto de `/api/*` | Con sesión | Antes abiertos |
| `GET /api/configuracion` | Con sesión | Configuración del restaurante (segunda etapa, Fase 0) |
| `PUT /api/configuracion` | Administrador | Modifica la configuración; guarda quién la cambió |
| `GET /api/facturas`, `GET /api/facturas/:id`, `GET /api/facturas/facturables`, `POST /api/facturas/vista-previa`, `POST /api/facturas` | Con sesión | Facturación interna: consultar, calcular y emitir (segunda etapa, Fase 3) |
| `POST /api/facturas/:id/anular` | Administrador | Anula una factura con motivo; no borra nada |
| `GET /api/pedidos/cocina` | Con sesión | Pedidos en curso para la pantalla de cocina (segunda etapa, Fase 1); sin datos económicos |

## Estructura de usuarios

Tabla `usuarios` (migración 003): `id`, `nombre`, `email` (único), `password` (hash bcrypt), `rol` (`Administrador` o `Empleado`, con CHECK), `activo`, `ultimo_acceso`, `creado_en`, `actualizado_en`.

Tabla `sesiones`: `id`, `usuario_id` (FK, CASCADE), `token_hash` (único, SHA-256), `creado_en`, `ultimo_uso`, `ip`, `agente`.

Detalle en [base-de-datos.md](base-de-datos.md).

## Uso

1. Iniciar MariaDB y, en `backend/`, ejecutar `npm start`.
2. Abrir `http://localhost:3000` e iniciar sesión.
3. **Administrador**: en **Usuarios**, "+ Nuevo usuario" (nombre, correo, rol y contraseña inicial). Desde la tabla se puede editar, restablecer la contraseña o desactivar.
4. **Cualquier usuario**: en **Mi cuenta** se cambia la propia contraseña indicando la actual.
5. **Primer administrador de una base nueva** (no hay registro público):
   ```bash
   node scripts/crearUsuario.js "Nombre" correo@ejemplo.com "Clave-segura-1" Administrador
   ```

### Configuración (`backend/.env`, opcional)

| Variable | Por defecto | Uso |
|---|---|---|
| `SESION_INACTIVIDAD_MIN` | 120 | Minutos sin actividad antes de cerrar la sesión |
| `SESION_MAX_HORAS` | 12 | Duración máxima de una sesión |
| `COOKIE_SECURE` | false | `true` solo si se sirve por HTTPS |
| `BCRYPT_COSTE` | 12 | Coste de bcrypt para contraseñas nuevas |
| `LOGIN_MAX_INTENTOS` | 5 | Fallos antes del bloqueo temporal |
| `LOGIN_BLOQUEO_MIN` | 15 | Minutos de bloqueo |

## Pruebas

- `tests/integracion/seguridad.test.js`, con 19 pruebas:
  - login correcto, incorrecto, con cuenta desactivada y con bloqueo por intentos;
  - 401 en todos los módulos sin sesión;
  - token guardado solo como hash, logout, caducidad por inactividad y por duración máxima;
  - permisos de Empleado;
  - creación y edición de usuarios, restablecimiento y cambio de contraseña;
  - CSRF, cabeceras de seguridad y validación de mesas.
- `tests/helpers.js`: `api()` inicia sesión automáticamente como Administrador (o como Empleado con `{ como: 'empleado' }`, o sin sesión con `{ como: null }`). Así, el resto de pruebas sigue verificando cada módulo con la API protegida.
- La E2E de reservas inicia sesión por la interfaz y usa la página servida por el backend.

## Limitaciones

- La aplicación funciona por **HTTP** en local. En un despliegue real debe servirse por HTTPS con `COOKIE_SECURE=true`.
- El límite de intentos de login está en memoria: se reinicia con el servidor y no se comparte entre varias instancias.
- No hay recuperación de contraseña por correo: la restablece un administrador.
- Desde la migración 004 se registra quién creó cada pedido, quién hizo cada cambio de estado, quién hizo cada movimiento de inventario y quién modificó la configuración. No hay todavía un registro de auditoría general del resto de operaciones (mesas, reservas, usuarios).

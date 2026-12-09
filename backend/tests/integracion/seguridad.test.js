/*
  Seguridad: autenticación en el servidor, sesiones, roles,
  administración de usuarios y protecciones básicas (restora_test).
*/
const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const {
  pool, iniciarServidor, detenerServidor, api, iniciarSesion, urlServidor,
  limpiarBase, crearMesas, reservaBase, CLAVE_PRUEBAS, USUARIOS_PRUEBA
} = require('../helpers');
const cfg = require('../../config/seguridad');

before(iniciarServidor);
after(detenerServidor);

beforeEach(async () => {
  await limpiarBase();
  await crearMesas();
});

async function crearCuenta({ email = 'cuenta@restora.test', password = 'Clave-segura-1', rol = 'Empleado', activo = 1 } = {}) {
  const [r] = await pool.query(
    'INSERT INTO usuarios (nombre, email, password, rol, activo) VALUES (?, ?, ?, ?, ?)',
    ['Cuenta', email, await bcrypt.hash(password, 4), rol, activo]
  );
  return r.insertId;
}

const conCookie = (cookie) => ({ cookie });

describe('Inicio de sesión', () => {
  it('credenciales correctas: cookie HttpOnly + SameSite=Strict, sin devolver el hash', async () => {
    await crearCuenta();
    const r = await iniciarSesion('Cuenta@Restora.test', 'Clave-segura-1');
    assert.equal(r.status, 200);
    assert.equal(r.body.usuario.email, 'cuenta@restora.test');
    assert.equal(r.body.usuario.password, undefined);
    const cookie = r.headers.get('set-cookie');
    assert.match(cookie, /^restora_sesion=[A-Za-z0-9_-]{40,};/);
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Strict/);
    assert.match(cookie, new RegExp(`Max-Age=${cfg.SESION_MAX_HORAS * 3600}`));

    const [[u]] = await pool.query("SELECT ultimo_acceso FROM usuarios WHERE email = 'cuenta@restora.test'");
    assert.ok(u.ultimo_acceso);
  });

  it('credenciales incorrectas, correo inexistente, campos vacíos o de tipo no válido', async () => {
    await crearCuenta();
    assert.equal((await iniciarSesion('cuenta@restora.test', 'mala')).status, 401);
    const inexistente = await iniciarSesion('nadie@restora.test', 'Clave-segura-1');
    assert.equal(inexistente.status, 401);
    assert.equal(inexistente.headers.get('set-cookie'), null);
    assert.equal((await api('POST', '/api/auth/login', {}, { como: null })).status, 400);
    assert.equal((await api('POST', '/api/auth/login', { email: ['x'], password: { a: 1 } }, { como: null })).status, 400);
    assert.equal((await iniciarSesion("' OR '1'='1' -- ", "' OR '1'='1")).status, 401);
  });

  it('una cuenta desactivada no puede iniciar sesión', async () => {
    await crearCuenta({ activo: 0 });
    assert.equal((await iniciarSesion('cuenta@restora.test', 'Clave-segura-1')).status, 403);
    assert.equal((await iniciarSesion('cuenta@restora.test', 'mala')).status, 401);
  });

  it('bloquea temporalmente tras varios intentos fallidos', async () => {
    await crearCuenta();
    for (let i = 0; i < cfg.LOGIN_MAX_INTENTOS; i++) {
      assert.equal((await iniciarSesion('cuenta@restora.test', 'mala')).status, 401);
    }
    const bloqueado = await iniciarSesion('cuenta@restora.test', 'Clave-segura-1');
    assert.equal(bloqueado.status, 429);
    assert.ok(Number(bloqueado.headers.get('retry-after')) > 0);
  });
});

describe('Sesiones', () => {
  it('la API privada exige sesión en todos los módulos', async () => {
    const rutas = [
      ['GET', '/api/mesas'], ['POST', '/api/mesas'], ['GET', '/api/reservas'], ['POST', '/api/reservas'],
      ['GET', '/api/inventario/productos'], ['POST', '/api/inventario/productos'], ['GET', '/api/pedidos'],
      ['POST', '/api/pedidos'], ['GET', '/api/dashboard/resumen'], ['GET', '/api/usuarios'],
      ['GET', '/api/auth/sesion'], ['PATCH', '/api/auth/password'], ['GET', '/api/no-existe']
    ];
    for (const [metodo, ruta] of rutas) {
      const r = await api(metodo, ruta, metodo === 'GET' ? undefined : {}, { como: null });
      assert.equal(r.status, 401, `${metodo} ${ruta}`);
    }
    // Las páginas (HTML) son públicas; los datos no
    const pagina = await fetch(`${urlServidor()}/login.html`);
    assert.equal(pagina.status, 200);
  });

  it('con sesión válida devuelve el usuario; una cookie alterada no sirve', async () => {
    const r = await api('GET', '/api/auth/sesion');
    assert.equal(r.status, 200);
    assert.equal(r.body.usuario.rol, 'Administrador');
    assert.equal((await api('GET', '/api/mesas', undefined, conCookie('restora_sesion=token-inventado-0123456789abcdef'))).status, 401);
  });

  it('el token no se guarda en la base de datos (solo su hash)', async () => {
    await crearCuenta();
    const { cookie } = await iniciarSesion('cuenta@restora.test', 'Clave-segura-1');
    const token = cookie.split('=')[1];
    const [filas] = await pool.query('SELECT token_hash FROM sesiones');
    assert.ok(filas.length >= 1);
    assert.ok(filas.every((f) => f.token_hash.length === 64 && f.token_hash !== token));
  });

  it('cerrar sesión invalida el token en el servidor', async () => {
    await crearCuenta();
    const { cookie } = await iniciarSesion('cuenta@restora.test', 'Clave-segura-1');
    assert.equal((await api('GET', '/api/mesas', undefined, conCookie(cookie))).status, 200);
    const salida = await api('POST', '/api/auth/logout', undefined, conCookie(cookie));
    assert.equal(salida.status, 200);
    assert.match(salida.headers.get('set-cookie'), /Max-Age=0/);
    // Aunque alguien conserve la cookie, ya no sirve
    const despues = await api('GET', '/api/mesas', undefined, conCookie(cookie));
    assert.equal(despues.status, 401);
    assert.equal(despues.body.codigo, 'sesion_expirada');
    assert.equal((await api('GET', '/api/mesas', undefined, { como: null })).body.codigo, 'sesion_requerida');
  });

  it('caduca por inactividad y por duración máxima', async () => {
    await crearCuenta();
    const a = (await iniciarSesion('cuenta@restora.test', 'Clave-segura-1')).cookie;
    await pool.query('UPDATE sesiones SET ultimo_uso = NOW() - INTERVAL ? MINUTE', [cfg.SESION_INACTIVIDAD_MIN + 1]);
    assert.equal((await api('GET', '/api/mesas', undefined, conCookie(a))).status, 401);

    const b = (await iniciarSesion('cuenta@restora.test', 'Clave-segura-1')).cookie;
    await pool.query('UPDATE sesiones SET creado_en = NOW() - INTERVAL ? HOUR', [cfg.SESION_MAX_HORAS + 1]);
    assert.equal((await api('GET', '/api/mesas', undefined, conCookie(b))).status, 401);
  });
});

describe('Roles y permisos', () => {
  it('Empleado: trabaja con reservas, pedidos, estado de mesas y consultas', async () => {
    const e = { como: 'empleado' };
    assert.equal((await api('GET', '/api/mesas', undefined, e)).status, 200);
    assert.equal((await api('PATCH', '/api/mesas/1/estado', { estado: 'Ocupada' }, e)).status, 200);
    assert.equal((await api('POST', '/api/reservas', reservaBase(), e)).status, 201);
    assert.equal((await api('GET', '/api/inventario/productos', undefined, e)).status, 200);
    assert.equal((await api('GET', '/api/dashboard/resumen', undefined, e)).status, 200);

    const p = await api('POST', '/api/inventario/productos', { nombre: 'Café', precio: 50, cantidad: 5 });
    const pedido = await api('POST', '/api/pedidos', { mesa_id: 1, productos: [{ producto_id: p.body.producto.id, cantidad: 2 }] }, e);
    assert.equal(pedido.status, 201);
    assert.equal((await api('PATCH', `/api/pedidos/${pedido.body.pedido.id}/estado`, { estado: 'En preparación' }, e)).status, 200);
  });

  it('Empleado: no puede ejecutar operaciones administrativas llamando a la API', async () => {
    const e = { como: 'empleado' };
    const reserva = await api('POST', '/api/reservas', reservaBase());
    const prohibidas = [
      ['POST', '/api/mesas', { numero: 20, capacidad: 2, estado: 'Disponible' }],
      ['PUT', '/api/mesas/1', { numero: 1, capacidad: 8, estado: 'Disponible' }],
      ['DELETE', '/api/mesas/1'],
      ['DELETE', `/api/reservas/${reserva.body.reserva.id}`],
      ['POST', '/api/inventario/categorias', { nombre: 'X' }],
      ['POST', '/api/inventario/productos', { nombre: 'X', precio: 1 }],
      ['PUT', '/api/inventario/productos/1', { nombre: 'X', precio: 1 }],
      ['DELETE', '/api/inventario/productos/1'],
      ['POST', '/api/inventario/productos/1/movimientos', { tipo: 'Entrada', cantidad: 1 }],
      ['GET', '/api/usuarios'],
      ['POST', '/api/usuarios', { nombre: 'X', email: 'x@x.com', rol: 'Administrador', password: 'Clave-segura-1' }],
      ['PUT', '/api/usuarios/1', { nombre: 'X', email: 'x@x.com', rol: 'Administrador' }]
    ];
    for (const [metodo, ruta, cuerpo] of prohibidas) {
      assert.equal((await api(metodo, ruta, cuerpo, e)).status, 403, `${metodo} ${ruta}`);
    }
    const [[mesa]] = await pool.query('SELECT capacidad FROM mesas WHERE id = 1');
    assert.equal(mesa.capacidad, 2, 'no cambió nada');
  });
});

describe('Administración de usuarios', () => {
  it('crea usuarios con contraseña cifrada y valida los datos', async () => {
    const r = await api('POST', '/api/usuarios', { nombre: 'Ana', email: 'Ana@Restora.test', rol: 'Empleado', password: 'Clave-segura-2' });
    assert.equal(r.status, 201);
    assert.equal(r.body.usuario.email, 'ana@restora.test');
    assert.equal(r.body.usuario.password, undefined);
    const [[fila]] = await pool.query("SELECT password FROM usuarios WHERE email = 'ana@restora.test'");
    assert.match(fila.password, /^\$2[aby]\$12\$/);
    assert.ok(await bcrypt.compare('Clave-segura-2', fila.password));
    assert.equal((await iniciarSesion('ana@restora.test', 'Clave-segura-2')).status, 200);

    assert.equal((await api('POST', '/api/usuarios', { nombre: 'Otra', email: 'ana@restora.test', rol: 'Empleado', password: 'Clave-segura-2' })).status, 409);
    const malos = [
      { nombre: '', email: 'b@restora.test', rol: 'Empleado', password: 'Clave-segura-2' },
      { nombre: 'B', email: 'no-es-correo', rol: 'Empleado', password: 'Clave-segura-2' },
      { nombre: 'B', email: 'b@restora.test', rol: 'Gerente', password: 'Clave-segura-2' },
      { nombre: 'B', email: 'b@restora.test', rol: 'Empleado', password: 'corta1' },
      { nombre: 'B', email: 'b@restora.test', rol: 'Empleado', password: 'sololetras' }
    ];
    for (const cuerpo of malos) assert.equal((await api('POST', '/api/usuarios', cuerpo)).status, 400, JSON.stringify(cuerpo));

    const lista = await api('GET', '/api/usuarios');
    assert.ok(lista.body.every((u) => u.password === undefined));
  });

  it('edita, cambia el rol y desactiva (cerrando sus sesiones)', async () => {
    const id = await crearCuenta();
    const { cookie } = await iniciarSesion('cuenta@restora.test', 'Clave-segura-1');

    let r = await api('PUT', `/api/usuarios/${id}`, { nombre: 'Cuenta editada', email: 'cuenta@restora.test', rol: 'Administrador' });
    assert.equal(r.status, 200);
    assert.equal(r.body.usuario.rol, 'Administrador');
    // El cambio de rol se aplica de inmediato a la sesión abierta
    assert.equal((await api('GET', '/api/usuarios', undefined, conCookie(cookie))).status, 200);

    r = await api('PUT', `/api/usuarios/${id}`, { nombre: 'Cuenta editada', email: 'cuenta@restora.test', rol: 'Empleado', activo: false });
    assert.equal(r.status, 200);
    assert.equal(r.body.usuario.activo, false);
    assert.equal((await api('GET', '/api/mesas', undefined, conCookie(cookie))).status, 401);
    assert.equal((await iniciarSesion('cuenta@restora.test', 'Clave-segura-1')).status, 403);
  });

  it('un administrador no puede quitarse su rol ni desactivarse', async () => {
    await api('GET', '/api/auth/sesion');
    const [[yo]] = await pool.query('SELECT id FROM usuarios WHERE email = ?', [USUARIOS_PRUEBA.admin.email]);
    const base = { nombre: 'Admin', email: USUARIOS_PRUEBA.admin.email };
    assert.equal((await api('PUT', `/api/usuarios/${yo.id}`, { ...base, rol: 'Empleado' })).status, 409);
    assert.equal((await api('PUT', `/api/usuarios/${yo.id}`, { ...base, rol: 'Administrador', activo: false })).status, 409);
    assert.equal((await api('PUT', `/api/usuarios/${yo.id}`, { ...base, rol: 'Administrador' })).status, 200);
  });

  it('el administrador restablece la contraseña de otra cuenta', async () => {
    const id = await crearCuenta();
    const { cookie } = await iniciarSesion('cuenta@restora.test', 'Clave-segura-1');
    assert.equal((await api('PATCH', `/api/usuarios/${id}/password`, { password: 'debil' })).status, 400);
    assert.equal((await api('PATCH', `/api/usuarios/${id}/password`, { password: 'Nueva-clave-9' })).status, 200);
    assert.equal((await api('GET', '/api/mesas', undefined, conCookie(cookie))).status, 401);
    assert.equal((await iniciarSesion('cuenta@restora.test', 'Clave-segura-1')).status, 401);
    assert.equal((await iniciarSesion('cuenta@restora.test', 'Nueva-clave-9')).status, 200);
  });

  it('cada usuario cambia su propia contraseña indicando la actual', async () => {
    await crearCuenta();
    const a = (await iniciarSesion('cuenta@restora.test', 'Clave-segura-1')).cookie;
    const b = (await iniciarSesion('cuenta@restora.test', 'Clave-segura-1')).cookie;
    assert.equal((await api('PATCH', '/api/auth/password', { actual: 'mala', nueva: 'Otra-clave-22' }, conCookie(a))).status, 400);
    assert.equal((await api('PATCH', '/api/auth/password', { actual: 'Clave-segura-1', nueva: 'corta' }, conCookie(a))).status, 400);
    assert.equal((await api('PATCH', '/api/auth/password', { actual: 'Clave-segura-1', nueva: 'Otra-clave-22' }, conCookie(a))).status, 200);
    assert.equal((await api('GET', '/api/mesas', undefined, conCookie(a))).status, 200, 'la sesión actual sigue');
    assert.equal((await api('GET', '/api/mesas', undefined, conCookie(b))).status, 401, 'las demás se cierran');
    assert.equal((await iniciarSesion('cuenta@restora.test', 'Otra-clave-22')).status, 200);
  });
});

describe('Protecciones adicionales', () => {
  it('rechaza modificaciones desde otro origen (CSRF)', async () => {
    const base = urlServidor();
    await crearCuenta({ rol: 'Administrador' });
    const sesion = (await iniciarSesion('cuenta@restora.test', 'Clave-segura-1')).cookie;
    const enviar = (headers) => fetch(`${base}/api/mesas`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sesion, ...headers },
      body: JSON.stringify({ numero: 30, capacidad: 2, estado: 'Disponible' })
    });
    assert.equal((await enviar({ Origin: 'http://sitio-malicioso.example' })).status, 403);
    assert.equal((await enviar({ 'Sec-Fetch-Site': 'cross-site' })).status, 403);
    assert.equal((await enviar({ Origin: base, 'Sec-Fetch-Site': 'same-origin' })).status, 201);
  });

  it('envía cabeceras de seguridad y no revela la tecnología del servidor', async () => {
    const r = await fetch(`${urlServidor()}/login.html`);
    assert.match(r.headers.get('content-security-policy'), /script-src 'self'/);
    assert.equal(r.headers.get('x-frame-options'), 'DENY');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('x-powered-by'), null);
    const a = await api('GET', '/api/mesas');
    assert.equal(a.headers.get('cache-control'), 'no-store');
  });

  it('valida los datos de las mesas en el servidor', async () => {
    assert.equal((await api('POST', '/api/mesas', { numero: 'abc', capacidad: 2, estado: 'Disponible' })).status, 400);
    assert.equal((await api('POST', '/api/mesas', { numero: 40, capacidad: 500, estado: 'Disponible' })).status, 400);
    assert.equal((await api('PATCH', '/api/mesas/1/estado', { estado: 'Rota' })).status, 400);
  });
});

/*
  Configuración del restaurante (migración 004): valores iniciales,
  validaciones y permisos. Base restora_test.
*/
const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { pool, iniciarServidor, detenerServidor, api, limpiarBase, urlServidor, USUARIOS_PRUEBA } = require('../helpers');

before(iniciarServidor);
after(detenerServidor);

const RUTA = '/api/configuracion';

const VALIDA = {
  nombre: 'Restaurante La Terraza',
  rnc: '1-01-12345-6',
  direccion: 'Av. Principal 10, Santo Domingo',
  telefono: '809-555-0101',
  moneda: 'RD$',
  itbis_porcentaje: '18',
  servicio_porcentaje: 10,
  precios_incluyen_impuestos: false,
  pie_documentos: 'Gracias por su visita'
};

const guardar = (datos, opciones) => api('PUT', RUTA, datos, opciones);

async function filaConfiguracion() {
  const [filas] = await pool.query('SELECT * FROM configuracion_restaurante');
  return filas;
}

beforeEach(limpiarBase);

describe('Configuración del restaurante: valores iniciales y consulta', () => {
  it('empieza con RESTORA, RD$, ITBIS 0 %, servicio 0 % y precios con impuestos incluidos', async () => {
    for (const como of ['admin', 'empleado']) {
      const r = await api('GET', RUTA, undefined, { como });
      assert.equal(r.status, 200, como);
      assert.deepEqual(r.body, {
        nombre: 'RESTORA', rnc: null, direccion: null, telefono: null, moneda: 'RD$',
        itbis_porcentaje: 0, servicio_porcentaje: 0, precios_incluyen_impuestos: true,
        pie_documentos: null, actualizado_en: null, actualizado_por: null
      });
    }
  });

  it('exige sesión', async () => {
    assert.equal((await api('GET', RUTA, undefined, { como: null })).status, 401);
    assert.equal((await guardar(VALIDA, { como: null })).status, 401);
  });

  it('sin la fila de configuración responde los valores iniciales y el PUT la vuelve a crear', async () => {
    await pool.query('DELETE FROM configuracion_restaurante');
    const r = await api('GET', RUTA);
    assert.equal(r.status, 200);
    assert.equal(r.body.moneda, 'RD$');
    assert.equal((await guardar(VALIDA)).status, 200);
    assert.equal((await filaConfiguracion()).length, 1);
  });
});

describe('Configuración del restaurante: permisos', () => {
  it('el Empleado puede consultarla pero no modificarla', async () => {
    const r = await guardar(VALIDA, { como: 'empleado' });
    assert.equal(r.status, 403);
    assert.equal(r.body.codigo, 'sin_permiso');
    const [fila] = await filaConfiguracion();
    assert.equal(fila.nombre, 'RESTORA');
    assert.equal(fila.actualizado_por, null);

    for (const metodo of ['POST', 'PATCH', 'DELETE']) {
      assert.equal((await api(metodo, RUTA, VALIDA)).status, 404, metodo);
    }
  });

  it('se rechaza una modificación enviada desde otro origen', async () => {
    await api('GET', RUTA);   // inicia la sesión del administrador
    const login = await fetch(`${urlServidor()}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: USUARIOS_PRUEBA.admin.email, password: 'clave-pruebas-1' })
    });
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const r = await fetch(`${urlServidor()}${RUTA}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: 'http://sitio-malicioso.example' },
      body: JSON.stringify(VALIDA)
    });
    assert.equal(r.status, 403);
    assert.equal((await filaConfiguracion())[0].nombre, 'RESTORA');
  });
});

describe('Configuración del restaurante: guardar y validar', () => {
  it('el Administrador la guarda; el RNC se normaliza y queda registrado quién la cambió', async () => {
    const r = await guardar(VALIDA);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.mensaje, 'Configuración del restaurante guardada');
    const { actualizado_en: fecha, actualizado_por: autor, ...resto } = r.body.configuracion;
    assert.deepEqual(resto, {
      nombre: 'Restaurante La Terraza', rnc: '101123456', direccion: 'Av. Principal 10, Santo Domingo',
      telefono: '809-555-0101', moneda: 'RD$', itbis_porcentaje: 18, servicio_porcentaje: 10,
      precios_incluyen_impuestos: false, pie_documentos: 'Gracias por su visita'
    });
    assert.ok(fecha);
    assert.equal(autor.nombre, USUARIOS_PRUEBA.admin.nombre);

    // El Empleado ve los mismos datos
    const vista = await api('GET', RUTA, undefined, { como: 'empleado' });
    assert.deepEqual(vista.body, r.body.configuracion);
    assert.equal((await filaConfiguracion()).length, 1);
  });

  it('los campos opcionales se pueden vaciar y los porcentajes admiten 0, 100 y 2 decimales', async () => {
    assert.equal((await guardar(VALIDA)).status, 200);
    const r = await guardar({
      ...VALIDA, rnc: '', direccion: '  ', telefono: null, pie_documentos: undefined,
      itbis_porcentaje: '100', servicio_porcentaje: '12.75', precios_incluyen_impuestos: true
    });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const c = r.body.configuracion;
    assert.deepEqual([c.rnc, c.direccion, c.telefono, c.pie_documentos], [null, null, null, null]);
    assert.deepEqual([c.itbis_porcentaje, c.servicio_porcentaje, c.precios_incluyen_impuestos], [100, 12.75, true]);

    const ceros = await guardar({ ...VALIDA, itbis_porcentaje: 0, servicio_porcentaje: '0.00' });
    assert.deepEqual([ceros.body.configuracion.itbis_porcentaje, ceros.body.configuracion.servicio_porcentaje], [0, 0]);
  });

  it('rechaza datos no válidos campo por campo y no cambia nada', async () => {
    assert.equal((await guardar(VALIDA)).status, 200);
    const [antes] = await filaConfiguracion();

    const casos = [
      [{ nombre: '' }, 'nombre'],
      [{ nombre: 'A' }, 'nombre'],
      [{ nombre: 'x'.repeat(101) }, 'nombre'],
      [{ nombre: 123 }, 'nombre'],
      [{ rnc: '12345' }, 'rnc'],
      [{ rnc: '1234567890' }, 'rnc'],
      [{ rnc: 'ABC123456' }, 'rnc'],
      [{ direccion: 'x'.repeat(256) }, 'direccion'],
      [{ telefono: '12' }, 'telefono'],
      [{ telefono: '809-ABC-1234' }, 'telefono'],
      [{ moneda: '' }, 'moneda'],
      [{ moneda: 'RD$12' }, 'moneda'],
      [{ moneda: 'MONEDA$$$X' }, 'moneda'],
      [{ moneda: '<b>' }, 'moneda'],
      [{ itbis_porcentaje: '-1' }, 'itbis_porcentaje'],
      [{ itbis_porcentaje: '100.01' }, 'itbis_porcentaje'],
      [{ itbis_porcentaje: '18.555' }, 'itbis_porcentaje'],
      [{ itbis_porcentaje: 'dieciocho' }, 'itbis_porcentaje'],
      [{ itbis_porcentaje: null }, 'itbis_porcentaje'],
      [{ servicio_porcentaje: 250 }, 'servicio_porcentaje'],
      [{ servicio_porcentaje: '' }, 'servicio_porcentaje'],
      [{ precios_incluyen_impuestos: 'sí' }, 'precios_incluyen_impuestos'],
      [{ precios_incluyen_impuestos: undefined }, 'precios_incluyen_impuestos'],
      [{ pie_documentos: 'x'.repeat(256) }, 'pie_documentos']
    ];
    for (const [cambio, campo] of casos) {
      const r = await guardar({ ...VALIDA, ...cambio });
      assert.equal(r.status, 400, `${JSON.stringify(cambio)} -> ${r.status}`);
      assert.ok(r.body.errores?.[campo], `${JSON.stringify(cambio)}: falta el error de ${campo} (${JSON.stringify(r.body)})`);
    }

    for (const cuerpo of ['[]', '"texto"', 'null']) {
      assert.equal((await guardar(cuerpo)).status, 400, cuerpo);
    }

    const [despues] = await filaConfiguracion();
    assert.deepEqual(despues, antes);
  });

  it('el texto se guarda tal cual (sin interpretar HTML) y recortado', async () => {
    const r = await guardar({ ...VALIDA, nombre: '  <script>alert(1)</script>  ', pie_documentos: '<b>Gracias</b>' });
    assert.equal(r.status, 200);
    assert.equal(r.body.configuracion.nombre, '<script>alert(1)</script>');
    assert.equal(r.body.configuracion.pie_documentos, '<b>Gracias</b>');
  });

  it('la base de datos mantiene una sola fila y porcentajes de 0 a 100', async () => {
    await assert.rejects(pool.query('INSERT INTO configuracion_restaurante (id) VALUES (2)'), /chk_configuracion_fila_unica/);
    await assert.rejects(pool.query('UPDATE configuracion_restaurante SET servicio_porcentaje = 100.5'), /chk_configuracion_servicio/);
    await assert.rejects(pool.query('UPDATE configuracion_restaurante SET itbis_porcentaje = -0.01'), /chk_configuracion_itbis/);
  });
});

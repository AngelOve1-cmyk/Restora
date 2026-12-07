const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  validarDatosReserva,
  validarTransicion,
  validarConsultaDisponibilidad,
  validarFiltros,
  ultimaHoraInicio
} = require('../../validators/reservasValidator');

// "Ahora" fijo para que las pruebas no dependan del reloj
const AHORA = { fecha: '2026-12-07', hora: '18:00' };

const valida = (cambios = {}) => ({
  cliente: 'Ana Pérez',
  telefono: '809-555-1234',
  fecha: '2026-12-10',
  hora: '19:30',
  personas: 4,
  mesa_id: 2,
  estado: 'Pendiente',
  ...cambios
});

const validar = (cuerpo, extra = {}) => validarDatosReserva(cuerpo, { ahora: AHORA, ...extra });

describe('validarDatosReserva', () => {

  it('acepta una reserva válida y normaliza los datos', () => {
    const { errores, datos } = validar(valida({
      cliente: '  Ana    Pérez ',
      personas: '4',
      mesa_id: '2',
      hora: '19:30:00',
      notas: '  cumpleaños  '
    }));
    assert.deepEqual(errores, {});
    assert.equal(datos.cliente, 'Ana Pérez');
    assert.equal(datos.personas, 4);
    assert.equal(datos.mesa_id, 2);
    assert.equal(datos.hora, '19:30');
    assert.equal(datos.notas, 'cumpleaños');
    assert.equal(datos.estado, 'Pendiente');
  });

  it('usa Pendiente si no se envía estado', () => {
    const { datos } = validar(valida({ estado: undefined }));
    assert.equal(datos.estado, 'Pendiente');
  });

  it('reporta todos los campos obligatorios a la vez', () => {
    const { errores } = validar({});
    for (const campo of ['cliente', 'telefono', 'fecha', 'hora', 'personas', 'mesa_id']) {
      assert.ok(errores[campo], `falta error en ${campo}`);
    }
  });

  it('acepta cuerpo nulo sin lanzar excepciones', () => {
    const { errores } = validar(null);
    assert.ok(errores.cliente);
  });

  it('valida el nombre del cliente', () => {
    assert.ok(validar(valida({ cliente: 'A' })).errores.cliente);
    assert.ok(validar(valida({ cliente: 'x'.repeat(101) })).errores.cliente);
    assert.ok(validar(valida({ cliente: 123 })).errores.cliente);
  });

  it('valida el teléfono', () => {
    assert.ok(validar(valida({ telefono: 'abc-defg' })).errores.telefono);
    assert.ok(validar(valida({ telefono: '12345' })).errores.telefono);           // pocos dígitos
    assert.ok(validar(valida({ telefono: '1'.repeat(16) })).errores.telefono);     // demasiados
    assert.deepEqual(validar(valida({ telefono: '+1 (809) 555-1234' })).errores, {});
  });

  it('valida la cantidad de personas', () => {
    for (const personas of [0, -1, 51, 2.5, 'abc', '', null]) {
      assert.ok(validar(valida({ personas })).errores.personas, `debió rechazar ${personas}`);
    }
    assert.deepEqual(validar(valida({ personas: 50 })).errores, {});
  });

  it('valida la mesa', () => {
    for (const mesa_id of [0, -3, 'x', 1.5, null]) {
      assert.ok(validar(valida({ mesa_id })).errores.mesa_id, `debió rechazar ${mesa_id}`);
    }
  });

  it('rechaza fechas con formato o valor inválido', () => {
    assert.ok(validar(valida({ fecha: '10/12/2026' })).errores.fecha);
    assert.ok(validar(valida({ fecha: '2026-02-30' })).errores.fecha);
  });

  it('respeta el horario de servicio (11:00 a 21:00 de inicio)', () => {
    assert.equal(ultimaHoraInicio(), '21:00');
    assert.deepEqual(validar(valida({ hora: '11:00' })).errores, {});
    assert.deepEqual(validar(valida({ hora: '21:00' })).errores, {});
    assert.ok(validar(valida({ hora: '10:59' })).errores.hora);
    assert.ok(validar(valida({ hora: '21:01' })).errores.hora);
    assert.ok(validar(valida({ hora: '25:00' })).errores.hora);
  });

  it('rechaza fechas y horas pasadas', () => {
    assert.ok(validar(valida({ fecha: '2026-12-06' })).errores.fecha);            // ayer
    assert.ok(validar(valida({ fecha: '2026-12-07', hora: '17:00' })).errores.fecha); // hoy, ya pasó
    assert.ok(validar(valida({ fecha: '2026-12-07', hora: '18:00' })).errores.fecha); // justo ahora
    assert.deepEqual(validar(valida({ fecha: '2026-12-07', hora: '18:30' })).errores, {});
  });

  it('limita la anticipación a 90 días', () => {
    assert.deepEqual(validar(valida({ fecha: '2027-03-07' })).errores, {});        // +90
    assert.ok(validar(valida({ fecha: '2027-03-08' })).errores.fecha);             // +91
  });

  it('solo acepta Pendiente o Confirmada al crear', () => {
    assert.deepEqual(validar(valida({ estado: 'Confirmada' })).errores, {});
    for (const estado of ['Cancelada', 'Completada', 'No asistió', 'Reservada']) {
      assert.ok(validar(valida({ estado })).errores.estado, `debió rechazar ${estado}`);
    }
  });

  it('limita las notas a 255 caracteres y convierte vacías en null', () => {
    assert.ok(validar(valida({ notas: 'x'.repeat(256) })).errores.notas);
    assert.equal(validar(valida({ notas: '   ' })).datos.notas, null);
  });

  describe('al editar', () => {
    const original = { fecha: '2026-12-07', hora: '12:00', estado: 'Confirmada', mesa_id: 2 };

    it('permite corregir datos de una reserva cuya hora ya pasó si no se mueve', () => {
      const { errores, datos } = validar(
        valida({ fecha: '2026-12-07', hora: '12:00', telefono: '809-000-0000' }),
        { original }
      );
      assert.deepEqual(errores, {});
      assert.equal(datos.estado, undefined, 'el estado no se edita por PUT');
    });

    it('exige fecha futura si se cambia la hora', () => {
      assert.ok(validar(valida({ fecha: '2026-12-07', hora: '13:00' }), { original }).errores.fecha);
    });

    it('ignora el estado enviado en el cuerpo', () => {
      const { errores } = validar(valida({ estado: 'Cancelada' }), { original });
      assert.deepEqual(errores, {});
    });
  });
});

describe('validarTransicion', () => {
  const permitidas = [
    ['Pendiente', 'Confirmada'],
    ['Pendiente', 'Cancelada'],
    ['Confirmada', 'Pendiente'],
    ['Confirmada', 'Completada'],
    ['Confirmada', 'No asistió'],
    ['Confirmada', 'Cancelada']
  ];
  const prohibidas = [
    ['Pendiente', 'Completada'],
    ['Pendiente', 'No asistió'],
    ['Cancelada', 'Confirmada'],
    ['Cancelada', 'Pendiente'],
    ['Completada', 'Cancelada'],
    ['No asistió', 'Confirmada']
  ];

  for (const [de, a] of permitidas) {
    it(`permite ${de} -> ${a}`, () => assert.equal(validarTransicion(de, a), null));
  }
  for (const [de, a] of prohibidas) {
    it(`prohíbe ${de} -> ${a}`, () => assert.ok(validarTransicion(de, a)));
  }
});

describe('validarConsultaDisponibilidad y validarFiltros', () => {
  it('exige fecha y hora válidas', () => {
    assert.deepEqual(validarConsultaDisponibilidad({ fecha: '2026-12-10', hora: '19:00' }), {});
    const errores = validarConsultaDisponibilidad({});
    assert.ok(errores.fecha && errores.hora);
    assert.ok(validarConsultaDisponibilidad({ fecha: '2026-12-10', hora: '19:00', personas: '0' }).personas);
    assert.ok(validarConsultaDisponibilidad({ fecha: '2026-12-10', hora: '19:00', excluir: 'x' }).excluir);
  });

  it('valida los filtros del listado', () => {
    assert.deepEqual(validarFiltros({}), {});
    assert.deepEqual(validarFiltros({ fecha: '2026-12-10', estado: 'Pendiente', mesa_id: '3', q: 'ana' }), {});
    assert.ok(validarFiltros({ estado: 'Reservada' }).estado);
    assert.ok(validarFiltros({ desde: '2026-99-01' }).desde);
    assert.ok(validarFiltros({ mesa_id: 'abc' }).mesa_id);
  });
});

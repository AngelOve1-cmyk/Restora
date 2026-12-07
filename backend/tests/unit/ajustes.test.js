const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const { claveTelefono, validarConfirmacionDuplicados } = require('../../validators/reservasValidator');
const { resumirReservasDelDia } = require('../../utils/ocupacion');

describe('claveTelefono', () => {
  it('compara solo dígitos y los 10 últimos', () => {
    const esperado = '8095551234';
    for (const t of ['809-555-1234', '(809) 555-1234', '809.555.1234', '+1 809 555 1234', '1-809-555-1234']) {
      assert.equal(claveTelefono(t), esperado, t);
    }
    assert.equal(claveTelefono('555-1234'), '5551234');
  });
});

describe('validarConfirmacionDuplicados', () => {
  it('acepta ausencia o una lista de ids', () => {
    assert.deepEqual(validarConfirmacionDuplicados(undefined), { error: null, ids: [] });
    assert.deepEqual(validarConfirmacionDuplicados([3, '7']), { error: null, ids: [3, 7] });
  });

  it('rechaza valores que no son listas de ids', () => {
    for (const valor of ['3', true, [0], [-1], ['x'], [1.5], new Array(21).fill(1)]) {
      assert.ok(validarConfirmacionDuplicados(valor).error, JSON.stringify(valor));
    }
  });
});

describe('configuración RESERVA_DUPLICADOS_TELEFONO', () => {
  const cargar = (valor) => spawnSync(process.execPath, ['-e', "require('./config/reservas')"], {
    cwd: path.join(__dirname, '..', '..'),
    env: { ...process.env, RESERVA_DUPLICADOS_TELEFONO: valor },
    encoding: 'utf8'
  });

  it('acepta advertir, bloquear y desactivar', () => {
    for (const modo of ['advertir', 'bloquear', 'desactivar']) {
      assert.equal(cargar(modo).status, 0, modo);
    }
  });

  it('detiene el arranque con un valor inválido', () => {
    const r = cargar('avisar');
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /no es válido/);
  });
});

describe('resumirReservasDelDia', () => {
  const AHORA = { fecha: '2026-12-07', hora: '19:00' };
  const r = (id, hora, hora_fin, extra = {}) => ({ id, hora, hora_fin, cliente: `C${id}`, estado: 'Confirmada', personas: 2, ...extra });
  const resumir = (reservas, estadoFisico = 'Disponible') =>
    resumirReservasDelDia(reservas, AHORA, { minutosAviso: 30, estadoFisico });

  it('sin reservas: lista vacía y sin alerta', () => {
    assert.deepEqual(resumir([]), { reservas_hoy: [], alerta: null });
  });

  it('excluye las reservas que ya terminaron (terminar justo ahora cuenta como terminada)', () => {
    const { reservas_hoy } = resumir([r(1, '16:00', '18:00'), r(2, '17:00', '19:00'), r(3, '17:30', '19:30')]);
    assert.deepEqual(reservas_hoy.map((x) => x.id), [3]);
  });

  it('clasifica en curso, próxima y más tarde', () => {
    const { reservas_hoy } = resumir([r(1, '18:30', '20:30'), r(2, '19:30', '21:30'), r(3, '19:31', '21:31')]);
    assert.deepEqual(reservas_hoy.map((x) => x.situacion), ['en_curso', 'proxima', 'mas_tarde']);
    assert.equal(reservas_hoy[1].minutos_para_inicio, 30);
  });

  it('una reserva que empieza exactamente ahora está en curso', () => {
    assert.equal(resumir([r(1, '19:00', '21:00')]).alerta.tipo, 'en_curso');
  });

  it('la alerta prioriza la reserva en curso sobre la próxima', () => {
    const { alerta } = resumir([r(1, '18:00', '20:00'), r(2, '19:10', '21:10')]);
    assert.equal(alerta.tipo, 'en_curso');
    assert.equal(alerta.reserva_id, 1);
    assert.equal(alerta.minutos_para_inicio, 0);
  });

  it('avisa de la próxima con los minutos restantes y sus datos', () => {
    const { alerta } = resumir([r(5, '19:20', '21:20', { cliente: 'Ana', estado: 'Pendiente' })]);
    assert.deepEqual(alerta, {
      tipo: 'proxima', conflicto: false, minutos_para_inicio: 20,
      reserva_id: 5, hora: '19:20', hora_fin: '21:20', cliente: 'Ana', estado: 'Pendiente'
    });
  });

  it('no avisa si la reserva es más tarde que el margen', () => {
    assert.equal(resumir([r(1, '20:00', '22:00')]).alerta, null);
  });

  it('marca conflicto si la mesa está físicamente Ocupada', () => {
    assert.equal(resumir([r(1, '19:15', '21:15')], 'Ocupada').alerta.conflicto, true);
    assert.equal(resumir([r(1, '19:15', '21:15')], 'Disponible').alerta.conflicto, false);
  });
});

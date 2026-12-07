const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  esFechaValida,
  esHoraValida,
  aMinutos,
  deMinutos,
  sumarDias,
  compararMomentos,
  haySolapamiento
} = require('../../utils/tiempo');

describe('utils/tiempo', () => {

  it('valida fechas reales y rechaza imposibles', () => {
    assert.equal(esFechaValida('2026-12-31'), true);
    assert.equal(esFechaValida('2028-02-29'), true);   // bisiesto
    assert.equal(esFechaValida('2026-02-29'), false);
    assert.equal(esFechaValida('2026-02-30'), false);
    assert.equal(esFechaValida('2026-13-01'), false);
    assert.equal(esFechaValida('20-12-2026'), false);
    assert.equal(esFechaValida(''), false);
    assert.equal(esFechaValida(null), false);
  });

  it('valida horas HH:MM y HH:MM:SS', () => {
    assert.equal(esHoraValida('00:00'), true);
    assert.equal(esHoraValida('23:59'), true);
    assert.equal(esHoraValida('19:30:00'), true);
    assert.equal(esHoraValida('24:00'), false);
    assert.equal(esHoraValida('9:30'), false);
    assert.equal(esHoraValida('19:60'), false);
  });

  it('convierte entre horas y minutos', () => {
    assert.equal(aMinutos('19:30'), 1170);
    assert.equal(aMinutos('19:30:00'), 1170);
    assert.equal(deMinutos(1170), '19:30');
    assert.equal(deMinutos(0), '00:00');
  });

  it('suma días cruzando meses y años', () => {
    assert.equal(sumarDias('2026-12-30', 3), '2027-01-02');
    assert.equal(sumarDias('2026-03-01', -1), '2026-02-28');
  });

  it('compara momentos por fecha y luego por hora', () => {
    assert.ok(compararMomentos('2026-12-07', '23:00', '2026-12-08', '01:00') < 0);
    assert.ok(compararMomentos('2026-12-08', '10:00', '2026-12-08', '09:59') > 0);
    assert.equal(compararMomentos('2026-12-08', '10:00', '2026-12-08', '10:00'), 0);
  });

  describe('haySolapamiento (duración 120 min)', () => {
    const casos = [
      ['19:00', '19:00', true, 'misma hora'],
      ['19:00', '20:00', true, 'cruce parcial posterior'],
      ['19:00', '17:30', true, 'cruce parcial anterior'],
      ['19:00', '20:59', true, 'un minuto antes de terminar'],
      ['19:00', '21:00', false, 'empieza justo al terminar'],
      ['19:00', '17:00', false, 'termina justo al empezar'],
      ['11:00', '15:00', false, 'separadas'],
      ['19:00', '19:30', true, 'contenida casi completa']
    ];

    for (const [a, b, esperado, descripcion] of casos) {
      it(`${a} vs ${b}: ${descripcion}`, () => {
        assert.equal(haySolapamiento(a, b, 120), esperado);
        assert.equal(haySolapamiento(b, a, 120), esperado, 'debe ser simétrico');
      });
    }
  });
});

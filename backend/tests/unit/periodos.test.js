const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { resolverPeriodo, limitesSql, clavesDeSerie } = require('../../utils/periodos');

const HOY = '2026-03-11';   // miércoles
const valor = (consulta) => {
  const r = resolverPeriodo(consulta, HOY);
  assert.equal(r.error, undefined, r.error);
  return r.valor;
};

describe('utils/periodos', () => {

  it('día: hoy por defecto, comparado con el día anterior y agrupado por hora', () => {
    const p = valor({ periodo: 'dia' });
    assert.deepEqual([p.desde, p.hasta, p.dias, p.agrupacion], ['2026-03-11', '2026-03-11', 1, 'hora']);
    assert.deepEqual(p.anterior, { desde: '2026-03-10', hasta: '2026-03-10' });
    assert.equal(clavesDeSerie(p).length, 24);
  });

  it('semana de lunes a domingo, también si la referencia es domingo o lunes', () => {
    for (const fecha of ['2026-03-09', '2026-03-11', '2026-03-15']) {
      const p = valor({ periodo: 'semana', fecha });
      assert.deepEqual([p.desde, p.hasta, p.agrupacion], ['2026-03-09', '2026-03-15', 'dia']);
      assert.deepEqual(p.anterior, { desde: '2026-03-02', hasta: '2026-03-08' });
    }
    // Semana que cruza de año
    const p = valor({ periodo: 'semana', fecha: '2027-01-01' });
    assert.deepEqual([p.desde, p.hasta], ['2026-12-28', '2027-01-03']);
  });

  it('mes calendario completo; el anterior es el mes previo completo', () => {
    const p = valor({ periodo: 'mes' });
    assert.deepEqual([p.desde, p.hasta, p.dias], ['2026-03-01', '2026-03-31', 31]);
    assert.deepEqual(p.anterior, { desde: '2026-02-01', hasta: '2026-02-28' });
    const enero = valor({ periodo: 'mes', fecha: '2028-01-15' });
    assert.deepEqual(enero.anterior, { desde: '2027-12-01', hasta: '2027-12-31' });
    assert.equal(valor({ periodo: 'mes', fecha: '2028-02-10' }).hasta, '2028-02-29');
  });

  it('personalizado: el anterior tiene los mismos días; más de 92 días se agrupa por mes', () => {
    const p = valor({ periodo: 'personalizado', desde: '2026-03-01', hasta: '2026-03-10' });
    assert.equal(p.dias, 10);
    assert.deepEqual(p.anterior, { desde: '2026-02-19', hasta: '2026-02-28' });
    assert.equal(p.agrupacion, 'dia');

    const largo = valor({ periodo: 'personalizado', desde: '2025-11-15', hasta: '2026-03-10' });
    assert.equal(largo.agrupacion, 'mes');
    assert.deepEqual(clavesDeSerie(largo), ['2025-11', '2025-12', '2026-01', '2026-02', '2026-03']);
  });

  it('rechaza períodos y fechas no válidos', () => {
    const casos = [
      [{ periodo: 'anio' }, 'periodo'],
      [{ periodo: 'dia', fecha: '2026-02-30' }, 'fecha'],
      [{ periodo: 'personalizado', desde: '2026-03-01' }, 'hasta'],
      [{ periodo: 'personalizado', desde: '2026-03-10', hasta: '2026-03-01' }, 'desde'],
      [{ periodo: 'personalizado', desde: '2025-01-01', hasta: '2026-01-02' }, 'hasta']
    ];
    for (const [consulta, campo] of casos) {
      const r = resolverPeriodo(consulta, HOY);
      assert.ok(r.error, JSON.stringify(consulta));
      assert.equal(r.campo, campo);
    }
    // 366 días exactos sí se aceptan
    assert.ok(resolverPeriodo({ periodo: 'personalizado', desde: '2027-01-01', hasta: '2028-01-01' }, HOY).valor);
  });

  it('los límites SQL incluyen el último día completo', () => {
    assert.deepEqual(limitesSql({ desde: '2026-03-01', hasta: '2026-03-31' }), ['2026-03-01 00:00:00', '2026-04-01 00:00:00']);
  });
});

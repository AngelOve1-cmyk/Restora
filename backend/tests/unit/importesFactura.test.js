/*
  Cálculo de importes de las facturas (utils/importesFactura.js).
  Todo en centavos enteros; redondeo a 2 decimales, mitad hacia arriba.
*/
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { calcularImportes } = require('../../utils/importesFactura');

const config = (itbis, servicio, incluidos) => ({ itbis_porcentaje: itbis, servicio_porcentaje: servicio, precios_incluyen_impuestos: incluidos });
const sumaCuadra = (r) => r.subtotal + r.itbis + r.servicio === r.total;

describe('calcularImportes', () => {
  it('con 0 % (configuración inicial) el total es la suma de las líneas, incluidos o no', () => {
    assert.deepEqual(calcularImportes(123456, config(0, 0, true)), { subtotal: 123456, itbis: 0, servicio: 0, total: 123456 });
    assert.deepEqual(calcularImportes(123456, config(0, 0, false)), { subtotal: 123456, itbis: 0, servicio: 0, total: 123456 });
  });

  it('precios sin impuestos: ITBIS 18 % y servicio 10 % se añaden sobre el subtotal', () => {
    assert.deepEqual(calcularImportes(100000, config(18, 10, false)), { subtotal: 100000, itbis: 18000, servicio: 10000, total: 128000 });
  });

  it('precios con impuestos incluidos: el total no cambia y el desglose cuadra', () => {
    // 1,000.00 / 1.28 = 781.25 -> ITBIS 140.625 -> 140.63 ; servicio 78.125 -> 78.13
    const r = calcularImportes(100000, config(18, 10, true));
    assert.deepEqual(r, { subtotal: 78124, itbis: 14063, servicio: 7813, total: 100000 });
    assert.ok(sumaCuadra(r));
  });

  it('solo ITBIS incluido: 118.00 -> base 100.00 + ITBIS 18.00', () => {
    assert.deepEqual(calcularImportes(11800, config(18, 0, true)), { subtotal: 10000, itbis: 1800, servicio: 0, total: 11800 });
  });

  it('redondea la mitad hacia arriba (0.5 céntimo -> 1)', () => {
    // 0.25 × 18 % = 0.045 -> 0.05 ; 0.25 × 10 % = 0.025 -> 0.03
    assert.deepEqual(calcularImportes(25, config(18, 10, false)), { subtotal: 25, itbis: 5, servicio: 3, total: 33 });
    // 0.01 × 18 % = 0.0018 -> 0.00
    assert.deepEqual(calcularImportes(1, config(18, 0, false)), { subtotal: 1, itbis: 0, servicio: 0, total: 1 });
  });

  it('admite porcentajes con 2 decimales (10,5 %)', () => {
    assert.deepEqual(calcularImportes(20000, config(0, 10.5, false)), { subtotal: 20000, itbis: 0, servicio: 2100, total: 22100 });
  });

  it('el desglose siempre cuadra en importes y porcentajes variados', () => {
    for (const suma of [0, 1, 99, 7500, 33333, 999999, 123456789]) {
      for (const [i, s] of [[18, 10], [16, 0], [0, 10], [18.5, 10.25], [100, 100]]) {
        for (const incluidos of [true, false]) {
          const r = calcularImportes(suma, config(i, s, incluidos));
          assert.ok(sumaCuadra(r), JSON.stringify({ suma, i, s, incluidos, r }));
          assert.ok(Object.values(r).every((v) => Number.isSafeInteger(v) && v >= 0));
          if (incluidos) assert.equal(r.total, suma);
          else assert.equal(r.subtotal, suma);
        }
      }
    }
  });

  it('rechaza sumas no enteras o negativas', () => {
    assert.throws(() => calcularImportes(10.5, config(0, 0, true)));
    assert.throws(() => calcularImportes(-1, config(0, 0, true)));
  });
});

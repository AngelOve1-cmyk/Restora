/*
  Cálculo de los importes de una factura. Función pura, en centavos
  enteros (sin errores de coma flotante). Redondeo: mitad hacia
  arriba, a 2 decimales.

  Porcentajes en "puntos básicos" (18 % -> 1800; 10,5 % -> 1050).

  - Precios SIN impuestos (precios_incluyen_impuestos = 0):
      subtotal = suma de las líneas
      itbis    = subtotal × ITBIS %
      servicio = subtotal × servicio %
      total    = subtotal + itbis + servicio
  - Precios CON impuestos incluidos (= 1, valor inicial):
      total    = suma de las líneas (lo que el cliente ya ve en carta)
      base     = total / (1 + (ITBIS % + servicio %) / 100)
      itbis    = base × ITBIS %          (redondeado)
      servicio = base × servicio %       (redondeado)
      subtotal = total - itbis - servicio (así la suma es exacta)
  En ambos casos el ITBIS y el servicio se calculan sobre la misma
  base (los precios sin impuestos), y total = subtotal + itbis + servicio.
  Con los porcentajes al 0 % (valor inicial) total = subtotal = suma.
*/

// Redondeo de numerador / denominador (enteros >= 0), mitad hacia arriba
const dividirRedondeando = (numerador, denominador) => Math.floor((2 * numerador + denominador) / (2 * denominador));

const aPuntosBasicos = (porcentaje) => Math.round(Number(porcentaje) * 100);

function calcularImportes(sumaLineasCentavos, { itbis_porcentaje, servicio_porcentaje, precios_incluyen_impuestos }) {
  const suma = sumaLineasCentavos;
  if (!Number.isSafeInteger(suma) || suma < 0) throw new Error('calcularImportes() requiere una suma en centavos >= 0');
  const pItbis = aPuntosBasicos(itbis_porcentaje);
  const pServicio = aPuntosBasicos(servicio_porcentaje);

  if (precios_incluyen_impuestos) {
    const divisor = 10000 + pItbis + pServicio;
    const itbis = dividirRedondeando(suma * pItbis, divisor);
    const servicio = dividirRedondeando(suma * pServicio, divisor);
    return { subtotal: suma - itbis - servicio, itbis, servicio, total: suma };
  }

  const itbis = dividirRedondeando(suma * pItbis, 10000);
  const servicio = dividirRedondeando(suma * pServicio, 10000);
  return { subtotal: suma, itbis, servicio, total: suma + itbis + servicio };
}

module.exports = { calcularImportes };

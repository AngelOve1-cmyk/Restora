# Configuración del restaurante y documentos imprimibles

Fase 0 de la segunda etapa. Prepara los datos que usarán las facturas internas y las comandas de cocina de las fases siguientes. **Todavía no se emiten facturas ni comprobantes fiscales.**

## Datos

La tabla `configuracion_restaurante` tiene una sola fila (`id = 1`, garantizado por un CHECK). La crea la [migración 004](migracion-004.md).

| Campo | Valor inicial | Reglas (validación en el servidor) |
|---|---|---|
| `nombre` | `RESTORA` | Obligatorio, de 2 a 100 caracteres |
| `rnc` | vacío | Opcional. 9 dígitos (RNC) u 11 (cédula); admite guiones y se guarda solo con dígitos |
| `direccion` | vacío | Opcional, hasta 255 caracteres |
| `telefono` | vacío | Opcional. Mismas reglas que el teléfono de las reservas (de 7 a 15 dígitos) |
| `moneda` | `RD$` | Obligatoria, hasta 8 caracteres, solo letras y símbolos (`RD$`, `US$`, `€`…) |
| `itbis_porcentaje` | 0 | De 0 a 100, con hasta 2 decimales (CHECK en la base) |
| `servicio_porcentaje` | 0 | De 0 a 100, con hasta 2 decimales (CHECK en la base) |
| `precios_incluyen_impuestos` | sí (1) | Booleano obligatorio. "Sí" significa que el precio de cada producto ya es el importe final |
| `pie_documentos` | vacío | Opcional, hasta 255 caracteres |
| `actualizado_por`, `actualizado_en` | — | Quién hizo el último cambio y cuándo (lo pone el servidor) |

Sobre las decisiones fiscales:
- **No se asumen porcentajes fiscales.** El ITBIS y el cargo por servicio empiezan en 0 % y los fija el Administrador.
- Con "precios con impuestos incluidos" por defecto, los importes actuales no cambian aunque luego se configuren porcentajes. Cómo se aplican los impuestos en las facturas (Fase 3): ver [modulo-facturacion.md](modulo-facturacion.md#cálculo-de-importes).
- Los documentos llevarán la leyenda fija **"Documento interno. No válido como comprobante fiscal."**. Emitir comprobantes fiscales (NCF / e-CF) exige requisitos legales que todavía no se han validado.
- La moneda configurada se usará en los documentos imprimibles. Las pantallas actuales siguen mostrando los importes en RD$.

## API

| Método y ruta | Acceso | Descripción |
|---|---|---|
| `GET /api/configuracion` | Con sesión (Empleado y Administrador) | Configuración actual. `actualizado_por` es `{ id, nombre }`, o `null` si nunca se modificó |
| `PUT /api/configuracion` | Administrador | Recibe **todos** los campos. Responde `{ mensaje, configuracion }` o un 400 con `errores` por campo. El Empleado recibe 403 |

Ejemplo de cuerpo del `PUT`:

```json
{
  "nombre": "Restaurante La Terraza",
  "rnc": "1-01-12345-6",
  "direccion": "Av. Principal 10",
  "telefono": "809-555-0101",
  "moneda": "RD$",
  "itbis_porcentaje": "18",
  "servicio_porcentaje": "10",
  "precios_incluyen_impuestos": true,
  "pie_documentos": "Gracias por su visita"
}
```

Los porcentajes se aceptan como número o como texto (`"18"`, `"12.75"`). En la página se puede escribir la coma decimal (`10,5`).

El Empleado puede consultar la configuración porque las comandas y facturas que imprimirá en las próximas fases la necesitan.

Archivos del backend: `config/restaurante.js` (valores iniciales y límites), `validators/configuracionValidator.js`, `controllers/configuracionController.js` y `routes/configuracionRoutes.js`.

## Página Configuración (`configuracion.html`)

- Solo para el Administrador. El enlace "Configuración" del menú (sección Gestión) está oculto para el Empleado, y si este abre la página, vuelve al Dashboard.
- Tres tarjetas: **Datos del restaurante**, **Moneda e impuestos** y **Documentos**.
- **Vista previa** del encabezado y el pie del documento. Se actualiza mientras se escribe, y el texto se inserta con `textContent`: no se interpreta HTML.
- La barra de acciones indica si hay cambios sin guardar.
  - "Guardar configuración" y "Descartar cambios" solo se activan cuando hay cambios.
  - En pantallas grandes la barra queda fija al pie mientras se desplaza el formulario.
  - El navegador avisa antes de salir de la página con cambios pendientes.
- Los errores de validación aparecen junto a cada campo.
- Debajo de la vista previa: fecha y autor de la última modificación.
- **Probar impresión** abre el diálogo del navegador y solo imprime el documento. Desde ese diálogo también se puede guardar como PDF.

## Estilos de impresión (`frontend/css/print.css`)

Hoja reutilizable para las facturas internas y las comandas. Se carga después de `styles.css`. Respeta la CSP: no usa estilos ni scripts en línea, y la impresión se lanza con `window.print()` desde un archivo `.js`.

| Clase | Uso |
|---|---|
| `.documento` | Hoja del documento (A4 o carta). En pantalla, con borde; al imprimir, a página completa |
| `.documento-ticket` | Variante de 80 mm para impresoras de tickets (comandas). Usa la página con nombre `@page ticket` |
| `.documento-cabecera`, `.documento-emisor`, `.documento-meta`, `.documento-titulo` | Encabezado: datos del restaurante a la izquierda; número, fecha y mesa a la derecha |
| `.documento-tabla` (+ `.num`) | Líneas de productos; las cifras, alineadas a la derecha con dígitos tabulares |
| `.documento-totales` (`dl`) y `.documento-total` | Subtotal, impuestos y total |
| `.documento-nota`, `.documento-aviso`, `.documento-pie` | Nota secundaria, leyenda obligatoria y texto al pie |
| `.solo-pantalla` / `.solo-impresion` | Ocultar en papel o en pantalla |

Al imprimir se ocultan el menú lateral, la cabecera, los avisos, los modales y todo lo marcado con `.solo-pantalla`. Los contenedores con aspecto de tarjeta pierden el marco, y la línea de color del encabezado se conserva (`print-color-adjust: exact`).

## Pruebas

- `tests/integracion/configuracion.api.test.js`, con 10 pruebas:
  - valores iniciales para los dos roles;
  - 401 sin sesión, 403 para el Empleado y 403 desde otro origen;
  - guardado con RNC normalizado y autor;
  - vaciado de los campos opcionales y límites de 0 y 100;
  - 24 casos inválidos, campo por campo, que no cambian nada;
  - texto con HTML guardado tal cual;
  - CHECK de la base.
- `tests/e2e/configuracion.e2e.js`, con 14 pasos en Chrome:
  - carga, validación, guardado, vista previa, descartar, HTML como texto, impresión emulada y persistencia;
  - móvil, permisos del Empleado;
  - ausencia de errores de JavaScript y de infracciones de la CSP en las 9 páginas.

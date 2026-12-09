# Diseño visual de RESTORA

Rediseño completo de la interfaz (diciembre de 2026). Es un cambio **solo del frontend**:
no se modificaron endpoints, base de datos, reglas de negocio, autenticación ni permisos.
Todo se construye con HTML, CSS y JavaScript propios, sin frameworks y respetando la CSP
(`script-src 'self'; style-src 'self'`): no hay scripts ni estilos en línea ni recursos de
otros dominios.

## Identidad

| Elemento | Valor |
|---|---|
| Color de marca | Verde azulado: `--marca-900 #0b2b29` (barra lateral) a `--marca-600 #0f766e` (botón principal) y `--marca-500 #14b8a6` |
| Acento | Ámbar `#f59e0b` (avisos, reservas próximas, existencias bajas) |
| Estados | Verde = éxito o disponible · rojo = error u ocupada · ámbar = aviso o reservada · azul = información |
| Tipografía | Inter (variable, servida desde `frontend/fonts/`, licencia OFL incluida) |
| Radios | 8 px (controles), 12 px (tarjetas), 16 px (modales) |
| Iconos | Sprite SVG propio `frontend/img/iconos.svg` (trazo de 1,8 px). Se usan con `<svg><use href="img/iconos.svg#i-nombre"></use></svg>` o con `Restora.icono('nombre')` |
| Gráficos | Azul `#0f7ea6` (período actual) y naranja `#d9731f` (período anterior, línea discontinua): paleta comprobada para daltonismo |

Los valores viven como variables CSS en la sección **1. TOKENS** de `frontend/css/styles.css`.

## Estructura de `styles.css`

1. Tokens · 2. Base · 3. Layout (barra lateral, cabecera) · 4. Botones · 5. Formularios ·
6. Avisos, etiquetas y estados · 7. Modales · 8. Tarjetas, paneles y tablas · 9. Mesas ·
10. Reservas · 11. Pedidos · 12. Inventario · 13. Reportes · 14. Usuarios, Mi cuenta y
Configuración · 15. Login · 16. Responsive.

Los documentos imprimibles (facturas internas y comandas) tienen su propia hoja,
`frontend/css/print.css`; ver [configuracion.md](configuracion.md).

## Componentes

| Componente | Clases | Notas |
|---|---|---|
| Botones | `small-button` (principal), `secondary-button`, `edit-button`, `delete-button`, `boton-peligro`, `boton-compacto`, `btn-icono` | `Restora.boton(texto, clase, alHacerClic, atributos, icono)` añade el icono |
| Indicadores | `stat-card`, `stat-icono` (`azul`, `violeta`, `ambar`, `rojo`), `stat-destacada`, `medidor` | Dashboard e Inventario. La cifra ajusta su tamaño al ancho de la tarjeta (`container-type: inline-size` y `clamp(16px, 13.5cqi, 28px)`): un importe como RD$999,999.99 cabe sin recortarse, y en tarjetas anchas se mantienen los 28 px |
| Campos con unidad | `campo-sufijo` (por ejemplo, `%`) y `opcional` en la etiqueta | Configuración |
| Documentos | `documento`, `documento-ticket` y demás clases de `print.css` | Vista previa e impresión |
| Etiquetas | `tag tag-verde/ambar/rojo/azul/violeta/gris`, `reservation-status estado-*` | El estado siempre lleva texto, no solo color |
| Avisos | `.aviso[role=status]` = aviso flotante (toast) · `.aviso[role=alert]` = error en la página | El JS de cada módulo no cambia: solo el estilo |
| Estados vacíos y de carga | `estado-vacio`, `cargando`, `fila-vacia`, `lista-vacia` | `Restora.estadoLista(texto, { icono })` |
| Modales | `modal`, `modal-caja`, `modal-cabecera`, `modal-icono`, `modal-cerrar`, `modal-cuerpo`, `modal-pie`; tamaños `modal-estrecho`, `modal-ancho`, `modal-extra` | Ver abajo |
| Confirmaciones | Ventana `alertdialog` creada por `Restora.confirmar({...})` | Sustituye a `confirm()`; `Restora.ui.pedirTexto()` sustituye a `prompt()` |
| Barra de carga | `barra-carga` (arriba de la página) y `button[data-cargando]` | Automáticas mientras hay peticiones `fetch` en curso |

## Modales

- Cada formulario o detalle es un `.modal` con el **mismo id** que antes (`formularioMesa`,
  `detalleReserva`, `formularioPedido`...). El JS del módulo sigue abriéndolo y cerrándolo
  con la clase `hidden`; el CSS convierte ese cambio en un fundido con zoom.
- `frontend/js/ui.js` observa esos cambios y añade: fondo oscuro, bloqueo del desplazamiento,
  foco en el primer campo, Tab atrapado dentro, cierre con **Escape**, con la **X** o con un
  **clic en el fondo**, y devolución del foco al cerrar. Los modales se apilan (una
  confirmación encima de un formulario) y Escape cierra solo el superior.
- `data-cancelar="idBoton"` indica qué botón del módulo se pulsa al cerrar con X, Escape o
  fondo, para que el módulo limpie su estado igual que con "Cancelar".
- En pantallas de 640 px o menos se muestran como hoja inferior con el pie fijo.

## Páginas

| Página | Cambios principales |
|---|---|
| Login | Diseño dividido: panel de marca con las funciones del sistema y formulario con iconos, mostrar contraseña y error claro |
| Dashboard | Saludo con el nombre del usuario y la fecha; ventas de hoy destacadas; ocupación de mesas con medidor; actividad reciente como línea de tiempo; "Requiere atención"; accesos rápidos |
| Mesas | Filtros por segmentos con contadores (todas, disponibles, ocupadas, reservadas); tarjetas con número, estado físico, reservas de hoy y alertas; formulario en modal |
| Reservas | Tarjetas con bloque de fecha e iconos; formulario y detalle en modales; panel "por cerrar" |
| Pedidos | Tarjetas con progreso del pedido (4 pasos), total destacado y siguiente acción; formulario con tabla de líneas y total fijo en el pie |
| Inventario | Cuatro indicadores; tabla con inicial del producto, barra de nivel de existencias y acciones con iconos; categorías, producto, movimiento e historial en modales |
| Reportes | Misma funcionalidad y gráficos; integrado en el nuevo encabezado y estilo de tarjetas |
| Usuarios | Avatar con iniciales y correo, insignia de rol, indicador de estado de la cuenta; formularios en modales |
| Mi cuenta | Tarjeta de perfil (avatar, rol, duración de la sesión) y tarjeta de cambio de contraseña |
| Configuración (Fase 0 de la segunda etapa) | Tres tarjetas de formulario, vista previa del documento en vivo, barra de acciones con estado de los cambios y prueba de impresión. Solo Administrador; enlace con el icono `i-ajustes` en la sección Gestión del menú |

Los enlaces "Nuevo pedido" y "Nueva reserva" del dashboard abren directamente el formulario
(`pedidos.html?nuevo=1`, `reservas.html?nueva=1`).

## Responsive

- Hasta 1024 px: la barra lateral se oculta y se abre con el botón de menú (con capa oscura;
  se cierra al tocar fuera o con Escape).
- Hasta 640 px: indicadores en dos columnas, filtros y formularios en una columna, botones
  de la cabecera a todo el ancho, tablas con desplazamiento propio y modales como hoja inferior.
- Se respeta `prefers-reduced-motion` (sin animaciones).

## Accesibilidad

Etiquetas visibles en todos los campos, `aria-label` en los botones que solo tienen icono,
`role="status"` en los avisos y `role="alert"` en los errores, foco visible y estados que
nunca dependen solo del color (siempre llevan texto).

## Validación

- `npm test`: 199 pruebas; `npm run test:e2e`: 17 pasos en Chrome (actualizado para aceptar
  la ventana de confirmación propia en lugar de `confirm()`).
- Fase 0 de la segunda etapa:
  - `npm test`: 226 pruebas;
  - `npm run test:e2e`: 17 + 14 pasos. Configuración, tarjeta de ventas medida en 10 anchos de pantalla (de 1600 a 360 px), impresión emulada, y ni errores de JavaScript ni infracciones de la CSP en las 9 páginas.
- Recorrido en Chrome sin interfaz (base `restora_test`) por las 9 páginas en escritorio
  (1366 px) y móvil (390 px): modales (abrir, Escape, X, fondo, apilados), confirmaciones,
  creación y edición, permisos de Empleado, 3 gráficos de Chart.js, sin desplazamiento
  horizontal, sin violaciones de CSP y sin errores de JavaScript.

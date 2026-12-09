/* =========================================================
   RESTORA - JAVASCRIPT PRINCIPAL
========================================================= */


/* =========================================================
   MODULO DE MESAS
========================================================= */

const listaMesas = document.getElementById('listaMesas');

const btnNuevaMesa = document.getElementById('btnNuevaMesa');
const formularioMesa = document.getElementById('formularioMesa');
const formMesa = document.getElementById('formMesa');
const btnCancelarMesa = document.getElementById('btnCancelarMesa');

const numeroMesaInput = document.getElementById('numeroMesa');
const capacidadMesaInput = document.getElementById('capacidadMesa');
const estadoMesaInput = document.getElementById('estadoMesa');

let mesaEditandoId = null;


/* =========================================================
   TARJETA DE MESA
   Muestra por separado:
   - "Ahora": estado FÍSICO de la mesa (lo cambia el personal).
   - "Reservas de hoy": calculadas por el backend a partir de
     las reservas activas que aún no terminaron.
   Se construye con textContent: el nombre del cliente es texto
   escrito por usuarios y nunca se interpreta como HTML.
========================================================= */

function nodo(etiqueta, clase, texto) {
  const elemento = document.createElement(etiqueta);
  if (clase) elemento.className = clase;
  if (texto !== undefined) elemento.textContent = texto;
  return elemento;
}

const SITUACIONES_RESERVA = {
  en_curso: 'en curso',
  proxima: 'próxima',
  mas_tarde: ''
};

function textoAlertaMesa(alerta) {
  const quien = `${alerta.cliente} (${alerta.hora}–${alerta.hora_fin})`;

  if (alerta.tipo === 'en_curso') {
    return alerta.conflicto
      ? `Ocupada con reserva en curso de ${quien}. Verifique que sea ese cliente.`
      : `Reserva en curso de ${quien}. Guarde la mesa para ese cliente.`;
  }

  const cuando = alerta.minutos_para_inicio === 0 ? 'ahora' : `en ${alerta.minutos_para_inicio} min`;
  return alerta.conflicto
    ? `Conflicto: la mesa está ocupada y ${alerta.cliente} llega a las ${alerta.hora} (${cuando}).`
    : `Reserva ${cuando}: ${quien}. No asignar a clientes sin reserva.`;
}

function crearTarjetaMesa(mesa) {
  let claseEstado = '';
  if (mesa.estado === 'Disponible') claseEstado = 'available';
  if (mesa.estado === 'Ocupada') claseEstado = 'occupied';

  const tarjeta = nodo('div', `table-card ${claseEstado}`);
  if (mesa.alerta) tarjeta.classList.add('has-alert');

  tarjeta.appendChild(nodo('h3', '', `Mesa ${mesa.numero}`));
  tarjeta.appendChild(nodo('p', '', `Capacidad: ${mesa.capacidad} personas`));

  // Estado físico (el <span> conserva los colores existentes)
  const estadoFisico = nodo('div', 'mesa-estado-fisico');
  estadoFisico.appendChild(nodo('small', 'mesa-etiqueta', 'Ahora'));
  estadoFisico.appendChild(nodo('span', '', mesa.estado));
  tarjeta.appendChild(estadoFisico);

  // Reservas del día
  const reservas = Array.isArray(mesa.reservas_hoy) ? mesa.reservas_hoy : [];
  const bloque = nodo('div', 'mesa-reservas');
  bloque.appendChild(nodo('small', 'mesa-etiqueta', 'Reservas de hoy'));

  if (reservas.length === 0) {
    bloque.appendChild(nodo('div', 'mesa-sin-reservas', 'Sin reservas pendientes hoy'));
  } else {
    const lista = nodo('ul', 'mesa-lista-reservas');
    reservas.forEach(reserva => {
      const item = nodo('li', `situacion-${reserva.situacion}`);
      item.appendChild(nodo('strong', '', `${reserva.hora}–${reserva.hora_fin}`));
      item.appendChild(document.createTextNode(
        ` · ${reserva.cliente} · ${reserva.personas} pers. · ${reserva.estado}`
      ));
      const situacion = SITUACIONES_RESERVA[reserva.situacion];
      if (situacion) item.appendChild(nodo('em', 'mesa-situacion', ` (${situacion})`));
      lista.appendChild(item);
    });
    bloque.appendChild(lista);
  }
  tarjeta.appendChild(bloque);

  // Aviso de reserva en curso o próxima
  if (mesa.alerta) {
    const aviso = nodo('div', `mesa-alerta ${mesa.alerta.conflicto ? 'alerta-conflicto' : 'alerta-aviso'}`,
      textoAlertaMesa(mesa.alerta));
    aviso.setAttribute('role', 'status');
    tarjeta.appendChild(aviso);
  }

  // Acciones (mismos botones y atributos que antes)
  const acciones = nodo('div', 'table-actions');

  // Estado físico: cualquier usuario con sesión (PATCH /api/mesas/:id/estado)
  const nuevoEstado = mesa.estado === 'Ocupada' ? 'Disponible' : 'Ocupada';
  const btnEstado = nodo('button', 'small-button boton-compacto', mesa.estado === 'Ocupada' ? 'Marcar disponible' : 'Marcar ocupada');
  btnEstado.type = 'button';
  btnEstado.addEventListener('click', () => cambiarEstadoFisico(mesa, nuevoEstado, btnEstado));

  // Editar y eliminar: solo Administrador (el servidor también lo exige)
  const btnEditar = nodo('button', 'edit-button solo-admin', 'Editar');
  btnEditar.dataset.id = mesa.id;
  btnEditar.dataset.numero = mesa.numero;
  btnEditar.dataset.capacidad = mesa.capacidad;
  btnEditar.dataset.estado = mesa.estado;

  const btnEliminar = nodo('button', 'delete-button solo-admin', 'Eliminar');
  btnEliminar.dataset.id = mesa.id;
  btnEliminar.dataset.numero = mesa.numero;

  acciones.appendChild(btnEstado);
  acciones.appendChild(btnEditar);
  acciones.appendChild(btnEliminar);
  tarjeta.appendChild(acciones);

  return tarjeta;
}

async function cambiarEstadoFisico(mesa, estado, boton) {
  boton.disabled = true;
  try {
    const respuesta = await fetch(`/api/mesas/${mesa.id}/estado`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ estado })
    });
    const datos = await respuesta.json().catch(() => ({}));
    if (!respuesta.ok) alert(datos.mensaje || 'No se pudo cambiar el estado de la mesa');
    await cargarMesas();
  } catch (error) {
    alert('No se pudo conectar con el servidor');
    boton.disabled = false;
  }
}


/* =========================================================
   CARGAR MESAS
========================================================= */

async function cargarMesas() {
  if (!listaMesas) return;

  try {

    const respuesta = await fetch(
      '/api/mesas'
    );

    if (!respuesta.ok) {
      throw new Error(
        'No se pudieron obtener las mesas'
      );
    }

    const mesas = await respuesta.json();

    listaMesas.innerHTML = '';

    if (mesas.length === 0) {
      listaMesas.innerHTML =
        '<p>No existen mesas registradas.</p>';

      return;
    }


    mesas.forEach(mesa => {
      listaMesas.appendChild(crearTarjetaMesa(mesa));
    });


    activarBotonesEditar();
    activarBotonesEliminar();


  } catch (error) {

    listaMesas.innerHTML = `
      <p>
        No fue posible cargar las mesas.
      </p>
    `;

    console.error(error);

  }
}


/* =========================================================
   MOSTRAR FORMULARIO NUEVA MESA
========================================================= */

if (
  btnNuevaMesa &&
  formularioMesa
) {

  btnNuevaMesa.addEventListener(
    'click',
    () => {

      mesaEditandoId = null;

      formMesa.reset();

      formularioMesa.classList.remove(
        'hidden'
      );

    }
  );
}


/* =========================================================
   CANCELAR FORMULARIO MESA
========================================================= */

if (
  btnCancelarMesa &&
  formularioMesa
) {

  btnCancelarMesa.addEventListener(
    'click',
    () => {

      mesaEditandoId = null;

      formMesa.reset();

      formularioMesa.classList.add(
        'hidden'
      );

    }
  );
}


/* =========================================================
   CREAR O ACTUALIZAR MESA
========================================================= */

if (formMesa) {

  formMesa.addEventListener(
    'submit',
    async (e) => {

      e.preventDefault();


      const numero =
        parseInt(numeroMesaInput.value);

      const capacidad =
        parseInt(capacidadMesaInput.value);

      const estado =
        estadoMesaInput.value;


      const datosMesa = {
        numero,
        capacidad,
        estado
      };


      try {

        let url =
          '/api/mesas';

        let metodo = 'POST';


        if (mesaEditandoId !== null) {

          url =
            `/api/mesas/${mesaEditandoId}`;

          metodo = 'PUT';

        }


        const respuesta =
          await fetch(
            url,
            {
              method: metodo,

              headers: {
                'Content-Type':
                  'application/json'
              },

              body:
                JSON.stringify(
                  datosMesa
                )
            }
          );


        const resultado =
          await respuesta.json();


        if (!respuesta.ok) {

          alert(
            resultado.mensaje ||
            'No se pudo guardar la mesa'
          );

          return;
        }


        if (mesaEditandoId !== null) {

          alert(
            'Mesa actualizada correctamente'
          );

        } else {

          alert(
            'Mesa creada correctamente'
          );

        }


        mesaEditandoId = null;

        formMesa.reset();

        formularioMesa.classList.add(
          'hidden'
        );


        await cargarMesas();


      } catch (error) {

        console.error(error);

        alert(
          'Error al conectar con el servidor'
        );

      }

    }
  );
}


/* =========================================================
   EDITAR MESA
========================================================= */

function activarBotonesEditar() {

  const botonesEditar =
    document.querySelectorAll(
      '.edit-button'
    );


  botonesEditar.forEach(
    boton => {

      boton.addEventListener(
        'click',
        () => {

          mesaEditandoId =
            boton.dataset.id;


          numeroMesaInput.value =
            boton.dataset.numero;

          capacidadMesaInput.value =
            boton.dataset.capacidad;

          estadoMesaInput.value =
            boton.dataset.estado;


          formularioMesa.classList.remove(
            'hidden'
          );


          window.scrollTo({
            top: 0,
            behavior: 'smooth'
          });

        }
      );

    }
  );
}


/* =========================================================
   ELIMINAR MESA
========================================================= */

function activarBotonesEliminar() {

  const botonesEliminar =
    document.querySelectorAll(
      '.delete-button'
    );


  botonesEliminar.forEach(
    boton => {

      boton.addEventListener(
        'click',
        async () => {

          const id =
            boton.dataset.id;

          const numero =
            boton.dataset.numero;


          const confirmar =
            confirm(
              `¿Deseas eliminar la Mesa ${numero}?`
            );


          if (!confirmar) {
            return;
          }


          try {

            const respuesta =
              await fetch(
                `/api/mesas/${id}`,
                {
                  method: 'DELETE'
                }
              );


            const resultado =
              await respuesta.json();


            if (!respuesta.ok) {

              alert(
                resultado.mensaje ||
                'No se pudo eliminar la mesa'
              );

              return;
            }


            alert(
              'Mesa eliminada correctamente'
            );


            await cargarMesas();


          } catch (error) {

            console.error(error);

            alert(
              'Error al conectar con el servidor'
            );

          }

        }
      );

    }
  );
}


/* =========================================================
   INICIAR MODULO MESAS
========================================================= */

if (listaMesas) {
  cargarMesas();

  // Las alertas dependen de la hora: refrescar cada minuto
  setInterval(cargarMesas, 60000);
}

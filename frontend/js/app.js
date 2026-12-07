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
   CARGAR MESAS
========================================================= */

async function cargarMesas() {
  if (!listaMesas) return;

  try {

    const respuesta = await fetch(
      'http://localhost:3000/api/mesas'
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

      const tarjeta =
        document.createElement('div');

      let claseEstado = '';

      if (mesa.estado === 'Disponible') {
        claseEstado = 'available';
      }

      if (mesa.estado === 'Ocupada') {
        claseEstado = 'occupied';
      }

      if (mesa.estado === 'Reservada') {
        claseEstado = 'reserved';
      }


      tarjeta.className =
        `table-card ${claseEstado}`;


      tarjeta.innerHTML = `

        <h3>
          Mesa ${mesa.numero}
        </h3>

        <p>
          Capacidad:
          ${mesa.capacidad} personas
        </p>

        <span>
          ${mesa.estado}
        </span>


        <div class="table-actions">

          <button
            class="edit-button"
            data-id="${mesa.id}"
            data-numero="${mesa.numero}"
            data-capacidad="${mesa.capacidad}"
            data-estado="${mesa.estado}"
          >
            Editar
          </button>


          <button
            class="delete-button"
            data-id="${mesa.id}"
            data-numero="${mesa.numero}"
          >
            Eliminar
          </button>

        </div>

      `;


      listaMesas.appendChild(tarjeta);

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
          'http://localhost:3000/api/mesas';

        let metodo = 'POST';


        if (mesaEditandoId !== null) {

          url =
            `http://localhost:3000/api/mesas/${mesaEditandoId}`;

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
                `http://localhost:3000/api/mesas/${id}`,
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
}

/**
 * Quién es el usuario, leído de la sesión guardada en el dispositivo.
 *
 * POR QUÉ NO `auth.getUser()`. `getUser()` pregunta al servidor de Auth en
 * CADA llamada (`GET /auth/v1/user`). Cada pantalla y cada servicio lo usaban
 * sólo para sacar `user.id`, y el 2026-12-01 eso era el 14 % de todas las
 * peticiones a Supabase (319 de 2 220 en un día; hasta 38 por minuto de una
 * sola persona, porque el hilo de un desafío lo pedía de nuevo en cada sondeo
 * de 15 s). Con 100 personas a la vez son decenas de peticiones por segundo
 * que no aportan nada.
 *
 * LA SEGURIDAD NO CAMBIA. El id sirve para pintar y para filtrar; quien
 * decide qué se puede leer o escribir es la RLS, que valida el JWT en el
 * servidor en cada consulta. Un id falso en el cliente sólo consigue
 * respuestas vacías o rechazos.
 *
 * `getSession()` lee el almacenamiento local y sólo sale a la red si el token
 * venció y hay que renovarlo. Si la renovación falla, la sesión vuelve vacía,
 * igual que antes con `getUser()`.
 *
 * Devuelve la MISMA forma que `getUser()` —`{ data: { user }, error }`— para
 * que quien desestructura `{ data: { user } }` no tenga que cambiar, y nunca
 * lanza: un almacén local que falla es «sin sesión».
 *
 * Pura a propósito, con `getSession` inyectado: así se prueba en Node sin el
 * cliente de Supabase.
 */
export async function leerUsuarioDeSesion(getSession) {
  try {
    const respuesta = (await getSession()) || {};
    return {
      data: { user: respuesta.data?.session?.user ?? null },
      error: respuesta.error ?? null,
    };
  } catch (e) {
    return { data: { user: null }, error: e };
  }
}

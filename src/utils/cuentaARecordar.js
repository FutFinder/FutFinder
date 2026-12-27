/**
 * Qué hacer con la «cuenta guardada» del equipo al cerrar sesión, según el
 * usuario que devuelve el servidor.
 *
 * El atajo de Iniciar sesión sólo se escribía al entrar: tras cambiar el correo
 * seguía ofreciendo el antiguo, y con ése ya no se puede entrar. Con un cambio
 * pendiente de confirmar (`new_email`) no se sabe cuál va a servir: se olvida.
 * Sin respuesta del servidor no se toca.
 */
export function cuentaARecordar(user) {
  if (!user?.email) return {};
  if (user.new_email) return { olvidar: true };
  return { guardar: user.email };
}

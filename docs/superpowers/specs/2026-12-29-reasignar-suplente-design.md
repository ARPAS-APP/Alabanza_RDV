# Confirmar o reasignar, y eliminar el mes

## Qué pidió la usuaria
- Quien sirve ya no ve "No puedo" (ni "Por confirmar"): solo **Confirmar** o **Reasignar**.
- Al reasignar, la persona elige a su suplente y escribe el motivo; un administrador lo aprueba.
- Un botón para eliminar la planificación completa de un mes ya generado.

## Enfoques
1. **El suplente acepta y después aprueba un administrador (elegido).** Un paso más, pero solo se aprueban cambios seguros.
2. Aprobar primero y preguntar al suplente después: más rápido, pero puede haber que empezar de nuevo.

## Recorrido
`suplente` (espera al suplente) → `admin` (espera aprobación) → `aprobado` | `rechazado`.
También `no_acepto` (el suplente no acepta) y `cancelado` (quien pidió se arrepiente).
- Sin suplente disponible se envía directo a `admin`; el administrador elige a la persona al aprobar y ella queda "Sin responder".
- Mientras tanto el puesto sigue siendo de quien pidió el cambio.
- Al aprobar, el suplente toma el puesto (y la dirección si le tocaba). Si es voz, también sus canciones, con el
  tono guardado del suplente o, si no tiene, el original. Si ya había aceptado, queda confirmado.
- Una solicitud activa por puesto. No se puede pedir para un día que ya pasó.

## Decisiones propias
- Suplentes: aprobados, con acceso a Alabanza, que no sirven ese día, disponibles, y con ese instrumento en el perfil o que ya
  sirvieron en ese puesto. Primero los que menos sirven ese mes.
- El motivo (obligatorio, hasta 300 caracteres) lo ven solo quien lo escribió y los administradores.
  La tabla no se lee directo: todo pasa por funciones, y al suplente no se le manda el motivo.
- Avisos: push por `avisos-disc` (tipo nuevo `cambio_servicio`) y tarjetas dentro de la app.
- Lo que ya estaba en "No puede" o "Por confirmar" se sigue viendo, y el 🔄 del administrador sigue igual.
- La base no bloquea el estado `rechazado`: así la app publicada sigue funcionando hasta que se publique esta.

## También puede
Una persona puede cubrir más de un puesto (`profiles.tambien`): se marca en Mi perfil o en Equipo.
- Vale como suplente y en la propuesta del mes, pero nunca deja vacío su instrumento principal ese día.
- En las voces es respaldo: primero las voces de siempre; quien "también canta" entra si no alcanzan.
  Pedido de la usuaria: Osmar es voz de respaldo los miércoles (los domingos toca guitarra eléctrica).

## Eliminar el mes
Agenda → **🗑️ Eliminar mes** (solo administradores). Muestra qué hay y ofrece:
- **Todo:** los días con su equipo, canciones y chat.
- **Solo equipo y canciones:** los días quedan vacíos para volver a generar.
Los días que ya pasaron no se tocan salvo que se marque la casilla (son la base de las propuestas). Hay que escribir
el nombre del mes para confirmar. No se avisa al equipo. También se borra el borrador de propuesta de ese mes.

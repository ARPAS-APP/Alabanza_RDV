# Propuesta del mes: equipo y repertorio automáticos al generar el mes

Fecha: 2026-12-12 · Rama: `propuesta-mes` · App: Arpas (Alabanza RDV, Roca de Vida Panamá)

## Intención y por qué

Hoy "Generar mes" (`modalGenerarMes`, `js/app.js`) solo crea los días recurrentes. Armar el equipo y el
repertorio de cada día se hace a mano, día por día. Queremos que "Generar mes" también **proponga** el
equipo y las canciones de cada día aprendiendo de los últimos 3 meses, y que el administrador lo revise
antes de guardar.

Cada asignación nueva dispara una notificación push (`trg_push_asig` en `008_push_avisos.sql`). Por eso
**nada se guarda ni se avisa** hasta que el administrador toca "Confirmar y avisar al equipo" en una
pantalla nueva, "Propuesta del mes". La app está en uso real; todo se trabaja en la rama `propuesta-mes`
(GitHub Pages publica desde `main`).

## Objetivos

- Proponer, por cada día del mes, equipo (roles, personas, quién dirige) y repertorio (canciones, cantante,
  tono, backup) siguiendo las reglas de abajo.
- Pantalla de revisión donde se puede cambiar cualquier persona o canción antes de guardar.
- Al confirmar: guardar todo de una vez y mandar **un solo aviso por persona** con todos sus días.
- Que el reparto sea parejo y visible ("carga del mes").

## No objetivos

- No cambia cómo funcionan Reemplazo, la asignación manual ni el modo en vivo (salvo mostrar la marca backup).
- No se proponen días de tipos que no son recurrentes (Actividad especial, Ensayo).
- No se recalcula la propuesta en el servidor; Supabase solo guarda.

## Anti-objetivos (sería un fracaso aunque funcione)

- Que alguien reciba avisos de días que el administrador todavía no confirmó.
- Que se guarde la mitad del mes si algo falla.
- Proponer a alguien que marcó "No disponible", o a una persona en dos roles el mismo día.
- Que la propuesta pise un equipo o repertorio que el administrador ya armó a mano.
- Que la app deje de funcionar para quien todavía no ejecutó el script 024.

## Restricciones

- HTML/CSS/JS puro, sin compilación. Supabase con RLS. Los scripts SQL los ejecuta la administradora a mano
  en el SQL Editor; deben poder ejecutarse más de una vez sin borrar datos.
- Todo el código de la app va dentro de `js/app.js` (decisión de la usuaria, ver Enfoques).
- Regla del repo (`CONTEXTO.md`): agregar entrada al inicio de `js/novedades.js` y actualizar `js/guia.js`
  con la pantalla y los botones nuevos; subir la versión de `CACHE` en `sw.js`.
- El código de la Edge Function `push` no está en el repo; `avisos-disc` sí, y ya tiene `PUSH_SECRET` y la
  clave VAPID.
- Estilo: el de la app (`css/styles.css`): fondo negro, dorado `--acento`, `system-ui`, emojis como íconos,
  tabla como `table.plan`.

## Enfoques considerados

1. **Reglas en un archivo aparte `js/propuesta.js` + pantalla en `app.js`.** Permitía probar las reglas con
   datos de ejemplo. Costo: un archivo más en `sw.js`.
2. **Todo dentro de `js/app.js`.** Igual que Reemplazo; sin archivos nuevos. Las reglas quedan junto a la
   pantalla. **Elegido por la usuaria.**
3. **Que Supabase calcule la propuesta (SQL).** Descartado: cada ajuste exigiría ejecutar scripts y es
   difícil de revisar.

Dentro de `app.js`, las reglas se escriben como funciones puras (reciben datos, devuelven la propuesta, sin
tocar `sb` ni el DOM) en una sección propia `// PROPUESTA DEL MES`, para poder leerlas y ajustarlas en un
solo lugar.

## Flujo

1. Agenda → "Generar mes" (modal actual). Se agrega una casilla marcada por defecto: **"Proponer equipo y
   canciones"**. Si está desmarcada, todo funciona como hoy.
2. Al tocar "Generar", se crean los días como hoy (`setlists`, sin asignaciones: no hay avisos). Después,
   si la casilla está marcada, se calcula la propuesta y se abre la ruta `#/propuesta?mes=YYYY-MM`.
   *(Decisión de diseño)* La propuesta cubre **todos los días del mes de los tipos marcados**, los recién
   creados y los que ya existían (estos con la regla de "días que ya tienen equipo/repertorio"). Si el mes
   ya estaba generado y no se crea ningún día nuevo, no se corta con "Ese mes ya estaba generado": con la
   casilla marcada igual abre la propuesta.
3. La propuesta se guarda en el celular (`localStorage`, clave `arpas.propuesta.<YYYY-MM>`) para sobrevivir
   si se cierra la app. Al volver a `#/propuesta?mes=…` se retoma; "Descartar propuesta" la borra.
4. "Confirmar y avisar a N personas" guarda todo (ver Guardado) y lleva a `#/agenda?mes=…`.

## Reglas: equipo (modo "mixto")

Datos: los últimos 3 meses antes del mes propuesto (`setlists` con `asignaciones`, estado distinto de
`rechazado`), `indisponibilidad` del mes, perfiles aprobados con acceso a Alabanza (`aprobados()`).

- **Plantilla por tipo de día:** por cada `tipo_evento_id`, para cada rol, la cantidad más frecuente
  (moda; si empata, la mayor) en los días de ese tipo de los 3 meses. Ejemplo: Domingo = 3 Voz, 1 Piano,
  1 Bajo, 1 Batería. Si un tipo no tiene historia, no se propone equipo para ese tipo (queda vacío).
- **Candidatos por rol y tipo:** quienes sirvieron en ese rol en ese tipo de día en los 3 meses. Si no
  alcanzan, se completa con quien tenga ese instrumento en su perfil (`perfil.instrumento === rol`),
  marcado **nuevo en ese día**.
- **Elección:** se recorren los días en orden de fecha. Para cada puesto gana el candidato con menos días
  asignados en el mes que se arma; desempate: quien hace más tiempo que no sirve (considerando lo ya propuesto); luego nombre.
- **Ajuste pedido por la usuaria (2026-12-29):** la cantidad por rol sale del **mes anterior** (si ese tipo no
  tuvo equipo ese mes, de los 3 meses), y a igual carga va antes quien sirvió menos el mes anterior. Cada voz
  sirve **como máximo 3 días al mes** (`MAX_VOZ_MES`); si todas llegaron, el puesto queda "Falta". Una voz en
  su máximo solo toca un instrumento si no hay nadie más. Los instrumentistas no tienen máximo. Se reparten
  primero las voces de todo el mes y después los instrumentos; un instrumentista que no cantó el mes anterior
  solo entra de voz si no hay más voces.
- **Nunca:** alguien "No disponible" ese día (`indisponibilidad` que cubre la fecha); alguien ya puesto en
  otro rol ese mismo día. Si no queda nadie, el puesto queda **"Falta"** (vacío, en rojo).
- **Quién dirige:** una voz por día. Entre las voces del día, preferir a quienes dirigieron ese tipo en los
  3 meses; entre ellas, quien dirigió menos veces en el mes que se arma; desempate: hace más tiempo que no
  dirige. Si ninguna dirigió antes, la de menos días en el mes.
- **Días que ya tienen equipo** (por ejemplo, armados a mano antes de generar): se respetan las personas ya
  asignadas, cuentan para la carga del mes y la propuesta solo llena los puestos que faltan según la
  plantilla. Si ya hay quien dirige, no se cambia.

## Reglas: repertorio

Datos: `historial_canciones` (solo cuenta días pasados), `canciones` (con `ritmo`), `tonos_cantante`, los
`setlist_items` de los 3 meses (para saber qué cantó cada voz y la mezcla por tipo).

- **Cantidad por tipo:** la mediana de canciones por día de ese tipo en los 3 meses, sin pasar el máximo
  del tipo (`tipos_evento.max_canciones`, nuevo; miércoles 3, domingo 10). Si un tipo casi nunca tuvo
  canciones (mediana 0), no se le proponen.
- **Backup:** `tipos_evento.backups` (nuevo; domingo 2, miércoles 0). De la cantidad total, esas últimas son
  backup. Ejemplo domingo: 8 de repertorio + 2 backup = 10.
- **Mezcla rápidas/lentas:** la proporción histórica de ese tipo, aplicada al repertorio principal. Las
  backup son 1 ⚡ rápida y 1 🕊️ lenta (si hay 2). Canciones sin ritmo definido pueden llenar cualquier hueco
  después de agotar las que sí tienen ritmo.
- **Elegibles:** no cantadas en las últimas 4 semanas antes del día; no usadas en otro día del mismo mes
  (ni propuestas ni ya guardadas); medleys incluidos como cualquier canción.
- **Prioridad:** más días desde la última vez (nunca = muy alta) y menos veces en 90 días. Las nunca
  cantadas: **como máximo 1 por día**.
- **Quién canta:** las canciones del día se reparten parejo entre todas las voces del día (2 voces: mitad y
  mitad; 3: entre las 3). Cada voz se queda de preferencia con canciones que ya tiene en `tonos_cantante`
  o que ya cantó antes (`setlist_items.cantante_id`). Quien dirige abre la lista.
- **Tono:** el de `tonos_cantante` de esa voz para esa canción; si no hay, `canciones.tono_original` y la
  canción se marca **"sin tono guardado"**.
- **Orden:** rápidas primero, lentas después (como "⚡→🕊️ Ordenar por ritmo"); backup siempre al final.
- **Días que ya tienen repertorio:** no se tocan (no se proponen canciones para ese día), pero sus canciones
  cuentan para "no repetir en el mes".
- **Si cambia el equipo en la pantalla:** las canciones de la voz que sale pasan a la que entra, con el tono
  de la que entra (o tono original marcado). Si cambia quién dirige, no se reordena.

## Pantalla "Propuesta del mes" (diseño B aprobado)

Ruta `#/propuesta?mes=YYYY-MM`, solo admins. Encabezado "Propuesta de <mes>" y "N días · nada se ha
guardado todavía". Dos pestañas, con un contador de cosas por revisar (puestos "Falta", personas nuevas,
canciones sin tono):

- **👥 Equipo:** tabla del mes (estilo `table.plan`): filas = roles, columnas = días (emoji del tipo + día).
  👑 para quien dirige, borde punteado dorado para nuevo en ese día, "Falta" en rojo. Debajo, **Carga del
  mes**: una fila por persona con barras (una por día asignado) y "N días". Tocar una celda abre una hoja
  inferior "🎸 Bajo · domingo 3" con: actual; candidatos ordenados como en Reemplazo (primero quienes sirven
  ese tipo y menos días tienen) con botón "Poner"; quienes no están disponibles aparecen con el motivo y sin
  botón; "Dejar el puesto vacío". En la celda de Voz también se puede elegir quién dirige.
- **🎵 Repertorio:** por día, encabezado "⛪ Domingo 3 · 8 + 2 backup · Ana y Luis" y lista: ritmo, título,
  "hace X semanas / nunca se ha cantado" (o "<voz> no tiene tono guardado" en dorado), iniciales de quien
  canta y tono (borde punteado si no está guardado). Separador "🔁 Backup" antes de las backup. Tocar una
  canción permite: cambiarla (lista de elegibles con la misma prioridad), cambiar quién la canta, cambiar el
  tono, pasarla a/desde backup, quitarla; y "＋ Agregar canción" por día.
- **Barra fija abajo:** nota "🔔 Cada persona recibirá un solo aviso con todos sus días" (sin 024, el
  botón queda desactivado con el texto de "Sin 024", más abajo), botón dorado **"Confirmar y avisar a N personas"** y enlace
  "Descartar propuesta".

Referencia visual: `.superpowers/brainstorm/*/content/propuesta-b-v2.html` (boceto, no se sube al repo).

## Guardado y avisos (script `supabase/024_propuesta_mes.sql`)

- Columnas nuevas: `tipos_evento.max_canciones smallint` (default null = sin tope), `tipos_evento.backups
  smallint not null default 0`, `setlist_items.backup boolean not null default false`. El script pone
  domingo 10 / 2 y miércoles 3 / 0 en los tipos recurrentes existentes (por `dia_semana`).
- Función `confirmar_propuesta(p jsonb)` (security definer, solo `es_admin()`): en **una transacción**
  inserta las asignaciones (`estado = 'pendiente'`, `dirige`) y los `setlist_items` (`orden`, `cantante_id`,
  `tono`, `ritmo` null, `backup`) de todos los días. Antes de insertar hace
  `set_config('arpas.sin_push', '1', true)`; `avisar_push()` se modifica para no llamar a `llamar_push` en
  `asignaciones` cuando esa variable está puesta. Al final llama a `avisos-disc` con
  `{tipo: 'mes_alabanza', perfiles: [...], mes}` y la función manda a cada persona un aviso:
  "🎵 Te tocan N días en <mes> · confírmalos en Mis días" (url `#/mis`), respetando la preferencia
  `asignacion` y que la persona esté aprobada con acceso a Alabanza.
  *(Decisión de diseño)* "N días" cuenta solo las asignaciones que **este** Confirmar insertó; solo reciben
  aviso las personas con al menos una asignación nueva (quien ya fue asignado a mano ya recibió su aviso).
- *(Decisión de diseño)* **Propuesta vieja:** como la propuesta puede quedar días en el celular, la función
  vuelve a revisar el estado actual de cada día en el servidor antes de insertar y **omite** (sin fallar):
  las canciones de un día que ya tiene repertorio; un puesto cuyo rol ya tiene la cantidad de la
  propuesta; una persona que ya está ese día en otro rol o que ahora está "No disponible"; un día que ya no
  existe. Devuelve la lista de lo omitido y la pantalla la muestra después de confirmar ("3 cosas no se
  guardaron porque cambiaron: …").
- Solo `asignaciones` dispara push al insertar (los únicos triggers de push están en `008`: asignaciones,
  menciones, en_vivo, publicaciones; ningún otro script llama a `llamar_push`). Insertar `setlist_items`
  no avisa a nadie.
- `avisos-disc/index.ts`: nuevo caso `mes_alabanza` con una variante de `enviar` que filtra por módulo
  `alabanza` y preferencia `asignacion` (default true). Hay que volver a publicar la función.
- El trigger de historial de repertorio (013) seguirá registrando los inserts; es aceptable.
- **Sin 024** (detectado como los otros `st.faltaV*`; decidido por la usuaria): la propuesta se puede
  generar y revisar, pero **"Confirmar" queda bloqueado**. En su lugar, la barra muestra: "Para confirmar,
  ejecuta supabase/024_propuesta_mes.sql y vuelve a publicar avisos-disc". Nunca se guarda día por día
  desde el navegador. Sin 024, los máximos usan 3 (miércoles) y 10 (domingo) y backup 2 los domingos, por
  `dia_semana`, solo para calcular la propuesta. El resto de la app funciona igual que hoy.

## Cambios menores relacionados

- ⚙️ Tipos y horarios (`modalTipoForm`): campos "Máx. canciones" y "Backup".
- Repertorio del día: las canciones con `backup` se muestran al final bajo "🔁 Backup"; en el formulario de
  canción del día, casilla "Backup". El modo en vivo y el programa las muestran igual que hoy, con la marca.
- `js/novedades.js` (para admins) y `js/guia.js` actualizados; `sw.js` sube `CACHE`.

## Lo que queda al criterio de quien construye

- Estructura interna de las funciones puras y nombres; cómo se dibuja la hoja inferior (reusar `abrirModal`
  si encaja con el estilo).
- Desempates finos no especificados arriba.
- Textos de errores, siguiendo el tono de la app.

## Pruebas

- Funciones puras de la propuesta: probarlas con datos de ejemplo pegados en la consola del navegador o
  con un script temporal de Node que importe solo esa sección (sin subirlo). Casos: indisponible, doble
  rol, puesto sin candidatos, rotación de quién dirige, 2 y 3 voces, máximo 1 canción nueva por día,
  backup 1 rápida + 1 lenta, días ya armados respetados, no repetir en el mes.
- En la rama, con datos reales: generar un mes futuro y revisar la pantalla **sin confirmar**. Confirmar
  solo en un mes de prueba acordado con la administradora, porque confirmar sí avisa al equipo real.

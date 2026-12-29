# Contexto del proyecto · App Alabanza RDV

> Para retomar en una conversación nueva con Claude: pega este texto (o pide que lea `CONTEXTO.md` del repo `yanisgabriela5-cyber/Alabanza_RDV`) y di qué quieres hacer.

## Regla al publicar cambios
Cada vez que se agrega o cambia algo que las personas ven, se agrega **una entrada al inicio de `js/novedades.js`** con su guía corta (título, resumen, 3–5 pasos, `modulo`, `para` según el rol y, si aplica, `ir`). Al abrir la app, a cada persona le aparece una sola vez lo que le corresponde; después lo repasa en Mi perfil → "Novedades y guías" (`#/novedades`). Lo visto se guarda en el celular (`localStorage`, clave `arpas.novedades`) y solo se muestran sin pedirlo las de los últimos 90 días. Si se agrega un archivo JS nuevo, sumarlo a `SHELL` en `sw.js` y subir la versión de `CACHE`.

**Guía de la app (wiki):** `js/guia.js` describe cada pantalla y botón por módulo y rol (Mi perfil → "Guía de la app", `#/guia`, con buscador). Si se agrega, quita o renombra un botón o una pantalla, actualizar también `js/guia.js` en el mismo cambio.

**Discipulado en prueba:** `DISC_SOLO_PRUEBA = true` en `js/config.js`. Solo entran quienes tienen rol "Mentor (administra)" y sus discípulas directas (su mentor tiene rol pastor). Los demás ven "Discipulado · Próximamente" (pendiente de autorización del pastor), y el link general de registro también; el link de invitación de un mentor sí registra. Para abrirlo a todos: poner `false`.

## Qué es
App web instalable (PWA, funciona en iPhone y Android) para el **Ministerio de Alabanza de Roca de Vida Panamá** (~30 integrantes: cantores, coros, batería, piano, guitarras, bajo).
Costo: **$0** (GitHub Pages + plan gratis de Supabase).

## Dónde está todo
| Qué | Dónde |
|---|---|
| App publicada | https://yanisgabriela5-cyber.github.io/Alabanza_RDV/ |
| Código | https://github.com/yanisgabriela5-cyber/Alabanza_RDV (rama `main`, GitHub Pages desde `main` / root) |
| Backend | Supabase, organización "Ministerio de alabanza RDV", proyecto **Alabanza RDV** (ref `xkzdtxughatqjoumrfgi`, región us-west-2) |
| URL Supabase | https://xkzdtxughatqjoumrfgi.supabase.co |
| Publishable key | En `js/config.js` (es pública por diseño). **La secret key nunca va en el código ni en el chat.** |
| Primer admin | yanisgabriela12@gmail.com |

## Tecnología
- HTML/CSS/JS puro, sin compilación. Archivos: `index.html`, `programa.html`, `css/styles.css`, `js/app.js` (toda la app), `js/programa.js` (programa del día), `js/acordes.js` (transposición), `js/cifrado.js` (grilla de compases), `js/config.js` (claves públicas, instrumentos, roles), `sw.js` (offline y push, va en la raíz), `manifest.webmanifest`, `icons/` (logo Roca de Vida).
- Supabase: login con correo/contraseña, base de datos Postgres con seguridad RLS, almacenamiento de imágenes (bucket `media`, 10 MB) y tiempo real.
- Librería: `@supabase/supabase-js@2.45.4` desde jsDelivr.
- Tema oscuro, dorado como color de acento.

## Base de datos (scripts en `supabase/`, se ejecutan en SQL Editor)
1. `schema.sql` ✅ ejecutado: profiles, publicaciones, comentarios, reacciones, canciones, notas_cancion, tonos_cantante, setlists, setlist_items, bucket `media`.
2. `002_agenda.sql` ⏳ **confirmar si se ejecutó**: tipos_evento, asignaciones, en_vivo, columnas `tipo_evento_id` y `ensayo_fecha` en setlists, `setlist_id` y tipo `programa` en publicaciones.
3. `003_partituras.sql` ⏳ **confirmar si se ejecutó**: tabla partituras + bucket `partituras`.
4. `004_voz_dirige_chat.sql` ⏳ **confirmar si se ejecutó**: Voz unificada, marca Dirige, chat por evento, cifrado por canción.
5. `007_menciones_push.sql` ⏳ **confirmar si se ejecutó**: menciones en el chat, indisponibilidad por fechas, historial de canciones, metrónomo, suscripciones push.
6. `008_push_avisos.sql` ⏳ **confirmar si se ejecutó**: disparadores de push (requiere la Edge Function `push` y el secreto `PUSH_SECRET`).

7. `009_confirmaciones_recordatorios.sql` ⏳ **ejecutar**: estado Por confirmar, grupo @pendientes, recordatorio manual (`recordar_pendientes`) y automático (cron `recordar-confirmacion`, 9:00 am, a 7/3/1 días).

8. `010_reemplazos_calendario.sql` ⏳ **ejecutar**: aviso a @admins al marcar No puedo (trigger `avisar_rechazo`) y tokens de calendario (`calendario_tokens`, `mi_token_calendario`). Además publicar la Edge Function `calendario` (Verify JWT desactivado).

9. `011_chat_privado.sql` ⏳ **ejecutar**: mensajes privados 1 a 1 en el chat del día (`mensajes_evento.para_id`); los leen solo los dos y los admins.
10. `012_audio_referencia.sql` ⏳ **ejecutar**: audio de referencia por canción (columnas `audio_*` en canciones y bucket `audios`, 20 MB).
11. `013_historial_repertorio.sql` ⏳ **ejecutar**: historial de cambios del repertorio de cada día y función `restaurar_repertorio` (solo admins).
12. `014_notas_voz.sql` ⏳ **ejecutar**: notas de voz en el chat del día, general y privado (columnas `audio_*` en `mensajes_evento` y bucket `notas-voz`, 10 MB, máx 3 min por nota).

13. `015_modulos_discipulado.sql` ⏳ **ejecutar**: módulos (Alabanza / Discipulado), accesos por módulo (`modulos_acceso`, `guardar_accesos`), y todo Discipulado (`disc_*`). Los aprobados actuales quedan en Alabanza automáticamente. Después publicar de nuevo la Edge Function `calendario` (ahora incluye mentorías).

14. `016_disc_archivos_preguntas.sql` ⏳ **ejecutar** después de 015: fotos y PDFs en el muro de Discipulado (bucket `disc-archivos`, 10 MB), tipo Pregunta, mejor respuesta (`disc_marcar_mejor`) y preguntas anónimas (vistas `disc_muro` y `disc_comentarios_v` ocultan el autor; solo su mentor lo ve).

15. `017_disc_devocional_interactivo.sql` ⏳ **ejecutar**: comentarios en cada devocional (`disc_dev_comentarios`) y `disc_completaron` (quien administra ve quién lo hizo; un mentor, sus discípulos; nunca el texto privado).

16. `018_disc_notificaciones.sql` ✅ después de publicar la Edge Function **`avisos-disc`** (Verify JWT desactivado; usa los secretos `PUSH_SECRET` y `VAPID_PRIVATE_KEY` de la función `push`). Disparadores en mentorías, comentarios, publicaciones y solicitudes, y tareas programadas: devocional 7:00 a.m., racha 8:00 p.m., mentoría 2 h antes.
17. `019_disc_invitaciones_mentor.sql` ⏳ **ejecutar** y volver a publicar la Edge Function **`avisos-disc`**. Cada mentor tiene su link (`#/registro?m=discipulado&mentor=<id>`) y aprueba a quienes se registran con él (solo como discípulos suyos, solo Discipulado). "No es mi discípulo" pasa la solicitud a quien administra. Quien administra recibe aviso de cada aprobación y ve en Inicio "Discipulado en números" (total, activos 7 y 30 días, mentores, discípulos, nuevos, aprobados por mentores).
- `022_push_varias_cuentas.sql` ⏳ **ejecutar**. Varias cuentas en el mismo teléfono (familia): un celular puede tener avisos de varias cuentas (índice único por perfil + endpoint). El cambio de cuenta está en `js/cuentas.js`: guarda en `localStorage` (`arpas.cuentas`) el refresh token de cada cuenta y cambia con `refreshSession`, sin cerrar la otra sesión. "Cerrar sesión" cierra y quita solo la cuenta actual (`cerrarSesion()`: cada paso con tiempo máximo y limpieza local garantizada). Cuentas **protegidas** (🔒): no se guarda su token y piden contraseña para volver; obligatorio para mentores y administradores, opcional para el resto en Mi perfil.
- `023_disc_servicio.sql` ⏳ **ejecutar** y volver a publicar **`avisos-disc`**. Ficha de servicio de Discipulado (`#/d/servicio`): ministerios, sirve/líder, cuántas personas discipula y comentario; cada cambio queda en `disc_servicio_hist` (bitácora). El mentor (o quien administra, a todos) pide actualizarla con `disc_encuestas` → aviso al celular y tarjeta en Inicio. Lo ven la persona, su mentor y quien administra.
- `024_propuesta_mes.sql` ⏳ **ejecutar** y volver a publicar **`avisos-disc`**: máximo de canciones y backups por tipo de día, marca Backup en el repertorio y `confirmar_propuesta` (guarda la propuesta del mes y manda un solo aviso por persona).

No existen 005 ni 006. Todos se pueden volver a ejecutar sin borrar datos.

## Permisos
- **Registro abierto, con aprobación:** quien se registra queda *pendiente* hasta que un admin lo aprueba en la pestaña **Equipo** (o un pastor de Discipulado en Discipulado → Gestionar → Personas). Al aprobar se elige el módulo: Alabanza, Discipulado (discípulo, mentor o pastor, y su mentor) o ambos.
- **Módulos:** `es_aprobado()` = aprobado **y** con acceso a Alabanza. Quien solo está en Discipulado no ve nada de Alabanza, y al revés. El admin de Alabanza no ve Discipulado si no tiene ese módulo.
- **Link de invitación a Discipulado:** `…/#/registro?m=discipulado`.
- **Miembros:** ven todo; comentan y reaccionan; editan notas por instrumento; guardan su propio tono; confirman si pueden servir.
- **Admins:** publican en el muro; gestionan canciones, agenda, equipo del día, tipos y horarios; aprueban usuarios; controlan el modo en vivo.
- Para crear un admin desde SQL:
  ```sql
  update public.profiles set rol='admin', estado='aprobado' where email='correo';
  ```

## Funciones actuales
1. **Muro:** comunicados, frases, imágenes y videos de YouTube o Drive. Publicaciones fijadas, comentarios y reacciones en tiempo real. Banners de "Te toca servir" y "En vivo ahora". Tarjeta "Programa" con el resumen de un día.
2. **Canciones:** vista 📝 Letra / 🎼 Cifrado (grilla de compases estilo iReal: secciones A/B/C, 4 compases por fila, se transpone). Si la canción no tiene cifrado guardado se genera automático desde la letra (1 acorde = 1 compás) y el admin lo ajusta con ✏️ (sintaxis `*A Verso` / `| C#m | B/D# | E |`, `%` repite). Letra con acordes (`[G]letra` o acordes sobre la línea), transposición, cifrado americano o latino, tamaño de letra, notas por instrumento y tono guardado por cantante. **Diagramas de acordes** (`js/diagramas.js`): tocar un acorde en la letra o el cifrado abre cómo se hace en guitarra (formas abiertas conocidas + búsqueda de posiciones tocables) y en piano (notas desde la fórmula), con sonido; los acordes tocables llevan `class="ac" data-ac="<acorde americano transpuesto>"`.
3. **Agenda:**
   - Calendario mensual con tipos de día:
     - 📖 Estudio bíblico: miércoles 8:00 pm, ensayo 6:30 pm.
     - ⛪ Servicio dominical: domingo 10:30 am. El día de ensayo lo define el admin.
     - ⭐ Actividad especial.
     - 🎹 Ensayo.
   - **Generar mes:** crea automáticamente los días recurrentes.
   - **Planificación:** tabla del mes por rol, con conteo de participación.
   - **Equipo del día:** cantores (rol único **Voz**, con marca 👑 **Dirige** por día) e instrumentistas; cada uno marca ✅ Confirmar o 🔄 Reasignar (suplente + motivo → el suplente acepta → un admin aprueba; tabla `cambios_servicio`, 025; es un intercambio de días, 027). Cada voz valida o cambia solo sus canciones y pide nuevas con enlace de YouTube (`repertorio_validado`, `peticiones_cancion`, 026). El admin ve el resumen y envía recordatorios 🔔 (manuales o automáticos).
   - **Chat del día:** conversación en tiempo real dentro de cada evento, con pestañas de mensajes privados 1 a 1 (＋ Privado) con el equipo del día.
   - **Publicar en el muro** y **compartir por WhatsApp.**
4. **Modo en vivo:** un admin inicia desde el día y, al cambiar de canción, a todos les cambia la pantalla en el tono asignado. Cada uno ve arriba la nota general y la de su instrumento. Se puede pasar a modo "Libre".
5. **Editor de acordes:** botonera con los acordes del tono y modo "Tocar acordes" (tocar palabra → tocar acorde), sin escribir corchetes.
6. **Partituras:** fotos/PDF/links por canción e instrumento (pensado para batería); filtro "Con partitura"; botón "Ver mi partitura" en la canción y en vivo.
7. **Sin internet:** copia local de todo lo consultado + botón "Descargar para usar sin internet" en Mi perfil. Sin señal solo lectura.
8. **Mis días:** pestaña con los días de cada uno, su rol, confirmación, repertorio con indicadores (nota, partitura, BPM), ▶ Preparar y guardar sin internet.
9. **Cifrado iReal:** símbolos { } [ ] Z N1 N2 S Q f % x r n <texto> T34; importar links irealb:// (`js/cifrado.js` → `leerIreal`); borrador desde audio (`js/audio-cifrado.js`, se procesa en el celular).
10. **Equipo:** integrantes por instrumento; aprobar, nombrar admin, desactivar.

## Módulo Discipulado (`js/discipulado.js`, rutas `#/d/...`, paleta tierra en `body.mod-disc`)
- **Inicio:** racha, semana, devocional de hoy, próxima mentoría, reto activo; tarjetas de mentor y pastor.
- **Devocional:** uno por fecha (lo publica el pastor). Respuesta con 4 niveles: Solo yo / Mi mentor / Mi grupo / Comunidad. Racha = devocionales publicados seguidos respondidos (`disc_racha`).
- **Muro:** reflexión, testimonio, petición de oración, versículo, anuncio, logro. Visibilidad Comunidad / Mi grupo / Solo mi mentor. Reacciones 🙏 Orando y 🙌 Amén, comentarios.
- **Retos:** el pastor los crea (días y nivel); cada uno marca "Cumplí hoy". Ruta de crecimiento Raíz → Tallo → Rama → Fruto; el mentor sube el nivel. Insignias calculadas.
- **Mentorías:** el mentor agenda (con una persona o todo el grupo); el discípulo propone y el mentor acepta. Confirmar / No puedo. Van al calendario del celular.
- **Panel del mentor:** racha, último devocional, próxima mentoría, alertas; ficha del discípulo con lo que compartió y **notas privadas que solo lee el mentor que las escribió** (ni pastor ni admin).
- **Gestionar (pastor):** devocionales por fecha, retos, personas y accesos.
- **Biblia** (`js/biblia.js`, `biblia/`): RV1909, BES, VBL y PDT (uso libre), lector por capítulo, versión preferida, compartir versículos. Las citas tipo "Juan 15:5" en muro, comentarios y devocionales se vuelven enlaces; RVR1960/NVI/NTV/LBLA/DHH se abren en Bible Gateway. Si el devocional solo tiene la cita, el texto sale de la Biblia.
- **Devocional interactivo:** quien administra ve en el propio devocional el panel ✅ "X de Y lo completaron" (quién sí y quién falta) y el botón ✎ Editar; todos pueden comentar. La respuesta viene por defecto en Comunidad.
- **Muro:** fotos (se comprimen) y PDFs, hasta 6 por publicación; preguntas con respuesta marcada y opción anónima.
- **Notificaciones de Discipulado:** función `avisos-disc`; cada persona las elige en Mi perfil (claves `d_*` en `profiles.notif`).

## Pendientes / próximos pasos
- [ ] Confirmar que se ejecutaron los scripts 002, 003, 004, 007 y 008, y ejecutar 009.
- [ ] Subir al repo el código de la Edge Function `push` (sin secretos) para no depender solo de Supabase.
- [ ] Desactivar "Confirm email" en Supabase (Authentication → Sign In / Providers → Email) por el límite de correos.
- [ ] Configurar en Supabase → Authentication → URL Configuration: Site URL y Redirect URL = `https://yanisgabriela5-cyber.github.io/Alabanza_RDV/`
- [ ] Definir el día y la hora de ensayo del Servicio dominical en ⚙️ Tipos y horarios.
- [ ] Rotar la secret key de Supabase (quedó expuesta en el chat original).
- [ ] Probar el modo en vivo con dos celulares en un ensayo real.
- [ ] Invitar al equipo (mensaje de WhatsApp con el link e instrucciones para instalar).

## Instrumentos
Voz, Piano / Teclado, Guitarra acústica, Guitarra eléctrica, Bajo, Batería, Percusión menor, Otro. ("Voz principal" y "Coros" se unificaron en "Voz".)

## En progreso (base de datos lista, confirmar en la app)
- Notificaciones push.
- Menciones en el chat del día (@persona, @todos, @voces, @musicos, @admins).
- Indisponibilidad por fechas.
- Historial de canciones y metrónomo.

## Ideas no implementadas aún
- (El audio de referencia ya está: reproductor con cambio de tono y tempo en BPM.)

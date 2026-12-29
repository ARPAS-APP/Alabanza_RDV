# Propuesta del mes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** "Generar mes" propone equipo y repertorio de cada día en una pantalla de revisión, y al confirmar guarda todo en una transacción con un solo aviso por persona.

**Architecture:** Reglas como funciones puras en una sección delimitada de `js/app.js` (probadas con Node extrayendo esa sección); la vista `#/propuesta` en `js/app.js`; guardado atómico con la función SQL `confirmar_propuesta` (script 024) que silencia el aviso por fila y llama a `avisos-disc` para el aviso agrupado.

**Tech Stack:** JS puro (módulos ES, sin compilación), Supabase (Postgres + RLS + Edge Functions en Deno), Node 26 solo para pruebas locales (`node --test`).

**Spec:** `docs/superpowers/specs/2026-12-12-propuesta-del-mes-design.md`

## Global Constraints

- Todo el código de la app va en `js/app.js` (decisión de la usuaria). No crear `js/propuesta.js`.
- Sin compilación ni dependencias nuevas. Pruebas: `tests/propuesta.test.mjs` con `node --test`, sin paquetes npm.
- Scripts SQL re-ejecutables sin borrar datos (`if not exists`, `create or replace`, `drop … if exists`).
- Ningún aviso a nadie antes de tocar "Confirmar y avisar a N personas". Generar días (`setlists`) sí ocurre antes (no avisa).
- Sin 024 (`st.faltaV24`): "Confirmar" desactivado con el texto "Para confirmar, ejecuta supabase/024_propuesta_mes.sql y vuelve a publicar avisos-disc". Nunca guardar día por día.
- Valores fijos: historia = 3 meses antes del mes propuesto; canción no elegible si se cantó en las últimas 4 semanas (28 días) antes del día; máximo 1 canción nunca cantada por día; backups = 1 ⚡ + 1 🕊️ (si son 2); sin 024: máximo 3 canciones si `dia_semana === 3`, 10 si `dia_semana === 0`, backups 2 si `dia_semana === 0`, si no 0.
- Clave de localStorage: `arpas.propuesta.<YYYY-MM>`.
- Textos en español, tono de la app, sentence case. Estilo de `css/styles.css` (variables `--acento`, `--card`, `table.plan`, emojis como íconos).
- Fechas: el día de un `setlist` es `claveDia(new Date(fecha))` en hora local (Panamá). Nunca `fecha.slice(0, 10)` (la hora UTC cambia el día de los miércoles 8 pm).
- Regla del repo: entrada nueva al inicio de `js/novedades.js`, sección en `js/guia.js`, subir `CACHE` en `sw.js` (`alabanza-v58` → `alabanza-v59`).
- `main` no se toca; todo en la rama `propuesta-mes`.

## Review Focus

- **Día cerca de medianoche UTC:** un miércoles 20:00 hora de Panamá debe tomarse como miércoles para indisponibilidad, carga y "últimas 4 semanas". Prueba en Task 2 (`dia de 20:00 cuenta como su fecha local`).
- **Pocas canciones elegibles:** si el catálogo elegible no alcanza la cantidad, se proponen menos sin repetir y sin romper. Prueba en Task 3 (`catálogo corto: menos canciones, sin repetir`).
- **Una sola voz o ninguna:** con 1 voz dirige ella y canta todo; con 0 voces las canciones quedan sin cantante (`cantante_id: null`). Prueba en Task 3.
- **Tipo sin historia:** primer mes de un tipo nuevo → equipo vacío y sin canciones, sin errores. Prueba en Task 2 y Task 3.
- **Propuesta guardada que quedó vieja en el celular:** perfiles o canciones que ya no existen se descartan al cargarla; el servidor omite lo que cambió. Prueba en Task 4 (`limpiarPropuesta` descarta ids desconocidos) y revisión manual del RPC en Task 1.

---

### Task 1: Script 024 y aviso agrupado en avisos-disc

**Files:**
- Create: `supabase/024_propuesta_mes.sql`
- Modify: `supabase/functions/avisos-disc/index.ts`
- Modify: `CONTEXTO.md` (lista de scripts)

**Interfaces:**
- Produces: columnas `tipos_evento.max_canciones smallint null`, `tipos_evento.backups smallint not null default 0`, `setlist_items.backup boolean not null default false`; RPC `confirmar_propuesta(p jsonb) returns jsonb`.
- Payload `p`: `{ mes: 'YYYY-MM', dias: [{ setlist_id, asignaciones: [{ perfil_id, rol, dirige }], items: [{ cancion_id, cantante_id, tono, backup, orden }] }] }`.
- Respuesta: `{ asignadas: int, canciones: int, avisados: int, omitidos: [{ setlist_id, que: 'dia'|'repertorio'|'puesto'|'persona', detalle: text }] }`.
- Llamada a la función: POST `…/functions/v1/avisos-disc` con `{ tipo: 'mes_alabanza', mes, conteos: { <perfil_id>: <n días nuevos> } }`, mismo header `x-push-secret` que `llamar_push`.

- [ ] **Step 1: Escribir `024_propuesta_mes.sql`**
  - Columnas nuevas (`add column if not exists`). Valores iniciales solo si están en null/0: `update tipos_evento set max_canciones = 10, backups = 2 where recurrente and dia_semana = 0 and max_canciones is null;` y `max_canciones = 3 … dia_semana = 3`.
  - `create or replace function public.avisar_push()`: igual que en 008, pero `if tg_table_name = 'asignaciones' and coalesce(current_setting('arpas.sin_push', true), '') = '1' then return new; end if;` antes de `llamar_push`.
  - `confirmar_propuesta(p jsonb)`: `security definer`, `set search_path = public, extensions`; si `not es_admin()` → `raise exception 'Solo administradores'`. `perform set_config('arpas.sin_push', '1', true)`. Por cada día del payload: si el `setlist` no existe → omitido `dia`. Repertorio: si el día ya tiene `setlist_items` → omitido `repertorio`; si no, insertar todos sus items. Asignaciones: por cada una, omitir (`persona`) si esa persona ya está asignada ese día (cualquier rol) o tiene `indisponibilidad` que cubre `(s.fecha at time zone 'America/Panama')::date`; omitir (`puesto`) si el rol ya tiene en ese día tantas filas no rechazadas como filas de ese rol trae el payload para ese día; si no, insertar con `estado = 'pendiente'`. Contar días nuevos por persona en un `jsonb`. Al final, si hay conteos, `perform net.http_post(url := 'https://xkzdtxughatqjoumrfgi.supabase.co/functions/v1/avisos-disc', headers := <igual que llamar_push>, body := jsonb_build_object('tipo','mes_alabanza','mes',p->>'mes','conteos',conteos))`. Devolver el `jsonb` de la interfaz (`avisados` = número de personas en conteos).
  - `revoke all … from public, anon; grant execute … to authenticated;`
  - Encabezado como los otros scripts: qué hace, que requiere 008 y 018, y que después hay que volver a publicar `avisos-disc`.

- [ ] **Step 2: Agregar caso `mes_alabanza` en `avisos-disc/index.ts`**
  - `async function mesAlabanza(mes: string, conteos: Record<string, number>)`: carga `profiles (id, notif, estado)` y `modulos_acceso` con `modulo = 'alabanza'` de esos ids; si la tabla `modulos_acceso` da error (sin 015), tratar a todos como con acceso. Envía a quienes están `aprobado`, con acceso y `(notif ?? {}).asignacion ?? true`. Aviso: `{ title: '🎵 Te tocan ' + n + (n === 1 ? ' día' : ' días') + ' en ' + nombreMes, body: 'Entra a Mis días y confirma si puedes servir.', url: '#/mis', tag: 'mes-' + mes }`, `nombreMes` = mes en español (`es-PA`, `{ month: 'long' }`, zona `TZ`). Un envío por persona (cuerpo distinto), reutilizando la lógica de suscripciones de `enviar` (extraer la parte de envío a `enviarA(ids, aviso)` y que `enviar` la use, sin cambiar su comportamiento).
  - `case 'mes_alabanza': n = await mesAlabanza(b.mes, b.conteos ?? {}); break;`

- [ ] **Step 3: Revisar el SQL a mano contra los anti-objetivos**
  Leer el script y confirmar: todo dentro de una función (una transacción); `set_config(..., true)` es local a la transacción; ninguna rama inserta asignaciones sin pasar por las comprobaciones; el trigger de 013 no se toca. No hay forma de ejecutarlo aquí: lo ejecuta la usuaria.

- [ ] **Step 4: Anotar en `CONTEXTO.md`** una línea en la lista de scripts: "`024_propuesta_mes.sql` ⏳ **ejecutar** y volver a publicar **`avisos-disc`**: máximo de canciones y backups por tipo de día, marca Backup en el repertorio y `confirmar_propuesta` (guarda la propuesta del mes y manda un solo aviso por persona)."

- [ ] **Step 5: Commit**
```bash
git add supabase/024_propuesta_mes.sql supabase/functions/avisos-disc/index.ts CONTEXTO.md
git commit -m "024: confirmar_propuesta y aviso agrupado del mes"
```

### Task 2: Reglas puras del equipo + arnés de pruebas

**Files:**
- Modify: `js/app.js` (nueva sección justo antes de `// ---------- modal: generar mes ----------`)
- Create: `tests/propuesta.test.mjs`

**Interfaces:**
- La sección va entre las líneas exactas `// >>> PROPUESTA (funciones puras)` y `// <<< PROPUESTA`. No usa nada de fuera de la sección (ni `st`, `sb`, `claveDia`, DOM): define su propio `diaLocal(iso)` = `YYYY-MM-DD` en hora local. Termina con `const PROP = { diaLocal, plantillaEquipo, proponerEquipo, proponerRepertorio, reasignarCanciones, limpiarPropuesta };` (las de Task 3 y 4 se agregan a este objeto).
- Tipos (JSDoc en la sección):
  - `Dia = { id, fecha /*ISO*/, tipo_evento_id, asignaciones: [{ perfil_id, rol, estado, dirige }], items: [{ cancion_id, cantante_id, backup }] }`
  - `Perfil = { id, nombre, instrumento }`
  - `Indisp = { perfil_id, desde, hasta, motivo }` (fechas `YYYY-MM-DD`)
  - `Puesto = { perfil_id: string|null, rol, dirige: boolean, nuevo: boolean, fijo: boolean }` (`fijo` = ya estaba guardado; `perfil_id null` = "Falta")
- Produces: `plantillaEquipo(hist: Dia[]) -> Record<tipoId, Record<rol, number>>`; `proponerEquipo({ dias: Dia[], hist: Dia[], perfiles: Perfil[], indisp: Indisp[] }) -> Record<setlistId, Puesto[]>`.
- Test harness: lee `js/app.js`, corta entre los marcadores, evalúa con `new Function(seccion + '\nreturn PROP;')()`.

- [ ] **Step 1: Escribir las pruebas que fallan** en `tests/propuesta.test.mjs` (con `node:test` y `node:assert/strict`). Datos de ejemplo: tipo `dom` (domingos 10:30) y `mie` (miércoles 20:00); 3 meses de historia donde el domingo tiene siempre Voz×3, Piano×1, Bajo×1 (y una vez Voz×2), y el miércoles Voz×2.
  - `plantilla toma la moda por tipo y rol` → `plantillaEquipo(hist)` igual a `{ dom: { voz: 3, piano: 1, bajo: 1 }, mie: { voz: 2 } }`.
  - `reparte parejo: menos días en el mes gana` → con 4 voces de domingo en la historia y 4 domingos, nadie queda con 2 días más que otro (`max - min <= 1`).
  - `nunca a alguien No disponible` → la persona con `indisp` que cubre el domingo 10 no aparece ese día.
  - `nadie en dos roles el mismo día` → una persona que en la historia tocó bajo y cantó no aparece dos veces en un mismo día.
  - `completa con instrumento del perfil y marca nuevo` → si la historia de bajo-domingo solo tiene a alguien no disponible, se elige a quien tenga `instrumento: 'bajo'` con `nuevo: true`; si no hay nadie → `{ perfil_id: null, rol: 'bajo' }`.
  - `dirige rota entre quienes ya dirigieron` → en 4 domingos con 2 voces que dirigieron antes, cada una dirige 2; exactamente un `dirige: true` por día con voces.
  - `respeta lo ya asignado` → un día con Ana (voz, `dirige: true`) guardada conserva a Ana `fijo: true, dirige: true` y solo agrega 2 voces más; Ana cuenta en la carga.
  - `tipo sin historia queda vacío` → un día de tipo `esp` sin historia da `[]`.
  - `dia de 20:00 cuenta como su fecha local` → `diaLocal('2027-01-07T01:00:00.000Z')` con `TZ=America/Panama` es `'2027-01-06'`; una indisponibilidad del `2027-01-06` excluye a esa persona del miércoles 6. (El archivo fija `process.env.TZ = 'America/Panama'` en la primera línea.)

- [ ] **Step 2: Correr y ver que fallan**
  Run: `node --test tests/`
  Expected: FAIL (`PROP` no definido / marcadores no encontrados).

- [ ] **Step 3: Implementar** `diaLocal`, `plantillaEquipo` y `proponerEquipo` en la sección. Orden de llenado: días por fecha; dentro del día, roles en el orden de `ROLES` de `config.js` copiado como arreglo local `['voz','piano','guitarra','guitarra_electrica','bajo','bateria','percusion','otro']`. Para cada puesto: candidatos = historia de ese rol+tipo, sin indisponibles ni ya usados ese día, orden `(días en el mes asc, última vez que sirvió asc [nunca primero], nombre)`; si no hay, perfiles con `instrumento === rol` con el mismo orden y `nuevo: true`. Quien dirige, después de llenar el día: si ya hay uno fijo, se queda; si no, entre las voces del día las que dirigieron ese tipo en la historia, orden `(veces que dirigió en el mes asc, última vez que dirigió asc)`; si ninguna dirigió, la de menos días en el mes.

- [ ] **Step 4: Correr y ver que pasan**
  Run: `node --test tests/`
  Expected: todas PASS.

- [ ] **Step 5: Commit**
```bash
git add js/app.js tests/propuesta.test.mjs
git commit -m "Propuesta del mes: reglas del equipo con pruebas"
```

### Task 3: Reglas puras del repertorio

**Files:**
- Modify: `js/app.js` (misma sección)
- Modify: `tests/propuesta.test.mjs`

**Interfaces:**
- Consumes: `diaLocal`, `Puesto`, `Dia` de Task 2.
- Tipos nuevos: `Cancion = { id, titulo, tono_original, ritmo /* 'rapida'|'lenta'|null */ }`; `Hist = { cancion_id, ultima_vez /*ISO*/, veces_90d }`; `Tono = { cancion_id, cantante_id, tono }`; `Tipo = { id, dia_semana, max_canciones, backups }`; `HistItem = { setlist_id, fecha, tipo_evento_id, cancion_id, cantante_id, ritmo }` (items de los 3 meses, ritmo ya resuelto como `ritmoDe`).
- `Pieza = { cancion_id, cantante_id: string|null, tono: string|null, sinTono: boolean, backup: boolean, ritmo: string|null, nueva: boolean }`
- Produces: `topesDe(tipo: Tipo) -> { max: number|null, backups: number }` (aplica los valores por `dia_semana` cuando `max_canciones` viene `undefined`, es decir sin 024); `proponerRepertorio({ dias: Dia[], equipo: Record<setlistId, Puesto[]>, tipos: Tipo[], canciones: Cancion[], historial: Hist[], histItems: HistItem[], tonos: Tono[] }) -> Record<setlistId, Pieza[]>` (en el orden final); `reasignarCanciones(piezas: Pieza[], deId: string, aId: string, tonos: Tono[], canciones: Cancion[]) -> Pieza[]`.

- [ ] **Step 1: Escribir las pruebas que fallan**
  - `cantidad = mediana de la historia, con tope` → domingos con 9, 10, 12, 10 canciones y `max_canciones: 10` → 10 piezas; miércoles con 2, 3, 3 y `max_canciones: 3` → 3.
  - `sin 024 usa topes por día de la semana` → `topesDe({ dia_semana: 0 })` = `{ max: 10, backups: 2 }`; `topesDe({ dia_semana: 3 })` = `{ max: 3, backups: 0 }`.
  - `backup: las 2 últimas, 1 rápida y 1 lenta` → en un domingo de 10, `piezas.slice(-2)` tienen `backup: true` y ritmos `['rapida','lenta']`; las 8 primeras `backup: false`.
  - `mezcla rápidas/lentas como la historia` → historia de domingo 60 % rápidas → de las 8 principales, 5 rápidas (redondeo) y rápidas antes que lentas.
  - `no repite en el mes ni usa lo de las últimas 4 semanas` → ninguna `cancion_id` aparece en dos días del mes; ninguna con `ultima_vez` a menos de 28 días del día.
  - `máximo una nunca cantada por día` → con 5 canciones sin historial en el catálogo, ningún día tiene más de 1 pieza con `nueva: true`.
  - `reparte entre las voces, prefiere su tono guardado` → con 2 voces y 8 principales, cada voz tiene 4 (incluidos backups: 5 y 5); si Luis tiene `tonos` para la canción X y X fue elegida, X la canta Luis con ese tono, `sinTono: false`.
  - `sin tono guardado usa el original y marca` → `tono === tono_original`, `sinTono: true`.
  - `quien dirige abre` → `piezas[0].cantante_id` es quien tiene `dirige: true`.
  - `día que ya tiene repertorio no se toca pero cuenta` → ese día no aparece en el resultado, y sus `cancion_id` no aparecen en otro día.
  - `catálogo corto: menos canciones, sin repetir` → con 4 canciones elegibles y 2 domingos de 10, el total de piezas es 4 y no hay repetidas.
  - `una voz canta todo; sin voces queda sin cantante` → con 1 voz todas las piezas tienen su id; con 0 voces todas `cantante_id: null`.
  - `tipo sin historia no lleva canciones` → mediana 0 → el día no aparece en el resultado.
  - `reasignar pasa las canciones de la voz que sale` → `reasignarCanciones` cambia `cantante_id` de las piezas de `deId` a `aId` y recalcula `tono`/`sinTono` con los `tonos` de `aId`.

- [ ] **Step 2: Correr y ver que fallan** — `node --test tests/` → FAIL en las nuevas.

- [ ] **Step 3: Implementar** `topesDe`, `proponerRepertorio`, `reasignarCanciones` y agregarlos a `PROP`. Prioridad de una canción para un día: elegible si no se usó en el mes (propuestas + ya guardadas) y `ultima_vez` es null o ≥ 28 días antes del día; puntaje = días desde `ultima_vez` (null = 10 000) − 10 × `veces_90d`; mayor primero, desempate por título. Huecos por ritmo: primero los de su ritmo, luego `ritmo null` si se agotan. Reparto de cantantes: recorrer las piezas en orden y dar cada una a la voz con menos piezas que tenga tono guardado o la haya cantado antes en `histItems`; si ninguna, a la voz con menos piezas; quien dirige recibe la primera pieza.

- [ ] **Step 4: Correr y ver que pasan** — `node --test tests/` → todas PASS.

- [ ] **Step 5: Commit**
```bash
git add js/app.js tests/propuesta.test.mjs
git commit -m "Propuesta del mes: reglas del repertorio con pruebas"
```

### Task 4: Cargar datos, Generar mes y borrador en el celular

**Files:**
- Modify: `js/app.js` (`modalGenerarMes`, `cargarTipos`, `st`, nuevas funciones junto a la sección)
- Modify: `tests/propuesta.test.mjs`

**Interfaces:**
- Consumes: `PROP.proponerEquipo`, `PROP.proponerRepertorio` (Tasks 2-3).
- Produces:
  - `st.faltaV24: boolean` (en `cargarTipos`: `sb.from('tipos_evento').select('max_canciones').limit(1)` con error no de red → `true`).
  - `PROP.limpiarPropuesta(prop, { perfiles: Set<string>, canciones: Set<string> }) -> prop` (pura: quita puestos cuyo `perfil_id` no está —los deja como `null`/"Falta"— y piezas cuya canción no está).
  - `async function armarPropuesta(mes: string, tipoIds: string[]) -> Propuesta`, donde `Propuesta = { mes, creada: ISO, dias: [{ id, fecha, tipo_evento_id }], equipo: Record<setlistId, Puesto[]>, repertorio: Record<setlistId, Pieza[]>, base: { canciones, historial, tonos, indisp, histEquipo } }` (`base` guarda lo necesario para la pantalla: candidatos, canciones elegibles y tonos).
  - `guardarBorrador(p: Propuesta)`, `leerBorrador(mes) -> Propuesta|null`, `borrarBorrador(mes)` con la clave `arpas.propuesta.<YYYY-MM>`.

- [ ] **Step 1: Prueba que falla** — `limpiarPropuesta descarta ids desconocidos`: un puesto con perfil borrado queda `perfil_id: null`; una pieza con canción borrada desaparece.
- [ ] **Step 2: Correr y ver que falla** — `node --test tests/` → FAIL.
- [ ] **Step 3: Implementar** `limpiarPropuesta` (en la sección pura), `st.faltaV24` y `armarPropuesta`. `armarPropuesta` hace en paralelo: `setlists` del mes de los tipos elegidos con `asignaciones` (`SEL_ASIG()`) y `setlist_items(cancion_id, cantante_id, backup)` (sin `backup` si `st.faltaV24`); `setlists` de los 3 meses anteriores (mismos tipos) con asignaciones no rechazadas y `setlist_items(cancion_id, cantante_id, ritmo, cancion:canciones(ritmo))`; `canciones (id, titulo, tono_original, ritmo)`; `cargarHistorial()`; `tonos_cantante (cancion_id, cantante_id, tono)`; `cargarIndisp(primerDía, últimoDía)`. Perfiles: `aprobados()`.
- [ ] **Step 4: Cambiar `modalGenerarMes`**: casilla `<label class="check"><input type="checkbox" name="proponer" checked> Proponer equipo y canciones</label>` antes del botón. Si está marcada: no salir con "Ese mes ya estaba generado"; después de insertar (si hay filas), `const p = await armarPropuesta(m, elegidos.map(t => t.id)); guardarBorrador(p); cerrarModal(); location.hash = '#/propuesta?mes=' + m;`. Si no está marcada, comportamiento actual intacto. Si ya hay un borrador de ese mes, `confirm('Ya tienes una propuesta sin confirmar de este mes. ¿Reemplazarla?')`.
- [ ] **Step 5: Correr las pruebas** — `node --test tests/` → todas PASS.
- [ ] **Step 6: Commit**
```bash
git add js/app.js tests/propuesta.test.mjs
git commit -m "Generar mes: armar propuesta y guardarla como borrador"
```

### Task 5: Pantalla "Propuesta del mes"

**Files:**
- Modify: `js/app.js` (ruta y vista)
- Modify: `css/styles.css` (estilos nuevos al final, prefijo `.prop-`)

**Interfaces:**
- Consumes: `leerBorrador`, `guardarBorrador`, `borrarBorrador`, `PROP.reasignarCanciones` (Tasks 3-4).
- Produces: `RUTAS.propuesta = vistaPropuesta`, `TAB_DE.propuesta = 'agenda'`; `async function vistaPropuesta(ctx)` (lee `ctx.q.get('mes')`, pestaña en `ctx.q.get('tab')`: `'equipo'` por defecto o `'repertorio'`); `async function confirmarPropuesta(p: Propuesta)` (Task 6 la implementa; aquí el botón la llama).

- [ ] **Step 1: Vista y estructura** según el boceto aprobado (`.superpowers/brainstorm/*/content/propuesta-b-v2.html` como referencia visual; no se sube): `encabezado('Propuesta de ' + nombreMes(mes), { atras: '#/agenda?mes=' + mes, sub: N + ' días · nada se ha guardado todavía' })`; si no es admin → `location.replace('#/agenda')`; sin borrador → tarjeta vacía con botón "Generar propuesta" que abre `modalGenerarMes(mes)`. Pestañas segmentadas con contador = puestos `perfil_id null` + puestos `nuevo` (Equipo) y piezas `sinTono` (Repertorio).
- [ ] **Step 2: Pestaña Equipo**: tabla `table.plan` dentro de `.tabla-wrap` (filas = roles con algún puesto en el mes, columnas = días con `tipoDe(s).emoji` y día corto), 👑 en quien dirige, `.prop-nuevo` (borde punteado dorado) para `nuevo`, "Falta" en `var(--peligro)` para `null`, celdas `fijo` sin poder tocarse. Debajo, "Carga del mes": por persona con al menos un día, nombre + barras (`.prop-pips`, una por día) + "N días", orden por días desc.
- [ ] **Step 3: Hoja de cambio de persona** (con `abrirModal(rol + ' · ' + día largo, …)`): actual arriba; candidatos ordenados como en `modalReemplazo` (primero quienes sirvieron ese rol y tipo en `base.histEquipo`, luego menos días en la propuesta) con botón "Poner"; quienes están en `base.indisp` ese día, con "🚫 motivo" y sin botón; quienes ya están ese día en otro rol, ocultos; "Dejar el puesto vacío". En celdas de Voz, además, "👑 Que dirija" por voz. Al cambiar una voz, `reasignarCanciones` sobre ese día. Todo cambio → `guardarBorrador` y repintar.
- [ ] **Step 4: Pestaña Repertorio**: por día, encabezado "emoji día · N + B backup · voces"; lista con ritmo, título, "hace X" (`txtUltima`) o "<nombre> no tiene tono guardado" (dorado), iniciales de quien canta, tono (`tonoTxt`, borde punteado si `sinTono`); separador "🔁 Backup". Tocar una pieza abre una hoja con: cambiar canción (lista de elegibles para ese día con la misma prioridad, buscador), cantante (voces del día), tono (`TODOS_LOS_TONOS`), casilla Backup, "Quitar". "＋ Agregar canción" por día.
- [ ] **Step 5: Barra fija** `.prop-bar` abajo: con 024, nota "🔔 Cada persona recibirá un solo aviso con todos sus días" + botón `btn prim blk` "Confirmar y avisar a N personas" (N = personas con algún puesto no `fijo`) + enlace "Descartar propuesta" (`confirm` → `borrarBorrador` → agenda). Sin 024 (`st.faltaV24`): botón desactivado y el texto exacto de Global Constraints.
- [ ] **Step 6: Verificación manual** con un servidor local (`npx serve` no; usar `python -m http.server 8080` o la extensión que tenga la usuaria) abriendo `http://localhost:8080/#/propuesta?mes=2027-01` con una sesión de admin que inicia la usuaria. Revisar a 375 px y a escritorio: tabla con desplazamiento horizontal, barra fija sin tapar contenido, foco visible. **No tocar "Confirmar".**
- [ ] **Step 7: Commit**
```bash
git add js/app.js css/styles.css
git commit -m "Pantalla Propuesta del mes"
```

### Task 6: Confirmar y avisar

**Files:**
- Modify: `js/app.js`

**Interfaces:**
- Consumes: RPC `confirmar_propuesta` (Task 1), `Propuesta` (Task 4).
- Produces: `async function confirmarPropuesta(p: Propuesta)`.

- [ ] **Step 1: Implementar**: `confirm('Se guardará el equipo y el repertorio de ' + N + ' días y se avisará a ' + P + ' personas. ¿Confirmar?')`; armar el payload de la interfaz de Task 1 solo con puestos no `fijo` y con `perfil_id`, y piezas de días sin repertorio guardado (`orden` = índice); `sb.rpc('confirmar_propuesta', { p: payload })` dentro de `ocupado(btn, …)`. Error → `fallo(error, 'Confirmar')` y el borrador se conserva. Éxito → `borrarBorrador(mes)`; si `omitidos.length`, `abrirModal('Casi todo listo', …)` con la lista legible ("Domingo 10: Bajo ya tenía a alguien") y botón "Ir a la agenda"; si no, `toast('Listo: ' + asignadas + ' asignaciones y ' + canciones + ' canciones. Se avisó a ' + avisados + ' personas.')` y `location.hash = '#/agenda?mes=' + mes`.
- [ ] **Step 2: Verificación** — con 024 sin ejecutar en el Supabase real no se puede probar el éxito; comprobar que el botón está desactivado y que no se llama al RPC. La prueba real la hace la usuaria en un mes acordado después de ejecutar 024 (ver Task 8).
- [ ] **Step 3: Commit**
```bash
git add js/app.js
git commit -m "Confirmar la propuesta del mes"
```

### Task 7: Backup en el día, tipos de día, novedades, guía y caché

**Files:**
- Modify: `js/app.js` (`modalTipoForm`, vista del día ~línea 3115, `modalItem`, `guiaMia`)
- Modify: `js/novedades.js`, `js/guia.js`, `sw.js`

**Interfaces:**
- Consumes: columnas de Task 1; `st.faltaV24` (Task 4).

- [ ] **Step 1: Tipos y horarios**: en `modalTipoForm`, si no `st.faltaV24`, fila con "Máx. canciones" (`number`, 1-30, vacío = sin tope) y "Backup" (`number`, 0-5, default 0); guardarlas como `max_canciones` (null si vacío) y `backups`.
- [ ] **Step 2: Día**: si no `st.faltaV24`, la lista del repertorio pinta primero las piezas sin `backup` y luego, bajo `<div class="seccion-t">🔁 Backup</div>`, las de `backup` (la numeración sigue). En `modalItem`, casilla "Backup" que guarda `backup` (solo si no `st.faltaV24`). El select de items del día debe pedir `backup` cuando exista. Arrastrar para ordenar no cruza secciones: solo reordena dentro de la suya.
- [ ] **Step 3: Guía**: en `guiaMia`, añadir `'admin'` a `roles` cuando `esAdmin()`; en `js/guia.js`, sección `{ modulo: 'alabanza', id: 'propuesta', ico: '🗓️', titulo: 'Propuesta del mes', ir: '#/agenda', para: ['admin'], intro: …, items: [...] }` con un ítem por botón: casilla "Proponer equipo y canciones", pestañas Equipo/Repertorio, tocar una celda, carga del mes, tocar una canción, Backup, "Confirmar y avisar a N personas", "Descartar propuesta", "Máx. canciones" y "Backup" en Tipos y horarios.
- [ ] **Step 4: Novedades**: entrada al inicio, `id: '2026-12-12-propuesta-mes'`, `modulo: 'alabanza'`, `para: 'admin'`, `titulo: 'Generar mes ahora propone el equipo y las canciones'`, 4 pasos (Generar mes con la casilla → revisar Equipo → revisar Repertorio → Confirmar y avisar), `ir: '#/agenda'`, `irTxt: 'Ir a la agenda'`.
- [ ] **Step 5: `sw.js`**: `CACHE = 'alabanza-v59'`.
- [ ] **Step 6: Correr pruebas** — `node --test tests/` → PASS. Revisar en el navegador local la vista de un día con y sin backup.
- [ ] **Step 7: Commit**
```bash
git add js/app.js js/novedades.js js/guia.js sw.js
git commit -m "Backup en el repertorio, topes por tipo, guía y novedades"
```

### Task 8: Entrega para probar en Supabase (la hace la usuaria)

- [ ] **Step 1:** Subir la rama `propuesta-mes` (la usuaria inicia sesión en GitHub si se pide) y abrir un PR a `main` **sin fusionar**.
- [ ] **Step 2:** Lista para la usuaria, en orden: ejecutar `supabase/024_propuesta_mes.sql` en el SQL Editor; volver a publicar `avisos-disc`; revisar en ⚙️ Tipos y horarios que domingo tenga 10/2 y miércoles 3/0.
- [ ] **Step 3:** Prueba real acordada: generar un mes futuro y revisar sin confirmar; confirmar solo cuando la usuaria lo decida, sabiendo que avisa al equipo real.

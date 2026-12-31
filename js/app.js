import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';
import { SUPABASE_URL, SUPABASE_KEY, APP_NOMBRE, INSTRUMENTOS, NOTAS_TABS, REACCIONES, ROLES, ROLES_CANTO, ICON_INSTR, VAPID_PUBLIC_KEY, DISC_SOLO_PRUEBA } from './config.js';
import {
  TONOS_MAYORES, TONOS_MENORES, TODOS_LOS_TONOS, parseTono, usaBemoles, distancia,
  transponerTono, renderLetra, primerAcorde, cifrado, esAcorde, acordesDelTono, aCorchetes, transponerAcorde,
  seccionesDe, componerMedley,
} from './acordes.js';
import { generarCifrado, renderCifrado, erroresCifrado, AYUDA_CIFRADO, leerIreal } from './cifrado.js';
import { htmlAcorde, activarAcorde } from './diagramas.js';
import { crearReproductor, desbloquearAudio } from './audio-ref.js';
import { crearDiscipulado } from './discipulado.js';
import { NOVEDADES } from './novedades.js';
import { crearCuentas } from './cuentas.js';
import { GUIA, VIDEOS } from './guia.js';

const sb = createClient(SUPABASE_URL, SUPABASE_KEY);
const cuentas = crearCuentas(sb);

// =====================================================================
// Estado y utilidades
// =====================================================================
const st = {
  uid: null,
  perfil: null,
  perfiles: new Map(),   // id -> perfil (todos los visibles)
  vista: 0,              // token para descartar renders viejos
  limpiar: [],           // funciones a ejecutar al cambiar de vista
  muroLimite: 20,
  comAbiertos: new Set(),
  instalarEvt: null,
  tipos: [],            // tipos de día (agenda)
  faltaV2: false,       // true si falta ejecutar 002_agenda.sql
  faltaV4: false,       // true si falta ejecutar 004_voz_dirige_chat.sql
  faltaV6: false,       // true si falta ejecutar 006_ritmo.sql
  seguirVivo: true,     // seguir al líder en modo en vivo
  faltaV7: false,       // true si falta ejecutar 007_menciones_push.sql
  faltaV24: false,      // true si falta ejecutar 024_propuesta_mes.sql
  faltaV26: false,      // true si falta ejecutar 026_voces_repertorio.sql
  faltaV25: false,      // true si falta ejecutar 025_reasignar_suplente.sql
  faltaV29: false,      // true si falta ejecutar 029_quiero_servir.sql
  ofertas: [],          // ofrecimientos para servir (mis_ofertas de 029)
  cambios: [],          // solicitudes de cambio que me tocan (mis_cambios de 025)
  menNoLeidas: 0,       // menciones sin leer
  canalGlobal: null,    // canal de tiempo real de mis menciones
  historial: null,      // cancion_id -> { ultima_vez, veces_90d, veces_total }
  historialT: 0,
  hayModulos: false,    // true si ya se ejecutó 015_modulos_discipulado.sql
  mods: { alabanza: true }, // mis accesos: { alabanza: true, discipulado: 'discipulo' | 'mentor' | 'pastor' }
  modsDe: new Map(),    // perfil_id -> { alabanza, discipulado }
  modulo: 'alabanza',   // módulo que se está viendo
};

const LS = 'alabanza.ajustes';
const ajustes = (() => {
  const def = { latino: false, acordes: true, fuente: 18, vista: 'letra' };
  try { return { ...def, ...JSON.parse(localStorage.getItem(LS) || '{}') }; } catch { return def; }
})();
const guardarAjustes = () => { try { localStorage.setItem(LS, JSON.stringify(ajustes)); } catch {} };

// ---------- tema claro / oscuro ----------
const mqClaro = matchMedia('(prefers-color-scheme: light)');
function aplicarTema() {
  const t = ajustes.tema === 'claro' || ajustes.tema === 'oscuro' ? ajustes.tema : 'auto';
  if (t === 'auto') delete document.documentElement.dataset.tema;
  else document.documentElement.dataset.tema = t;
  const claro = t === 'claro' || (t === 'auto' && mqClaro.matches);
  const disc = st.modulo === 'discipulado';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', disc ? '#f7f2ea' : (claro ? '#f5f3ee' : '#000000'));
}
aplicarTema();
mqClaro.addEventListener?.('change', aplicarTema);

// ---------- marca: Discipulado va con el nombre y el logo de Arpas ----------
function aplicarMarca(disc) {
  const fija = (sel, attr, v) => document.querySelector(sel)?.setAttribute(attr, v);
  fija('link[rel="manifest"]', 'href', disc ? 'manifest-arpas.webmanifest' : 'manifest.webmanifest');
  fija('link[rel="icon"]', 'href', disc ? 'icons/arpas-mark.svg' : 'icons/arpas-mark-reverse.svg');
  document.title = disc ? 'Arpas · Discipulado' : 'Arpas · Alabanza';
}
// Logo de Arpas: versión oscura y clara; el CSS muestra la que corresponde al tema
const marcaArpas = (cls = '') => `<img class="${cls} m-osc" src="icons/arpas-mark-reverse.svg" alt="Arpas"><img class="${cls} m-cla" src="icons/arpas-mark.svg" alt="Arpas">`;
const logoArpas = () => `<img class="logo logo-arpas m-osc" src="icons/arpas-logo-reverse.svg" alt="Arpas"><img class="logo logo-arpas m-cla" src="icons/arpas-logo.svg" alt="Arpas">`;

const $ = (s, el = document) => el.querySelector(s);
const app = $('#app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const esAdmin = () => st.perfil?.rol === 'admin';
const tieneAlabanza = () => !st.hayModulos || !!st.mods.alabanza;
const discRol = () => (st.hayModulos && !st.discBloqueado && st.mods.discipulado) || null;
const nombreDe = id => st.perfiles.get(id)?.nombre || 'Alguien';
const iniciales = n => (n || '?').trim().split(/\s+/).slice(0, 2).map(p => p[0]).join('').toUpperCase();
const normalizar = s => String(s || '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
const tonoTxt = t => (t ? cifrado(t, ajustes.latino) : '—');
const aprobados = () => [...st.perfiles.values()].filter(p => p.estado === 'aprobado' && (!st.hayModulos || st.modsDe.get(p.id)?.alabanza)).sort((a, b) => a.nombre.localeCompare(b.nombre));
const cantantes = () => {
  return aprobados().sort((a, b) => ((b.instrumento === 'voz') - (a.instrumento === 'voz')) || a.nombre.localeCompare(b.nombre));
};

/** 75 → "1:15" */
const fmtDur = seg => `${Math.floor(seg / 60)}:${String(Math.floor(seg % 60)).padStart(2, '0')}`;

function toast(msg, err = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast' + (err ? ' err' : '');
  t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => (t.hidden = true), err ? 4500 : 2500);
}

function fallo(e, contexto = 'Error') {
  console.error(contexto, e);
  const m = e?.message || String(e);
  let txt = m;
  if (/row-level security|permission denied/i.test(m)) txt = 'No tienes permiso para hacer esto.';
  else if (/Failed to fetch|NetworkError|network/i.test(m)) txt = 'Sin conexión. Revisa tu internet.';
  else if (/duplicate key/i.test(m)) txt = 'Ese registro ya existe.';
  toast(`${contexto}: ${txt}`, true);
}

// ---------- sin conexión: copia local de lo consultado ----------
const idb = (() => {
  let dbp;
  const abrir = () => (dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open('alabanza', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('datos');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
  const tx = async (modo, fn) => {
    const db = await abrir();
    return new Promise((res, rej) => {
      const t = db.transaction('datos', modo);
      const req = fn(t.objectStore('datos'));
      t.oncomplete = () => res(req?.result);
      t.onerror = () => rej(t.error);
    });
  };
  return {
    get: k => tx('readonly', s => s.get(k)).catch(() => undefined),
    set: (k, v) => tx('readwrite', s => s.put(v, k)).catch(() => {}),
    limpiar: () => tx('readwrite', s => s.clear()).catch(() => {}),
  };
})();

const esErrorRed = e => !navigator.onLine || /failed to fetch|networkerror|network request|load failed|fetch/i.test(e?.message || '');

function avisoOffline(on) {
  const b = $('#offline');
  if (b) b.hidden = !on;
}
window.addEventListener('offline', () => avisoOffline(true));
window.addEventListener('online', () => { avisoOffline(false); if (st.perfil?.estado === 'aprobado') rutear(); });

/** Ejecuta una consulta; si no hay internet devuelve la última copia guardada. */
async function conCache(clave, consulta) {
  const k = `${st.uid}:${clave}`;
  let r;
  try { r = await consulta; } catch (e) { r = { data: null, error: e }; }
  if (!r.error) { idb.set(k, r.data ?? null); return r; }
  if (esErrorRed(r.error)) {
    const v = await idb.get(k);
    if (v !== undefined) { avisoOffline(true); return { data: v, error: null, offline: true }; }
  }
  return r;
}

const hoy = new Date();
function haceCuanto(iso) {
  const d = new Date(iso), s = (Date.now() - d) / 1000;
  if (s < 60) return 'ahora';
  if (s < 3600) return `hace ${Math.floor(s / 60)} min`;
  if (s < 86400) return `hace ${Math.floor(s / 3600)} h`;
  if (s < 604800) return `hace ${Math.floor(s / 86400)} d`;
  return d.toLocaleDateString('es-PA', { day: 'numeric', month: 'short', year: d.getFullYear() !== hoy.getFullYear() ? 'numeric' : undefined });
}
const fmtFechaLarga = iso => new Date(iso).toLocaleDateString('es-PA', { weekday: 'long', day: 'numeric', month: 'long' });
const fmtHora = iso => new Date(iso).toLocaleTimeString('es-PA', { hour: 'numeric', minute: '2-digit' });
const aLocalInput = iso => { const d = new Date(iso); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };

function urlSegura(u) {
  try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : null; } catch { return null; }
}

function embedVideo(url) {
  const u = urlSegura(url);
  if (!u) return '';
  let m = /(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/))([\w-]{11})/.exec(u);
  if (m) return `<div class="video"><iframe src="https://www.youtube-nocookie.com/embed/${m[1]}" allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen" allowfullscreen loading="lazy" title="Video"></iframe></div>`;
  m = /drive\.google\.com\/(?:file\/d\/|open\?id=)([\w-]+)/.exec(u);
  if (m) return `<div class="video"><iframe src="https://drive.google.com/file/d/${m[1]}/preview" allow="autoplay; fullscreen" allowfullscreen loading="lazy" title="Video"></iframe></div>`;
  return `<a class="btn sm link-video" href="${esc(u)}" target="_blank" rel="noopener">▶ Ver video</a>`;
}

const opcionesInstrumento = sel => Object.entries(INSTRUMENTOS)
  .map(([k, v]) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${esc(v)}</option>`).join('');

/** ¿Esta persona sirve en ese puesto? Su instrumento principal o los de "También puede" (025). */
const tocaRol = (p, rol) => p?.instrumento === rol || !!p?.tambien?.includes(rol);
const instrumentosTxt = p => [INSTRUMENTOS[p?.instrumento], ...(p?.tambien || []).filter(r => r !== p.instrumento).map(r => INSTRUMENTOS[r])].filter(Boolean).join(' · ');
/** Casillas "También puede". Vacío si falta la columna (025). */
const casillasTambien = p => (p.tambien === undefined ? '' : `<label>También puede</label><div class="tambien">${Object.entries(INSTRUMENTOS)
  .filter(([k]) => k !== 'otro').map(([k, v]) => `<label class="check"><input type="checkbox" name="tambien" value="${k}" ${p.tambien?.includes(k) ? 'checked' : ''}> ${esc(v)}</label>`).join('')}</div>`);
const leerTambien = (el, principal) => {
  const cs = [...el.querySelectorAll('[name=tambien]')];
  return cs.length ? { tambien: cs.filter(c => c.checked && c.value !== principal).map(c => c.value) } : {};
};

const opcionesTono = (sel, lista = TODOS_LOS_TONOS, vacio = 'Sin definir') =>
  `<option value="">${vacio}</option>` + lista.map(t => `<option value="${esc(t)}" ${t === sel ? 'selected' : ''}>${esc(tonoTxt(t))}</option>`).join('');

// ---------- modal ----------
const dlg = $('#modal');
dlg.addEventListener('click', e => { if (e.target === dlg) cerrarModal(); });
function abrirModal(titulo, html, { visor = false } = {}) {
  const body = $('#modalBody');
  body.className = visor ? 'visor' : '';
  body.innerHTML = visor ? html : `<div class="modal-h"><h2>${esc(titulo)}</h2><button type="button" data-cerrar aria-label="Cerrar">×</button></div>${html}`;
  body.querySelectorAll('[data-cerrar]').forEach(b => (b.onclick = cerrarModal));
  if (!dlg.open) dlg.showModal();
  return body;
}
function cerrarModal() { if (dlg.open) dlg.close(); }

// ---------- Hoja para imprimir o guardar como PDF ----------
// Se arma una hoja blanca aparte y se abre el diálogo de impresión del sistema
// (en el celular y la computadora trae "Guardar como PDF"). El título sugiere el nombre del archivo.
function imprimirHoja(titulo, html) {
  document.getElementById('hojaPDF')?.remove();
  const hoja = document.createElement('div');
  hoja.id = 'hojaPDF';
  hoja.innerHTML = html;
  document.body.appendChild(hoja);
  const tituloAntes = document.title;
  document.title = titulo;
  document.body.classList.add('imprimiendo');
  const terminar = () => {
    document.body.classList.remove('imprimiendo');
    document.title = tituloAntes;
    hoja.remove();
    window.removeEventListener('afterprint', terminar);
  };
  window.addEventListener('afterprint', terminar);
  setTimeout(() => window.print(), 50);
}
// ---------- Diagramas de acordes: tocar un acorde de la letra o del cifrado ----------
// (no dentro de otra ventana, para no reemplazar un editor abierto)
function abrirDiagrama(el) {
  const nombre = el.dataset.ac;
  const body = abrirModal(el.textContent.trim() || nombre, htmlAcorde(nombre, el.textContent.trim(), ajustes.latino));
  activarAcorde(body, nombre);
}
document.addEventListener('click', e => {
  const el = e.target.closest('.ac[data-ac]');
  if (el && !el.closest('#modal')) { e.preventDefault(); abrirDiagrama(el); }
});
document.addEventListener('keydown', e => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('.ac[data-ac]') && !e.target.closest('#modal')) { e.preventDefault(); abrirDiagrama(e.target); }
});

// ---------- Novedades (guía de cada función nueva; la lista está en novedades.js) ----------
const NOV_KEY = 'arpas.novedades';
const novVistas = () => { try { return new Set(JSON.parse(localStorage.getItem(NOV_KEY) || '[]')); } catch { return new Set(); } };
const novMarcar = ids => { try { const v = novVistas(); ids.forEach(i => v.add(i)); localStorage.setItem(NOV_KEY, JSON.stringify([...v])); } catch { /* sin almacenamiento */ } };
// ¿Esta guía o este paso es para mí?
//  para vacío = todos · 'admin' = administradores · 'miembro' = integrantes de alabanza que no son admin
//  · 'discipulo' | 'mentor' | 'pastor' = rol en Discipulado
const paraMi = para => !para?.length || para.includes(discRol())
  || (para.includes('admin') && esAdmin())
  || (para.includes('miembro') && tieneAlabanza() && !esAdmin());
function novedadesMias() {
  return NOVEDADES.filter(n => {
    if (n.modulo === 'discipulado' && !discRol()) return false;
    if (n.modulo === 'alabanza' && !tieneAlabanza()) return false;
    return paraMi(n.para);
  });
}
const htmlGuia = n => `<p class="ayuda" style="margin-top:0">${esc(n.resumen)}</p>
  <ol class="guia">${n.pasos.filter(p => paraMi(p.para)).map(p => `<li><b>${esc(p.t)}</b><span>${esc(p.d)}</span></li>`).join('')}</ol>`;
function mostrarNovedades() {
  if (dlg.open || st.perfil?.estado !== 'aprobado') return;
  const desde = new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10);
  const vistas = novVistas();
  const lista = novedadesMias().filter(n => !vistas.has(n.id) && n.fecha >= desde);
  if (lista.length) guiaNovedades(lista, 0);
}
function guiaNovedades(lista, i) {
  const n = lista[i], ult = i === lista.length - 1;
  const body = abrirModal(`✨ ${n.titulo}`, `${lista.length > 1 ? `<p class="guia-n">Novedad ${i + 1} de ${lista.length}</p>` : ''}${htmlGuia(n)}
    <div class="fila">${n.ir ? `<button type="button" class="btn" id="nIr">${esc(n.irTxt || 'Ir ahora')}</button>` : ''}<button type="button" class="btn prim" id="nOk">${ult ? 'Entendido' : 'Siguiente'}</button></div>`);
  novMarcar([n.id]);
  $('#nOk', body).onclick = () => (ult ? cerrarModal() : guiaNovedades(lista, i + 1));
  const ir = $('#nIr', body);
  if (ir) ir.onclick = () => { novMarcar(lista.map(x => x.id)); cerrarModal(); location.hash = n.ir; };
}
// ---------- Guía de la app (wiki de botones; el contenido está en guia.js) ----------
const ROL_TXT = { discipulo: 'Discípulo', mentor: 'Mentor', pastor: 'Mentor que administra' };
function guiaMia() {
  const r = discRol();
  const roles = r === 'pastor' ? ['discipulo', 'mentor', 'pastor'] : r === 'mentor' ? ['discipulo', 'mentor'] : ['discipulo'];
  if (esAdmin()) roles.push('admin');
  const ve = x => !x.para || x.para.some(p => roles.includes(p));
  return GUIA.filter(sec => (sec.modulo === 'todos' || (sec.modulo === 'discipulado' && r) || (sec.modulo === 'alabanza' && tieneAlabanza())) && ve(sec))
    .map(sec => ({ ...sec, items: sec.items.filter(ve) }))
    // "Empieza aquí": cada rol ve solo sus pasos (no los de discípulo repetidos)
    .map(sec => { if (sec.id !== 'empieza') return sec; const mios = r === 'pastor' ? ['mentor', 'pastor'] : [r || 'discipulo'];
      return { ...sec, items: sec.items.filter(i => (i.para || ['discipulo']).some(p => mios.includes(p))) }; })
    .filter(sec => sec.items.length);
}
function videosMios() {
  const r = discRol();
  const roles = r === 'pastor' ? ['discipulo', 'mentor', 'pastor'] : r === 'mentor' ? ['discipulo', 'mentor'] : ['discipulo'];
  return VIDEOS.filter(v => (v.modulo !== 'discipulado' || r) && (!v.para || v.para.some(p => roles.includes(p))));
}
function vistaGuia() {
  const secs = guiaMia(), r = discRol(), vids = videosMios();
  const norm = t => (t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  app.innerHTML = encabezado('Guía de la app', { atras: '#/perfil' }) + `
    <p class="ayuda" style="margin-top:0">Qué hace cada pantalla y cada botón${r ? `. Ves la guía de <b>${esc(ROL_TXT[r] || '')}</b>` : ''}.</p>
    ${vids.length ? `<div class="guia-videos">${vids.map(v => `<figure class="card guia-video">
      <video controls playsinline preload="none" poster="${esc(v.poster)}" src="${esc(v.src)}" aria-label="${esc(v.titulo)}"></video>
      <figcaption><b>🎬 ${esc(v.titulo)}</b><small>${esc(v.dura)}</small></figcaption></figure>`).join('')}</div>` : ''}
    <label for="gBuscar" class="sr">Buscar en la guía</label>
    <input id="gBuscar" type="search" placeholder="Buscar: racha, anónima, calendario…" autocomplete="off" style="margin-bottom:12px">
    <div id="gLista">${secs.map((sec, i) => `<details class="card guia-sec" data-sec="${esc(sec.id)}" ${i === 0 ? 'open' : ''}>
      <summary><span class="guia-ico" aria-hidden="true">${sec.ico}</span><span class="guia-st"><b>${esc(sec.titulo)}</b><small>${esc(sec.intro || '')}</small></span></summary>
      <dl class="guia-dl">${sec.items.map(it => `<div class="guia-it" data-txt="${esc(norm(it.b + ' ' + it.d + ' ' + sec.titulo))}"><dt>${esc(it.b)}</dt><dd>${esc(it.d)}</dd></div>`).join('')}</dl>
      ${sec.ir ? `<a class="btn sm" href="${esc(sec.ir)}">Ir a ${esc(sec.titulo)} ›</a>` : ''}
    </details>`).join('')}</div>
    <p class="ayuda" id="gVacio" hidden style="text-align:center">No encontramos esa palabra en la guía.</p>
    <p class="ayuda" style="text-align:center">¿Algo no está claro? Pregúntale a tu mentor o escribe en el muro.</p>`;
  $('#gBuscar').oninput = e => {
    const q = norm(e.target.value.trim());
    let algo = false;
    app.querySelectorAll('.guia-sec').forEach(sec => {
      let n = 0;
      sec.querySelectorAll('.guia-it').forEach(it => { const ok = !q || it.dataset.txt.includes(q); it.hidden = !ok; if (ok) n++; });
      sec.hidden = !n; if (q && n) sec.open = true;
      if (n) algo = true;
    });
    $('#gVacio').hidden = algo;
  };
}

function vistaNovedades() {
  const lista = novedadesMias();
  const fecha = f => new Date(f + 'T12:00:00').toLocaleDateString('es-PA', { day: 'numeric', month: 'long', year: 'numeric' });
  app.innerHTML = encabezado('Novedades y guías', { atras: '#/perfil' }) + `
    <p class="ayuda" style="margin-top:0">Lo nuevo de la app y cómo usarlo. Toca cada una para ver los pasos.</p>
    ${lista.length ? lista.map((n, i) => `<details class="card guia-c" ${i === 0 ? 'open' : ''}>
      <summary><b>${esc(n.titulo)}</b><small>${esc(fecha(n.fecha))}${n.modulo !== 'todos' ? ' · ' + (n.modulo === 'discipulado' ? 'Discipulado' : 'Alabanza') : ''}</small></summary>
      ${htmlGuia(n)}${n.ir ? `<a class="btn sm" href="${esc(n.ir)}">${esc(n.irTxt || 'Ir ahora')}</a>` : ''}</details>`).join('') : '<p class="ayuda">Todavía no hay novedades.</p>'}`;
  novMarcar(lista.map(n => n.id));
}

async function ocupado(btn, fn) {
  const txt = btn?.textContent;
  if (btn) { btn.disabled = true; btn.textContent = 'Guardando…'; }
  try { return await fn(); } finally { if (btn) { btn.disabled = false; btn.textContent = txt; } }
}

function encabezado(titulo, { sub = '', atras = null, derecha = '' } = {}) {
  const izq = atras
    ? `<button class="atras" data-atras="${esc(atras)}" aria-label="Volver">‹</button>`
    : marcaArpas();
  const disc = st.modulo === 'discipulado';
  const cambio = tieneAlabanza() && discRol()
    ? (disc ? `<a class="mod-chip" href="#/muro" title="Ir a Alabanza">🎵 Alabanza</a>` : `<a class="mod-chip" href="#/d/inicio" title="Ir a Discipulado">🌱 Discipulado</a>`) : '';
  return `<header class="top">${izq}<h1>${esc(titulo)}${sub ? `<span class="sub">${esc(sub)}</span>` : ''}</h1>${derecha}${cambio}
    ${tieneAlabanza() ? `<button type="button" class="campana" data-men aria-label="Menciones">🔔<b class="men-badge"${st.menNoLeidas ? '' : ' hidden'}>${st.menNoLeidas > 9 ? '9+' : st.menNoLeidas}</b></button>` : ''}
    <a class="avatar" href="#/perfil" title="Mi perfil">${esc(iniciales(st.perfil?.nombre))}</a></header>`;
}

// Navegación "atrás" genérica
app.addEventListener('click', e => {
  const b = e.target.closest('[data-atras]');
  if (b) { e.preventDefault(); location.hash = b.dataset.atras; }
});

// =====================================================================
// Sesión
// =====================================================================
const baseUrl = () => location.origin + location.pathname;

sb.auth.onAuthStateChange((evento, session) => {
  // Guardar el último token de esta cuenta (para cambiar de cuenta sin contraseña)
  if (session) cuentas.recordar(session);
  // No llamar a Supabase dentro del callback (puede bloquear): diferir.
  setTimeout(() => {
    if (evento === 'PASSWORD_RECOVERY') return modalNuevaClave();
    const uid = session?.user?.id || null;
    if (uid === st.uid && evento !== 'USER_UPDATED' && st.perfil) return;
    st.uid = uid;
    arrancar(session);
  }, 0);
});

async function arrancar(session) {
  st.limpiar.forEach(f => f()); st.limpiar = [];
  if (!session) {
    st.perfil = null;
    if (st.canalGlobal) { sb.removeChannel(st.canalGlobal); st.canalGlobal = null; }
    $('#nav').hidden = true; $('#navD').hidden = true;
    disc.olvidar(); document.body.classList.remove('mod-disc');
    const reg = /^#\/registro/.test(location.hash);
    // Quien usaba Discipulado vuelve a ver la entrada de Discipulado (con Arpas)
    const pre = (reg ? new URLSearchParams(location.hash.split('?')[1] || '').get('m') : null) || (ajustes.modulo === 'discipulado' ? 'discipulado' : null);
    return vistaAuth(reg ? 'registro' : 'login', null, pre);
  }
  let { data: perfil, error } = await conCache('perfil', sb.from('profiles').select('*').eq('id', session.user.id).maybeSingle());
  if (!perfil && !error) {
    await new Promise(r => setTimeout(r, 1200));
    ({ data: perfil, error } = await sb.from('profiles').select('*').eq('id', session.user.id).maybeSingle());
  }
  if (error) { app.innerHTML = `<div class="auth"><div class="msg err">No se pudo cargar tu perfil: ${esc(error.message)}</div><button class="btn blk" onclick="location.reload()">Reintentar</button></div>`; return; }
  st.perfil = perfil;
  cuentas.nombrar(st.uid, perfil?.nombre);
  try { sessionStorage.removeItem('arpas.agregando'); } catch { /* nada */ }
  if (!perfil || perfil.estado !== 'aprobado') { $('#nav').hidden = true; $('#navD').hidden = true; return vistaPendiente(); }
  await cargarModulos();
  // Mentores y administradores: su cuenta siempre pide contraseña al volver a ella en un teléfono compartido
  if (claveObligatoria()) cuentas.proteger(st.uid, true, true);
  if (!tieneAlabanza() && !discRol()) { $('#nav').hidden = true; $('#navD').hidden = true; return st.discBloqueado ? vistaProximamente() : vistaPendiente(true); }
  if (tieneAlabanza()) {
    await Promise.all([cargarPerfiles(), cargarTipos()]);
    iniciarGlobal();
    actualizarBadgeMis();
  } else await cargarPerfiles();
  const inicio = discRol() && (!tieneAlabanza() || ajustes.modulo === 'discipulado') ? '#/d/inicio' : '#/muro';
  if (!location.hash || location.hash === '#' || location.hash === '#/' || /^#\/registro/.test(location.hash)) location.replace(inicio);
  else rutear();
  setTimeout(mostrarNovedades, 1200);
  setTimeout(pushParaCuentaNueva, 2500);
}

/** Accesos por módulo. Si aún no se ejecutó 015_modulos_discipulado.sql, todo sigue como antes (solo Alabanza). */
async function cargarModulos() {
  const { data, error } = await conCache('modulos', sb.from('modulos_acceso').select('perfil_id, modulo, rol'));
  if (error) { st.hayModulos = false; st.mods = { alabanza: true }; st.modsDe = new Map(); return; }
  st.hayModulos = true;
  st.modsDe = new Map();
  for (const m of data || []) {
    const o = st.modsDe.get(m.perfil_id) || {};
    o[m.modulo] = m.modulo === 'discipulado' ? m.rol : true;
    st.modsDe.set(m.perfil_id, o);
  }
  st.mods = st.modsDe.get(st.uid) || {};
  // Discipulado en prueba: entra quien administra y sus discípulas directas; el resto ve "Próximamente"
  st.discBloqueado = false;
  if (DISC_SOLO_PRUEBA && st.mods.discipulado && st.mods.discipulado !== 'pastor') {
    const { data: dd } = await conCache('mimentor', sb.from('disc_discipulos').select('mentor_id').eq('discipulo_id', st.uid).maybeSingle());
    st.discBloqueado = !(dd?.mentor_id && st.modsDe.get(dd.mentor_id)?.discipulado === 'pastor');
  }
}

async function cargarPerfiles() {
  const { data, error } = await conCache('perfiles', sb.from('profiles').select('*').order('nombre'));
  if (error) return fallo(error, 'Perfiles');
  st.perfiles = new Map(data.map(p => [p.id, p]));
  if (st.perfiles.has(st.uid)) st.perfil = st.perfiles.get(st.uid);
  const pend = data.filter(p => p.estado === 'pendiente').length;
  const b = $('#badgePend');
  if (!b) return;
  b.hidden = !(esAdmin() && pend);
  b.textContent = pend;
}

// =====================================================================
// Login / registro
// =====================================================================
// ---------- Varias cuentas en el mismo teléfono ----------
// Espera una tarea como máximo unos segundos (para que nada deje la app colgada)
const conTiempo = (p, ms = 3000) => Promise.race([Promise.resolve(p).catch(() => {}), new Promise(r => setTimeout(r, ms))]);
const candado = c => (cuentas.necesitaClave(c) ? ' 🔒' : '');
function htmlCuentasGuardadas() {
  const l = cuentas.lista();
  if (!l.length) return '';
  const agregando = (() => { try { return sessionStorage.getItem('arpas.agregando'); } catch { return null; } })();
  return `<div class="cuentas-auth">
    <span class="cuentas-t">${agregando ? 'Agregando otra cuenta. ¿O vuelves a…?' : 'Cuentas en este teléfono'}</span>
    ${l.map(c => `<button type="button" class="cuenta-fila" data-cuenta="${esc(c.id)}"><span class="avatar sm">${esc(iniciales(c.nombre || c.email))}</span><span class="info"><b>${esc(c.nombre || c.email)}${candado(c)}</b><small>${esc(c.email || '')}</small></span><span aria-hidden="true">›</span></button>`).join('')}
    <span class="cuentas-t" style="margin-top:6px">${agregando ? 'Entra con la otra cuenta:' : 'O entra con otra cuenta:'}</span>
  </div>`;
}
// Pide la contraseña de una cuenta protegida y entra
function modalClaveCuenta(c) {
  const body = abrirModal(`🔒 Entrar como ${c.nombre || c.email}`, `
    <form id="fClaveCta">
      <p class="ayuda" style="margin-top:0">Esta cuenta pide su contraseña para entrar${c.obligatoria ? ', porque tiene información privada (por ejemplo, notas de discipulado)' : ''}.</p>
      <input type="email" name="usuario" value="${esc(c.email || '')}" autocomplete="username" hidden>
      <label for="cClave">Contraseña</label>
      <input id="cClave" name="clave" type="password" required minlength="6" autocomplete="current-password">
      <div id="cClaveMsg"></div>
      <button class="btn prim blk">Entrar</button>
    </form>`);
  setTimeout(() => $('#cClave', body)?.focus(), 50);
  $('#fClaveCta', body).onsubmit = ev => {
    ev.preventDefault();
    const btn = ev.target.querySelector('button.prim');
    ocupado(btn, async () => {
      try {
        await cuentas.entrarConClave(c.id, $('#cClave', body).value);
        try { sessionStorage.removeItem('arpas.agregando'); } catch { /* nada */ }
        await conTiempo(idb.limpiar());
        location.hash = ''; location.reload();
      } catch (e) {
        $('#cClaveMsg', body).innerHTML = `<div class="msg err">${esc(e.message || 'No se pudo entrar')}</div>`;
      }
    });
  };
}
async function cambiarCuenta(id) {
  if (id === st.uid) return;
  const c = cuentas.buscar(id);
  if (!c) return;
  if (cuentas.necesitaClave(c)) return modalClaveCuenta(c);
  const previa = st.uid;
  try { sessionStorage.removeItem('arpas.agregando'); } catch { /* nada */ }
  try {
    await conTiempo(idb.limpiar());
    await cuentas.entrar(id);
    location.hash = '';
    location.reload();
  } catch (e) {
    // Si no se pudo, volver a la cuenta en la que estaba
    if (previa && !cuentas.necesitaClave(cuentas.buscar(previa))) { try { await cuentas.entrar(previa); } catch { /* queda en la entrada */ } }
    if (e.vencida) { if (!previa) vistaAuth('login', { txt: e.message, err: true, email: e.email }); else toast(e.message); }
    else toast('No se pudo cambiar de cuenta. Revisa tu conexión.');
  }
}
async function agregarCuenta() {
  try { sessionStorage.setItem('arpas.agregando', st.uid || '1'); } catch { /* nada */ }
  await conTiempo(idb.limpiar());
  cuentas.soltarLocal();
  location.hash = '';
  location.reload();
}
// ¿Esta cuenta debe pedir contraseña sí o sí? Mentores (tienen notas privadas) y administradores
const claveObligatoria = () => ['mentor', 'pastor'].includes(discRol()) || esAdmin();
function htmlCuentasPerfil() {
  const otras = cuentas.lista().filter(c => c.id !== st.uid);
  const yo = cuentas.buscar(st.uid);
  const oblig = claveObligatoria(), prot = oblig || !!yo?.protegida;
  return `<div class="card cuentas-card">
    <b>👨‍👩‍👧 Cuentas en este teléfono</b>
    <p class="ayuda" style="margin:4px 0 8px">Para la familia que comparte celular: cambia de cuenta con un toque. Las cuentas con 🔒 piden su contraseña.</p>
    <div class="cuenta-fila actual"><span class="avatar sm">${esc(iniciales(st.perfil?.nombre))}</span><span class="info"><b>${esc(st.perfil?.nombre || '')}${prot ? ' 🔒' : ''}</b><small>Usando ahora</small></span></div>
    ${otras.map(c => `<div class="cuenta-fila-w"><button type="button" class="cuenta-fila" data-cuenta="${esc(c.id)}"><span class="avatar sm">${esc(iniciales(c.nombre || c.email))}</span><span class="info"><b>${esc(c.nombre || c.email)}${candado(c)}</b><small>${cuentas.necesitaClave(c) ? 'Pide contraseña' : 'Toca para cambiar'}</small></span><span aria-hidden="true">⇄</span></button><button type="button" class="cuenta-quitar" data-quitar="${esc(c.id)}" aria-label="Quitar a ${esc(c.nombre || c.email)} de este teléfono">✕</button></div>`).join('')}
    <label class="check" style="margin:4px 0 0"><input type="checkbox" id="chkProteger" ${prot ? 'checked' : ''} ${oblig ? 'disabled' : ''}> Pedir mi contraseña para volver a mi cuenta</label>
    ${oblig ? `<p class="ayuda" style="margin:0">Siempre activo en tu cuenta porque ${esAdmin() && !['mentor', 'pastor'].includes(discRol()) ? 'eres administrador' : 'tienes notas privadas de tus discípulos'}.</p>` : ''}
    <button type="button" class="btn blk" id="bAgregarCuenta" style="margin-bottom:0">＋ Agregar otra cuenta</button>
  </div>`;
}
// Cerrar sesión sin quedarse colgado: cada paso tiene tiempo máximo y al final se limpia sí o sí
async function cerrarSesion(btn) {
  if (btn) { btn.disabled = true; btn.textContent = 'Cerrando sesión…'; }
  if (st.uid) cuentas.olvidar(st.uid);
  await conTiempo(quitarPushMio());
  await conTiempo(idb.limpiar());
  await conTiempo(sb.auth.signOut({ scope: 'local' }), 4000);
  cuentas.soltarLocal();
  location.hash = '';
  location.reload();
}

function vistaAuth(modo = 'login', aviso = null, pre = null) {
  // Discipulado en prueba: el link general de registro muestra "Próximamente" (el link de un mentor sí registra)
  if (DISC_SOLO_PRUEBA && pre === 'discipulado' && modo === 'registro' && !new URLSearchParams(location.hash.split('?')[1] || '').get('mentor')) return vistaProximamente(true);
  document.body.classList.toggle('mod-disc', pre === 'discipulado');
  aplicarMarca(pre === 'discipulado');
  const titulos = { login: 'Entrar', registro: 'Crear cuenta', olvido: 'Recuperar contraseña' };
  app.innerHTML = `
  <div class="auth">
    ${logoArpas()}
    <h1>${pre === 'discipulado' ? 'Discipulado' : 'Ministerio de alabanza'}</h1>
    <p class="lema">${pre === 'discipulado' ? 'Seguimiento, oración y crecimiento' : 'Roca de Vida Panamá'}</p>
    ${modo === 'login' ? htmlCuentasGuardadas() : ''}
    ${modo !== 'olvido' ? `<div class="tabs-auth">
      <button type="button" data-modo="login" class="${modo === 'login' ? 'activo' : ''}">Entrar</button>
      <button type="button" data-modo="registro" class="${modo === 'registro' ? 'activo' : ''}">Crear cuenta</button>
    </div>` : `<h2 style="margin:0 0 4px;font-size:18px">${titulos.olvido}</h2>`}
    <form id="fAuth" autocomplete="on">
      ${modo === 'registro' ? `
        <label>Nombre</label><input name="nombre" required maxlength="60" autocomplete="name" placeholder="Cómo te conoce la iglesia">
        ${pre === 'discipulado' ? '' : `<label>¿Qué haces en el equipo?</label><select name="instrumento" required><option value="">Elige…</option>${opcionesInstrumento('')}</select>`}` : ''}
      <label>Correo</label><input name="email" type="email" required autocomplete="email" inputmode="email">
      ${modo !== 'olvido' ? `<label>Contraseña</label><input name="clave" type="password" required minlength="6" autocomplete="${modo === 'login' ? 'current-password' : 'new-password'}">` : ''}
      <button class="btn prim blk" type="submit">${titulos[modo]}</button>
    </form>
    <div id="authMsg">${aviso ? `<div class="msg ${aviso.err ? 'err' : 'ok'}">${esc(aviso.txt)}</div>` : ''}</div>
    ${modo === 'login' ? `<button class="link" data-modo="olvido">¿Olvidaste tu contraseña?</button>` : ''}
    ${modo === 'olvido' ? `<button class="link" data-modo="login">‹ Volver a entrar</button>` : ''}
  </div>`;
  app.onclick = e => {
    const c = e.target.closest('[data-cuenta]');
    if (c) return cambiarCuenta(c.dataset.cuenta);
    const b = e.target.closest('[data-modo]'); if (b) vistaAuth(b.dataset.modo, null, pre);
  };
  if (aviso?.email && $('#fAuth [name=email]')) $('#fAuth [name=email]').value = aviso.email;
  $('#fAuth').onsubmit = async e => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    // Cada link registra en un solo ministerio: el de invitación (?m=discipulado) solo en Discipulado
    const solicita = [pre === 'discipulado' ? 'discipulado' : 'alabanza'];
    // Link de un mentor (&mentor=<id>): la solicitud le llega a ese mentor
    const mentor = pre === 'discipulado' ? new URLSearchParams(location.hash.split('?')[1] || '').get('mentor') : null;
    const btn = e.target.querySelector('button[type=submit]');
    const msg = (txt, err = true) => ($('#authMsg').innerHTML = `<div class="msg ${err ? 'err' : 'ok'}">${esc(txt)}</div>`);
    btn.disabled = true;
    try {
      if (modo === 'login') {
        const { error } = await sb.auth.signInWithPassword({ email: f.email.trim(), password: f.clave });
        if (error) msg(/invalid login/i.test(error.message) ? 'Correo o contraseña incorrectos.'
          : /not confirmed/i.test(error.message) ? 'Primero confirma tu correo (revisa tu bandeja y spam).' : error.message);
      } else if (modo === 'registro') {
        const { data, error } = await sb.auth.signUp({
          email: f.email.trim(), password: f.clave,
          options: { data: { nombre: f.nombre.trim(), instrumento: f.instrumento || '', solicita, ...(mentor ? { mentor } : {}) }, emailRedirectTo: baseUrl() },
        });
        if (error) msg(/already registered/i.test(error.message) ? 'Ese correo ya tiene cuenta. Usa "Entrar".'
          : /rate limit/i.test(error.message) ? 'Hay muchos registros seguidos. Espera unos minutos e inténtalo de nuevo.' : error.message);
        else if (!data.session) vistaAuth('login', { txt: `Te enviamos un correo para confirmar tu cuenta. Después entra aquí; ${mentor ? 'tu mentor' : 'un administrador'} debe aprobarte.` }, pre);
      } else {
        const { error } = await sb.auth.resetPasswordForEmail(f.email.trim(), { redirectTo: baseUrl() });
        if (error) msg(/rate limit/i.test(error.message) ? 'Se enviaron muchos correos seguidos. Espera unos minutos e inténtalo de nuevo.' : error.message); else msg('Si el correo está registrado, te llegará un enlace para cambiar la contraseña.', false);
      }
    } catch (err) { msg(err.message || 'Error de conexión'); }
    finally { btn.disabled = false; }
  };
}

// Discipulado todavía cerrado (en prueba)
function vistaProximamente(registro = false) {
  document.body.classList.add('mod-disc');
  aplicarMarca(true);
  $('#nav').hidden = true; $('#navD').hidden = true;
  app.innerHTML = `
  <div class="auth" style="text-align:center">
    ${logoArpas()}
    <h1>Discipulado · Próximamente</h1>
    <p class="lema">Estamos preparando Discipulado, orando por él y viendo cómo mejorarlo. Está <b>pendiente de la autorización del pastor</b> y muy pronto estará disponible para todos. Te avisaremos cuando abra. 🌱</p>
    ${registro ? `<button class="btn blk" id="bYaCuenta">Ya tengo cuenta: entrar</button>`
      : `<button class="btn blk" id="bSalir">Cerrar sesión</button>`}
  </div>`;
  app.onclick = null;
  if (registro) $('#bYaCuenta').onclick = () => vistaAuth('login', null, 'discipulado');
  else $('#bSalir').onclick = e => cerrarSesion(e.currentTarget);
}

function vistaPendiente(sinModulo = false) {
  const bloqueado = st.perfil?.estado === 'bloqueado';
  const sol = st.perfil?.solicita || [];
  const disc = sol.includes('discipulado') && !sol.includes('alabanza');
  document.body.classList.toggle('mod-disc', disc);
  aplicarMarca(disc);
  app.innerHTML = `
  <div class="auth" style="text-align:center">
    ${logoArpas()}
    <h1>${bloqueado ? 'Acceso desactivado' : '¡Ya casi!'}</h1>
    <p class="lema">${bloqueado
      ? 'Tu cuenta fue desactivada. Habla con un administrador del equipo.'
      : sinModulo ? `Hola ${esc(st.perfil?.nombre || '')}, tu cuenta está aprobada pero todavía <b>no tienes acceso a ningún ministerio</b>. Avísale a quien te invitó.`
      : `Hola ${esc(st.perfil?.nombre || '')}, tu cuenta está <b>pendiente de aprobación</b>. ${st.perfil?.invitado_por ? 'Avísale a tu mentor: él o ella te aprueba desde su panel.' : 'Avísale a quien te invitó para que te apruebe.'}`}</p>
    <button class="btn prim blk" id="bRev">Ya me aprobaron</button>
    <button class="btn blk" id="bSalir">Cerrar sesión</button>
  </div>`;
  app.onclick = null;
  $('#bRev').onclick = () => sb.auth.getSession().then(({ data }) => arrancar(data.session));
  $('#bSalir').onclick = e => cerrarSesion(e.currentTarget);
}

function modalNuevaClave() {
  const body = abrirModal('Nueva contraseña', `
    <form id="fClave"><label>Nueva contraseña</label><input name="clave" type="password" minlength="6" required autocomplete="new-password">
    <button class="btn prim blk">Guardar</button></form>`);
  $('#fClave', body).onsubmit = async e => {
    e.preventDefault();
    const { error } = await sb.auth.updateUser({ password: new FormData(e.target).get('clave') });
    if (error) return fallo(error, 'Contraseña');
    cerrarModal(); toast('Contraseña actualizada');
  };
}

// =====================================================================
// Router
// =====================================================================
const RUTAS = {
  muro: vistaMuro,
  canciones: vistaCanciones,
  cancion: vistaCancion,
  mis: vistaMis,
  agenda: vistaAgenda,
  ensayos: vistaAgenda,
  dia: vistaDia,
  ensayo: vistaDia,
  plan: vistaPlan,
  propuesta: vistaPropuesta,
  actividades: vistaActividades,
  actividad: vistaActividad,
  equipo: vistaEquipo,
  perfil: vistaPerfil,
  novedades: vistaNovedades,
  guia: vistaGuia,
  d: ctx => disc.vista(ctx),
};
const TAB_DE = { cancion: 'canciones', ensayos: 'agenda', ensayo: 'agenda', dia: 'agenda', plan: 'agenda', propuesta: 'agenda', actividad: 'actividades', perfil: 'equipo', novedades: 'equipo', guia: 'equipo' };

window.addEventListener('hashchange', () => st.perfil?.estado === 'aprobado' && rutear());

function rutear() {
  const [ruta, qs = ''] = location.hash.replace(/^#\/?/, '').split('?');
  const [nombre, id] = ruta.split('/');
  // Cada ruta pertenece a un módulo; "perfil" se queda en el módulo actual
  const propio = nombre === 'perfil' || nombre === 'novedades' || nombre === 'guia';
  const modulo = propio ? (st.modulo === 'discipulado' && discRol() ? 'discipulado' : (tieneAlabanza() ? 'alabanza' : 'discipulado'))
    : nombre === 'd' ? 'discipulado' : 'alabanza';
  if (modulo === 'discipulado' && !discRol()) { location.replace('#/muro'); return; }
  if (modulo === 'alabanza' && !tieneAlabanza()) { location.replace('#/d/inicio'); return; }
  if (st.modulo !== modulo || !st.marcaLista) { st.modulo = modulo; st.marcaLista = true; aplicarTema(); aplicarMarca(modulo === 'discipulado'); }
  if (ajustes.modulo !== modulo && !propio) { ajustes.modulo = modulo; guardarAjustes(); }
  document.body.classList.toggle('mod-disc', modulo === 'discipulado');
  $('#nav').hidden = modulo !== 'alabanza';
  $('#navD').hidden = modulo !== 'discipulado';
  const fn = RUTAS[nombre] || vistaMuro;
  st.limpiar.forEach(f => f()); st.limpiar = [];
  const token = ++st.vista;
  const partes = ruta.split('/').slice(1);
  const tab = nombre === 'd' ? disc.tabDe(partes[0]) : TAB_DE[nombre] || (RUTAS[nombre] ? nombre : 'muro');
  document.querySelectorAll(modulo === 'alabanza' ? '#nav a' : '#navD a').forEach(a => a.classList.toggle('activo', !propio && a.dataset.tab === tab));
  app.onclick = null; app.oninput = null; app.onchange = null; app.onsubmit = null;
  window.scrollTo(0, 0);
  fn({ id, partes, q: new URLSearchParams(qs), vigente: () => token === st.vista });
}

function cargando(titulo, opts) {
  app.innerHTML = encabezado(titulo, opts) + '<div class="spinner"></div>';
}

// =====================================================================
// MURO
// =====================================================================
async function vistaMuro(ctx) {
  cargando('Muro', { sub: 'Ministerio de alabanza' });
  const render = async () => {
    const SEL_PROG = ', setlist:setlists(id, titulo, fecha, ensayo_fecha, lugar, tipo, tipo_evento_id, asignaciones(perfil_id, rol, estado), setlist_items(orden, tono, cantante_id' + (st.faltaV6 ? '' : ', ritmo') + ', cancion:canciones(titulo, tono_original' + (st.faltaV6 ? '' : ', ritmo') + ')))';
    const [{ data, error }, pend, rv] = await Promise.all([
      conCache('muro', sb.from('publicaciones')
        .select('*, comentarios(id, contenido, created_at, autor_id), reacciones(emoji, usuario_id)' + (st.faltaV2 ? '' : SEL_PROG))
        .order('fijada', { ascending: false }).order('created_at', { ascending: false })
        .range(0, st.muroLimite - 1)),
      misPendientes(),
      st.faltaV2 ? Promise.resolve({ data: [] }) : sb.from('en_vivo').select('indice, setlist:setlists(id, titulo, tipo, tipo_evento_id)').eq('activo', true),
    ]);
    if (!ctx.vigente()) return;
    if (error) return fallo(error, 'Muro');
    const posts = data.map(tarjetaPost).join('');
    const enVivo = (rv.data || []).filter(v => v.setlist).map(v => `
      <a class="card vivo-banner" href="#/dia/${v.setlist.id}"><span class="punto-vivo"></span>
        <div class="info"><b>En vivo ahora</b><small>${esc(tipoDe(v.setlist).emoji)} ${esc(v.setlist.titulo)} · toca para unirte</small></div><span>›</span></a>`).join('');
    app.innerHTML = encabezado('Muro', { sub: 'Ministerio de alabanza' }) + enVivo + tarjetaPorConfirmar(pend) + (posts || `
      <div class="vacio"><span class="grande">📣</span>Todavía no hay publicaciones.${esAdmin() ? '<br>Toca <b>+</b> para crear la primera.' : ''}</div>`)
      + (data.length >= st.muroLimite ? `<button class="btn blk" data-acc="mas">Ver más</button>` : '')
      + (esAdmin() ? `<button class="fab" data-acc="nuevo" aria-label="Nueva publicación">+</button>` : '');
    app._posts = new Map(data.map(p => [p.id, p]));
  };
  await render();

  // Tiempo real
  let t;
  const recargar = () => { clearTimeout(t); t = setTimeout(() => ctx.vigente() && !app.querySelector('.nuevo-com input:focus') && render(), 500); };
  const canal = sb.channel('muro')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'publicaciones' }, recargar)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'en_vivo' }, recargar)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'comentarios' }, recargar)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'reacciones' }, recargar)
    .subscribe();
  st.limpiar.push(() => { clearTimeout(t); sb.removeChannel(canal); });

  app.onclick = async e => {
    const el = e.target.closest('[data-acc]');
    if (!el) {
      const img = e.target.closest('.post-img');
      if (img) abrirModal('', `<img src="${esc(img.src)}" alt="">`, { visor: true });
      return;
    }
    const { acc, id } = el.dataset;
    const post = app._posts?.get(id);
    try {
      if (await accCambio(el)) return;
      if (acc === 'mas') { st.muroLimite += 20; await render(); }
      else if (acc === 'nuevo') modalPost(null, render);
      else if (acc === 'editar') modalPost(post, render);
      else if (acc === 'fijar') {
        const { error } = await sb.from('publicaciones').update({ fijada: !post.fijada }).eq('id', id);
        if (error) throw error; await render();
      } else if (acc === 'borrar') {
        if (!confirm('¿Eliminar esta publicación?')) return;
        const { error } = await sb.from('publicaciones').delete().eq('id', id);
        if (error) throw error;
        const ruta = rutaMedia(post.media_url);
        if (ruta) sb.storage.from('media').remove([ruta]);
        await render(); toast('Publicación eliminada');
      } else if (acc === 'reac') {
        const { emoji } = el.dataset;
        const mia = post.reacciones.some(r => r.emoji === emoji && r.usuario_id === st.uid);
        const q = mia
          ? sb.from('reacciones').delete().match({ publicacion_id: id, usuario_id: st.uid, emoji })
          : sb.from('reacciones').insert({ publicacion_id: id, usuario_id: st.uid, emoji });
        const { error } = await q; if (error) throw error; await render();
      } else if (acc === 'coms') {
        st.comAbiertos.has(id) ? st.comAbiertos.delete(id) : st.comAbiertos.add(id);
        await render();
        if (st.comAbiertos.has(id)) app.querySelector(`[data-com-form="${id}"] input`)?.focus();
      } else if (acc === 'conf') {
        await responderAsignacion(id, el.dataset.estado);
      } else if (acc === 'borrar-com') {
        if (!confirm('¿Eliminar comentario?')) return;
        const { error } = await sb.from('comentarios').delete().eq('id', el.dataset.com);
        if (error) throw error; await render();
      }
    } catch (err) { fallo(err, 'Muro'); }
  };

  app.onsubmit = async e => {
    const id = e.target.dataset.comForm;
    if (!id) return;
    e.preventDefault();
    const inp = e.target.querySelector('input');
    const contenido = inp.value.trim();
    if (!contenido) return;
    inp.disabled = true;
    const { error } = await sb.from('comentarios').insert({ publicacion_id: id, autor_id: st.uid, contenido });
    inp.disabled = false;
    if (error) return fallo(error, 'Comentario');
    inp.value = '';
    await render();
  };
  st.limpiar.push(() => (app.onsubmit = null));
}

function tarjetaPost(p) {
  const autor = st.perfiles.get(p.autor_id);
  const coms = [...(p.comentarios || [])].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const conteo = {};
  (p.reacciones || []).forEach(r => {
    conteo[r.emoji] ??= { n: 0, mia: false };
    conteo[r.emoji].n++;
    if (r.usuario_id === st.uid) conteo[r.emoji].mia = true;
  });
  const abiertos = st.comAbiertos.has(p.id);
  const etiquetas = [
    p.fijada ? '<span class="tag fijada">📌 Fijada</span>' : '',
    p.tipo === 'comunicado' ? '<span class="tag comunicado">Comunicado</span>' : '',
    p.tipo === 'programa' ? '<span class="tag comunicado">Programa</span>' : '',
  ].join(' ');
  const cuerpo = p.tipo === 'programa'
    ? `${p.setlist ? `<h3 class="post-titulo">${esc(tipoDe(p.setlist).emoji)} ${esc(p.setlist.titulo)}</h3>` : `<h3 class="post-titulo">${esc(p.titulo)}</h3>`}
       ${p.contenido ? `<p class="post-texto">${esc(p.contenido)}</p>` : ''}
       ${p.setlist ? resumenDia(p.setlist, p.setlist.setlist_items) + `<a class="btn sm" href="#/dia/${p.setlist.id}" style="margin-top:10px">Ver día completo ›</a>` : '<p class="ayuda">Este día ya no existe.</p>'}`
    : p.tipo === 'frase'
    ? `<p class="post-frase">${esc(p.contenido)}</p>`
    : `${p.titulo ? `<h3 class="post-titulo">${esc(p.titulo)}</h3>` : ''}${p.contenido ? `<p class="post-texto">${esc(p.contenido)}</p>` : ''}`;
  const img = urlSegura(p.media_url) ? `<img class="post-img" src="${esc(p.media_url)}" alt="" loading="lazy">` : '';
  return `
  <article class="card ${p.fijada ? 'fijada' : ''} ${p.tipo === 'comunicado' || p.tipo === 'programa' ? 'comunicado' : ''}">
    <div class="post-head">
      <span class="avatar sm">${esc(iniciales(autor?.nombre))}</span>
      <div class="quien"><b>${esc(autor?.nombre || 'Administración')}</b><small>${haceCuanto(p.created_at)}</small> ${etiquetas}</div>
    </div>
    ${p.tipo === 'frase' && p.titulo ? `<h3 class="post-titulo">${esc(p.titulo)}</h3>` : ''}
    ${cuerpo}${img}${p.video_url ? embedVideo(p.video_url) : ''}
    <div class="reacciones">
      ${REACCIONES.map(em => {
        const c = conteo[em];
        return `<button class="reac ${c?.mia ? 'mia' : ''}" data-acc="reac" data-id="${p.id}" data-emoji="${em}">${em}${c ? `<small>${c.n}</small>` : ''}</button>`;
      }).join('')}
    </div>
    <div class="acciones">
      <button data-acc="coms" data-id="${p.id}">💬 ${coms.length ? `${coms.length} comentario${coms.length > 1 ? 's' : ''}` : 'Comentar'}</button>
      ${esAdmin() ? `
        <button data-acc="fijar" data-id="${p.id}">${p.fijada ? 'Desfijar' : '📌 Fijar'}</button>
        ${p.tipo === 'programa' ? '' : `<button data-acc="editar" data-id="${p.id}">✏️</button>`}
        <button data-acc="borrar" data-id="${p.id}">🗑️</button>` : ''}
    </div>
    ${abiertos ? `<div class="comentarios">
      ${coms.map(c => `
        <div class="comentario">
          <span class="avatar sm">${esc(iniciales(nombreDe(c.autor_id)))}</span>
          <div class="burbuja"><b>${esc(nombreDe(c.autor_id))}</b> <small>${haceCuanto(c.created_at)}</small><p>${esc(c.contenido)}</p></div>
          ${c.autor_id === st.uid || esAdmin() ? `<button class="x" data-acc="borrar-com" data-com="${c.id}" aria-label="Eliminar">✕</button>` : ''}
        </div>`).join('')}
      <form class="nuevo-com" data-com-form="${p.id}">
        <input placeholder="Escribe un comentario…" maxlength="1000" enterkeyhint="send">
        <button class="btn sm prim">Enviar</button>
      </form>
    </div>` : ''}
  </article>`;
}

function rutaMedia(url) {
  const m = /\/storage\/v1\/object\/public\/media\/(.+)$/.exec(url || '');
  return m ? decodeURIComponent(m[1]) : null;
}

async function comprimirImagen(file, max = 1600, calidad = 0.85) {
  if (file.type === 'image/gif') return file;
  try {
    const bmp = await createImageBitmap(file);
    const r = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * r); c.height = Math.round(bmp.height * r);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise(res => c.toBlob(res, 'image/jpeg', calidad));
    return blob && blob.size < file.size ? blob : file;
  } catch { return file; }
}

function modalPost(post, alGuardar) {
  const p = post || { tipo: 'comunicado', fijada: false };
  const body = abrirModal(post ? 'Editar publicación' : 'Nueva publicación', `
    <form id="fPost">
      <div class="segmentado" id="segTipo">
        ${[['comunicado', '📢 Comunicado'], ['frase', '✨ Frase'], ['imagen', '🖼️ Imagen'], ['video', '🎬 Video']]
          .map(([k, v]) => `<button type="button" data-tipo="${k}" class="${p.tipo === k ? 'activo' : ''}">${v}</button>`).join('')}
      </div>
      <input type="hidden" name="tipo" value="${esc(p.tipo)}">
      <label>Título <span style="font-weight:400">(opcional)</span></label>
      <input name="titulo" maxlength="120" value="${esc(p.titulo)}">
      <label id="lblCont">Texto</label>
      <textarea name="contenido" maxlength="4000">${esc(p.contenido)}</textarea>
      <div id="campoImg">
        <label>Imagen</label>
        <input type="file" name="imagen" accept="image/*">
        ${p.media_url ? `<p class="ayuda">Ya tiene una imagen. Elige otra para reemplazarla. <label class="check" style="margin:6px 0 0"><input type="checkbox" name="quitarImg"> Quitar imagen</label></p>` : ''}
      </div>
      <div id="campoVideo">
        <label>Link del video (YouTube o Google Drive)</label>
        <input name="video_url" type="url" inputmode="url" placeholder="https://youtu.be/…" value="${esc(p.video_url)}">
        <p class="ayuda">En Drive, el archivo debe estar compartido como "Cualquier persona con el enlace".</p>
      </div>
      <label class="check"><input type="checkbox" name="fijada" ${p.fijada ? 'checked' : ''}> 📌 Fijar arriba del muro</label>
      <button class="btn prim blk" type="submit">${post ? 'Guardar cambios' : 'Publicar'}</button>
    </form>`);
  const form = $('#fPost', body);
  const ajustarTipo = tipo => {
    form.tipo.value = tipo;
    body.querySelectorAll('[data-tipo]').forEach(b => b.classList.toggle('activo', b.dataset.tipo === tipo));
    $('#lblCont', body).textContent = tipo === 'frase' ? 'Frase / versículo' : tipo === 'comunicado' ? 'Comunicado' : 'Descripción (opcional)';
  };
  ajustarTipo(p.tipo);
  $('#segTipo', body).onclick = e => { const b = e.target.closest('[data-tipo]'); if (b) ajustarTipo(b.dataset.tipo); };

  form.onsubmit = e => {
    e.preventDefault();
    ocupado(form.querySelector('[type=submit]'), async () => {
      const f = new FormData(form);
      const archivo = f.get('imagen');
      const datos = {
        tipo: f.get('tipo'),
        titulo: f.get('titulo').trim() || null,
        contenido: f.get('contenido').trim() || null,
        video_url: f.get('video_url').trim() || null,
        fijada: !!f.get('fijada'),
      };
      if (datos.video_url && !urlSegura(datos.video_url)) return toast('El link del video no es válido', true);
      if (!datos.contenido && !datos.titulo && !(archivo && archivo.size) && !datos.video_url && !p.media_url)
        return toast('La publicación está vacía', true);
      try {
        const anterior = p.media_url;
        if (archivo && archivo.size) {
          const blob = await comprimirImagen(archivo);
          const ext = blob.type === 'image/gif' ? 'gif' : blob.type === 'image/png' ? 'png' : 'jpg';
          const ruta = `${st.uid}/${Date.now()}.${ext}`;
          const { error: eUp } = await sb.storage.from('media').upload(ruta, blob, { contentType: blob.type || 'image/jpeg' });
          if (eUp) throw eUp;
          datos.media_url = sb.storage.from('media').getPublicUrl(ruta).data.publicUrl;
        } else if (f.get('quitarImg')) datos.media_url = null;
        const { error } = post
          ? await sb.from('publicaciones').update(datos).eq('id', post.id)
          : await sb.from('publicaciones').insert({ ...datos, autor_id: st.uid });
        if (error) throw error;
        if (post && anterior && datos.media_url !== undefined && datos.media_url !== anterior) {
          const r = rutaMedia(anterior); if (r) sb.storage.from('media').remove([r]);
        }
        cerrarModal(); toast(post ? 'Publicación actualizada' : 'Publicado');
        alGuardar();
      } catch (err) { fallo(err, 'Publicación'); }
    });
  };
}

// =====================================================================
// CANCIONES
// =====================================================================
async function vistaCanciones(ctx) {
  cargando('Canciones');
  const [{ data, error }, rpart] = await Promise.all([
    conCache('canciones', sb.from('canciones').select(st.faltaV6 ? 'id, titulo, artista, tono_original' : 'id, titulo, artista, tono_original, ritmo').order('titulo')),
    conCache('partituras-idx', sb.from('partituras').select('cancion_id, instrumento')),
  ]);
  if (!ctx.vigente()) return;
  if (error) return fallo(error, 'Canciones');
  const filtro = ctx.q.get('b') || '';
  const partes = {};   // cancion_id -> Set(instrumentos con partitura)
  (rpart.data || []).forEach(p => (partes[p.cancion_id] ??= new Set()).add(p.instrumento));
  let soloPart = false, filtroRitmo = '', soloOlv = false, hist = st.historial || new Map();
  const usadaHace = (id, n) => { const d = haceDias(hist.get(id)?.ultima_vez); return d != null && d < n; };
  app.innerHTML = encabezado('Canciones', { sub: `${data.length} en el repertorio` }) + `
    <div class="buscador"><input id="busca" type="search" placeholder="Buscar por título o artista" value="${esc(filtro)}"></div>
    <div class="segmentado" id="segPart"><button data-p="0" class="activo">Todas</button>${st.faltaV6 ? '' : '<button data-p="rapida">⚡ Rápidas</button><button data-p="lenta">🕊️ Lentas</button>'}<button data-p="olv">💤 Sin usar</button><button data-p="1">📄 Partitura</button></div>
    <div class="lista" id="lista"></div>
    ${esAdmin() ? `<button class="fab" data-acc="nueva" aria-label="Nueva canción">+</button>` : ''}`;
  const pintar = () => {
    const q = normalizar($('#busca').value);
    const res = data.filter(c => (!q || normalizar(c.titulo + ' ' + (c.artista || '')).includes(q)) && (!soloPart || partes[c.id]) && (!filtroRitmo || c.ritmo === filtroRitmo) && (!soloOlv || !usadaHace(c.id, 90)));
    if (soloOlv) res.sort((a, b) => (hist.get(a.id)?.ultima_vez || '').localeCompare(hist.get(b.id)?.ultima_vez || ''));
    $('#lista').innerHTML = res.map(c => `
      <a class="item" href="#/cancion/${c.id}">
        <div class="info"><b>${ICON_RITMO[c.ritmo] ? `<span title="${esc(RITMOS[c.ritmo])}">${ICON_RITMO[c.ritmo]}</span> ` : ''}${c.artista === 'Medley' ? '<span title="Medley">🔗</span> ' : ''}${esc(c.titulo)}</b><small>${esc(c.artista || 'Sin artista')}${partes[c.id] ? ' · 📄 ' + [...partes[c.id]].map(i => ICON_INSTR[i] || '📄').join('') : ''}${hist.size ? ` · <span class="uso ${frescura(hist.get(c.id))}">🕒 ${esc(txtUltima(hist.get(c.id)?.ultima_vez))}</span>` : ''}</small></div>
        <span class="tono-pill">${esc(tonoTxt(c.tono_original))}</span>
      </a>`).join('') || `<div class="vacio"><span class="grande">🎵</span>${data.length ? 'Sin resultados.' : 'Aún no hay canciones.'}${!data.length && esAdmin() ? '<br>Toca <b>+</b> para agregar la primera.' : ''}</div>`;
  };
  pintar();
  cargarHistorial().then(h => { hist = h; if (ctx.vigente() && $('#lista')) pintar(); });
  app.oninput = e => { if (e.target.id === 'busca') { pintar(); history.replaceState(null, '', '#/canciones' + (e.target.value ? '?b=' + encodeURIComponent(e.target.value) : '')); } };
  app.onclick = e => {
    if (e.target.closest('[data-acc=nueva]')) return elegirNueva();
    const b = e.target.closest('[data-p]');
    if (b) { soloPart = b.dataset.p === '1'; soloOlv = b.dataset.p === 'olv'; filtroRitmo = RITMOS[b.dataset.p] ? b.dataset.p : ''; $('#segPart').querySelectorAll('button').forEach(x => x.classList.toggle('activo', x === b)); pintar(); }
  };
}

function elegirNueva() {
  const body = abrirModal('Agregar', `
    <div class="lista">
      <button type="button" class="item" data-nueva="cancion"><div class="info"><b>🎵 Canción nueva</b><small>Con su letra, acordes, tono y audio</small></div></button>
      <button type="button" class="item" data-nueva="medley"><div class="info"><b>🔗 Medley o mashup</b><small>Une partes de 2 o más canciones que ya están en el repertorio</small></div></button>
    </div>`);
  body.querySelector('.lista').onclick = e => {
    const b = e.target.closest('[data-nueva]');
    if (!b) return;
    if (b.dataset.nueva === 'medley') modalMedley(null); else modalCancion(null);
  };
}

// ---------- medleys ----------
const htmlMedley = c => `<div class="card medley-info">
  <b>🔗 Medley</b>
  <ol>${c.medley.map(p => `<li><a href="#/cancion/${esc(p.cancion_id)}">${esc(p.titulo || 'Canción')}</a>
    <small>${esc(p.nombres?.length ? p.nombres.join(', ') : 'Toda la canción')}${p.tono ? ' · ' + esc(tonoTxt(p.tono)) : ''}</small></li>`).join('')}</ol>
  ${esAdmin() ? '<button class="btn sm" data-acc="actualizar-medley">🔄 Actualizar letra desde las canciones</button>' : ''}
</div>`;

async function modalMedley(c) {
  const { data: todas, error } = await sb.from('canciones').select('id, titulo, artista, tono_original, letra, bpm, compas' + (st.faltaV6 ? '' : ', ritmo')).order('titulo');
  if (error) return fallo(error, 'Medley');
  const fuentes = todas.filter(x => x.artista !== 'Medley' && x.id !== c?.id);
  const porId = new Map(fuentes.map(x => [x.id, x]));
  let partes = (c?.medley || []).filter(p => porId.has(p.cancion_id)).map(p => ({ cancion_id: p.cancion_id, secciones: [...(p.secciones || [])], tono: p.tono || '' }));
  while (partes.length < 2) partes.push({ cancion_id: '', secciones: [], tono: '' });
  const body = abrirModal(c ? 'Editar medley' : 'Nuevo medley', `
    <form id="fMed">
      <p class="ayuda" style="margin-top:0">Une partes de 2 o más canciones sin crearlas de nuevo. De cada una elige solo lo que se canta y en qué tono.</p>
      <label>Nombre del medley</label>
      <input name="titulo" maxlength="150" value="${esc(c?.titulo || '')}" placeholder="Si lo dejas vacío, se usan los nombres de las canciones">
      <div id="medPartes"></div>
      <button type="button" class="btn sm" data-med="agregar">＋ Agregar canción</button>
      <label>Así queda</label>
      <div class="card med-prev" id="medPrev"></div>
      <div class="fila" style="margin-top:12px"><button type="button" class="btn" data-cerrar>Cancelar</button><button class="btn prim" type="submit">${c ? 'Guardar cambios' : 'Crear medley'}</button></div>
    </form>`);
  const form = $('#fMed', body);
  const opciones = sel => '<option value="">Elige una canción…</option>' + fuentes.map(x =>
    `<option value="${x.id}" ${x.id === sel ? 'selected' : ''}>${esc(x.titulo)}${x.artista ? ' · ' + esc(x.artista) : ''}</option>`).join('');
  const vista = () => {
    const txt = componerMedley(partes.filter(p => p.cancion_id), porId);
    $('#medPrev', body).innerHTML = txt ? renderLetra(txt, { acordes: ajustes.acordes, latino: ajustes.latino }) : '<p class="ayuda" style="margin:0">Elige las canciones para ver cómo queda.</p>';
  };
  const pintar = () => {
    $('#medPartes', body).innerHTML = partes.map((p, i) => {
      const src = porId.get(p.cancion_id);
      const secs = src ? seccionesDe(src.letra || '') : [];
      return `<div class="card med-parte" data-i="${i}">
        <div class="med-fila"><b>${i + 1}.</b>
          <select data-med="cancion" aria-label="Canción ${i + 1}">${opciones(p.cancion_id)}</select>
          <button type="button" class="btn-ico" data-med="subir" ${i === 0 ? 'disabled' : ''} aria-label="Subir">↑</button>
          <button type="button" class="btn-ico" data-med="bajar" ${i === partes.length - 1 ? 'disabled' : ''} aria-label="Bajar">↓</button>
          <button type="button" class="btn-ico" data-med="quitar" aria-label="Quitar">×</button>
        </div>
        ${src ? `
          <label>Tono de esta parte</label>
          <select data-med="tono">${opcionesTono(p.tono || src.tono_original, TODOS_LOS_TONOS, 'Como está escrita')}</select>
          ${parseTono(src.tono_original) ? '' : '<p class="ayuda" style="margin:4px 0 0">Esta canción no tiene tono original: sus acordes quedan como están escritos.</p>'}
          <label>Partes que se cantan</label>
          ${secs.length ? `<div class="med-secs">${secs.map((s, k) => `<label class="check"><input type="checkbox" data-med="sec" value="${k}" ${p.secciones.includes(k) ? 'checked' : ''}> ${esc(s.nombre)}</label>`).join('')}</div>
          <p class="ayuda" style="margin:4px 0 0">${p.secciones.length ? `${p.secciones.length} de ${secs.length} partes` : 'Si no marcas ninguna, va la canción completa.'}</p>`
          : '<p class="ayuda">Esta canción no tiene letra cargada.</p>'}` : ''}
      </div>`;
    }).join('');
    vista();
  };
  form.onchange = e => {
    const el = e.target, card = el.closest('.med-parte');
    if (!card) return;
    const p = partes[+card.dataset.i];
    if (el.dataset.med === 'cancion') { p.cancion_id = el.value; p.secciones = []; p.tono = porId.get(el.value)?.tono_original || ''; pintar(); }
    else if (el.dataset.med === 'tono') { p.tono = el.value; vista(); }
    else if (el.dataset.med === 'sec') { p.secciones = [...card.querySelectorAll('[data-med=sec]:checked')].map(x => +x.value); pintar(); }
  };
  form.onclick = e => {
    const b = e.target.closest('button[data-med]');
    if (!b) return;
    const i = +b.closest('.med-parte')?.dataset.i;
    const acc = b.dataset.med;
    if (acc === 'agregar') partes.push({ cancion_id: '', secciones: [], tono: '' });
    else if (acc === 'quitar') partes.splice(i, 1);
    else if (acc === 'subir' && i > 0) [partes[i - 1], partes[i]] = [partes[i], partes[i - 1]];
    else if (acc === 'bajar' && i < partes.length - 1) [partes[i + 1], partes[i]] = [partes[i], partes[i + 1]];
    else return;
    pintar();
  };
  form.onsubmit = async e => {
    e.preventDefault();
    const usadas = partes.filter(p => p.cancion_id);
    if (usadas.length < 2) return toast('Elige al menos 2 canciones', true);
    await ocupado(form.querySelector('[type=submit]'), () => guardarMedley(c, usadas, form.titulo.value.trim(), porId));
  };
  pintar();
}

/** Datos que se guardan del medley (se guarda también la letra ya unida, para que funcione en todo: en vivo, sin internet, programa). */
function datosMedley(partes, porId) {
  return partes.map(p => {
    const src = porId.get(p.cancion_id);
    const secs = seccionesDe(src.letra || '');
    return { cancion_id: p.cancion_id, titulo: src.titulo, secciones: p.secciones || [],
      nombres: (p.secciones || []).map(k => secs[k]?.nombre).filter(Boolean),
      tono: parseTono(p.tono) ? p.tono : (parseTono(src.tono_original) ? src.tono_original : null) };
  });
}

async function guardarMedley(c, partes, titulo, porId) {
  const primera = porId.get(partes[0].cancion_id);
  const medley = datosMedley(partes, porId);
  const datos = {
    titulo: titulo || medley.map(p => p.titulo).join(' / ').slice(0, 150),
    artista: 'Medley',
    tono_original: medley[0].tono,
    bpm: primera.bpm || null,
    compas: primera.compas || null,
    letra: componerMedley(medley, porId),
    medley,
  };
  if (!st.faltaV6) datos.ritmo = primera.ritmo || null;
  const q = c
    ? sb.from('canciones').update(datos).eq('id', c.id).select('id').single()
    : sb.from('canciones').insert({ ...datos, creado_por: st.uid }).select('id').single();
  const { data, error } = await q;
  if (error) {
    if (/medley/.test(error.message || '')) return toast('Falta activar los medleys: ejecuta supabase/020_actividades_medleys.sql en Supabase', true);
    return fallo(error, 'Medley');
  }
  cerrarModal(); toast(c ? 'Medley actualizado' : 'Medley creado');
  if (c) rutear(); else location.hash = '#/cancion/' + data.id;
}

async function actualizarMedley(c) {
  const ids = c.medley.map(p => p.cancion_id);
  const { data, error } = await sb.from('canciones').select('id, titulo, tono_original, letra').in('id', ids);
  if (error) return fallo(error, 'Medley');
  const porId = new Map(data.map(x => [x.id, x]));
  const partes = c.medley.filter(p => porId.has(p.cancion_id));
  if (!partes.length) return toast('Las canciones de este medley ya no existen', true);
  const medley = datosMedley(partes, porId);
  const { error: e2 } = await sb.from('canciones').update({ letra: componerMedley(medley, porId), medley }).eq('id', c.id);
  if (e2) return fallo(e2, 'Medley');
  toast(partes.length < c.medley.length ? 'Letra actualizada (se quitó una canción que ya no existe)' : 'Letra del medley actualizada');
  rutear();
}

function modalCancion(c) {
  const x = c || {};
  const body = abrirModal(c ? 'Editar canción' : 'Nueva canción', `
    <form id="fCan">
      <label>Título</label><input name="titulo" required maxlength="150" value="${esc(x.titulo)}">
      <label>Artista / autor</label><input name="artista" maxlength="120" value="${esc(x.artista)}">
      <div class="fila">
        <div><label>Tono original</label><select name="tono_original">${opcionesTono(x.tono_original)}</select></div>
        <div><label>BPM</label><input name="bpm" type="number" min="30" max="260" inputmode="numeric" value="${esc(x.bpm)}"></div>
        <div><label>Compás</label><input name="compas" maxlength="10" placeholder="4/4" value="${esc(x.compas)}"></div>
      </div>
      ${st.faltaV6 ? '' : `<label>Ritmo</label><select name="ritmo"><option value="">Sin definir</option>${Object.entries(RITMOS).map(([k, v]) =>
        `<option value="${k}" ${x.ritmo === k ? 'selected' : ''}>${v}</option>`).join('')}</select>`}
      <label>Letra con acordes</label>
      <div class="segmentado" id="eaModos">
        <button type="button" data-modo="texto" class="activo">✏️ Escribir</button>
        <button type="button" data-modo="tocar">👆 Tocar acordes</button>
      </div>
      <div class="ea-teclas" id="eaTeclas"></div>
      <textarea class="letra" name="letra" spellcheck="false" placeholder="Escribe o pega la letra aquí.

Coro:
Cuan grande es Él…">${esc(x.letra)}</textarea>
      <div class="ea-tocar letra" id="eaTocar" hidden></div>
      <p class="ayuda" id="eaAyuda"></p>
      <label>Video de referencia (YouTube)</label>
      <input name="video_url" type="url" inputmode="url" value="${esc(x.video_url)}" placeholder="https://youtu.be/…">
      <label>🎧 Audio de referencia (MP3)</label>
      ${x.audio_url ? `<p class="ayuda" style="margin:0 0 6px">Esta canción ya tiene audio. Sube otro para reemplazarlo.
        <label class="check" style="margin-top:4px"><input type="checkbox" name="quitar_audio"> Quitar el audio</label></p>` : ''}
      <input name="audio" type="file" accept="audio/*,.mp3,.m4a,.wav">
      <div class="fila">
        <div><label>Tono del audio</label><select name="audio_tono">${opcionesTono(x.audio_tono || x.tono_original, TODOS_LOS_TONOS, 'Igual al original')}</select></div>
        <div><label>BPM del audio</label><input name="audio_bpm" type="number" min="30" max="260" inputmode="numeric" value="${esc(x.audio_bpm || x.bpm || '')}"></div>
      </div>
      <p class="ayuda">Súbelo tal como suena en el disco (hasta 20 MB). Cada quien lo podrá escuchar en el tono de la canción y cambiarle el tempo.</p>
      <button class="btn prim blk" type="submit">${c ? 'Guardar cambios' : 'Crear canción'}</button>
    </form>`);
  const form = $('#fCan', body);
  const ta = form.letra;
  const zona = $('#eaTocar', body);
  let modo = 'texto';
  let sel = null;            // { pos } | { ini, fin } (acorde seleccionado)
  let cursor = ta.value.length;
  ['click', 'keyup', 'input', 'select'].forEach(ev => ta.addEventListener(ev, () => (cursor = ta.selectionStart)));

  const tonoBase = () => form.tono_original.value || primerAcorde(ta.value) || 'G';
  const ayuda = () => {
    $('#eaAyuda', body).innerHTML = modo === 'texto'
      ? 'Pon el cursor donde va el acorde y toca un botón de arriba. También puedes pegar canciones con los acordes en la línea de arriba. Una línea que termina en <b>:</b> (ej. <b>Coro:</b>) se muestra como sección.'
      : sel?.ini !== undefined ? 'Acorde seleccionado: toca la letra a donde lo quieres mover (o usa ‹ ›), otro botón para cambiarlo o 🗑 para quitarlo.'
      : sel ? 'Ahora toca el acorde de arriba. Usa ‹ › para correr la posición letra por letra.'
      : 'Toca la letra exacta donde cambia el acorde y luego el acorde. Para mover uno, tócalo y luego toca la letra nueva.';
  };

  const pintarTeclas = () => {
    const t = tonoBase();
    const { diatonicos, extras } = acordesDelTono(t);
    const btn = (ch, cls = '') => `<button type="button" class="ea-k ${cls}" data-ch="${esc(ch)}">${esc(cifrado(ch, ajustes.latino))}</button>`;
    $('#eaTeclas', body).innerHTML = `
      <div class="ea-fila"><small>Tono ${esc(tonoTxt(t))}</small>${diatonicos.map(ch => btn(ch)).join('')}</div>
      <div class="ea-fila">${extras.map(ch => btn(ch, 'sec')).join('')}
        <button type="button" class="ea-k sec" data-otro>Otro…</button>
        ${modo === 'tocar' && sel?.ini !== undefined ? '<button type="button" class="ea-k peligro" data-quitar>🗑 Quitar</button>' : ''}
        ${modo === 'tocar' && sel ? '<button type="button" class="ea-k sec" data-mover="-1">‹</button><button type="button" class="ea-k sec" data-mover="1">›</button>' : ''}
      </div>`;
  };

  // ---- Modo tocar: se ve como la canción final (acorde encima de la letra) y cada letra se puede tocar ----
  const pintarZona = () => {
    const txt = ta.value;
    let html = '', base = 0;
    const letra = (c, pos) => `<span class="ea-c${sel?.pos === pos ? ' sel' : ''}" data-pos="${pos}">${c === ' ' ? '&nbsp;' : esc(c)}</span>`;
    for (const linea of txt.split('\n')) {
      if (!linea.trim()) { html += '<div class="l-vacia"></div>'; base += linea.length + 1; continue; }
      // partes: acorde (o nada) + texto que le sigue hasta el próximo acorde
      const partes = [];
      const re = /\[([^\]]*)\]/g; let m, ultimo = 0, acorde = null;
      while ((m = re.exec(linea))) {
        if (m.index > ultimo || acorde) partes.push({ acorde, ini: ultimo, txt: linea.slice(ultimo, m.index) });
        acorde = { ini: base + m.index, fin: base + re.lastIndex, nombre: m[1] };
        ultimo = re.lastIndex;
      }
      partes.push({ acorde, ini: ultimo, txt: linea.slice(ultimo) });
      let fila = '';
      for (const p of partes) {
        const chip = p.acorde ? `<button type="button" class="ea-ch${sel?.ini === p.acorde.ini ? ' sel' : ''}" data-ini="${p.acorde.ini}" data-fin="${p.acorde.fin}">${esc(cifrado(p.acorde.nombre, ajustes.latino))}</button>` : '';
        const palabras = [...p.txt.matchAll(/\S*\s*/g)].filter(x => x[0]);
        if (!palabras.length) { fila += `<span class="ea-seg"><span class="ea-chrow">${chip}</span><span class="ea-ly">&nbsp;</span></span>`; continue; }
        palabras.forEach((w, i) => {
          const ini = base + p.ini + w.index;
          fila += `<span class="ea-seg"><span class="ea-chrow">${i === 0 ? chip : ''}</span><span class="ea-ly">${[...w[0]].map((c, k) => letra(c, ini + k)).join('')}</span></span>`;
        });
      }
      const finLinea = base + linea.length;
      fila += `<span class="ea-seg"><span class="ea-chrow"></span><span class="ea-ly"><span class="ea-c ea-fin${sel?.pos === finLinea ? ' sel' : ''}" data-pos="${finLinea}" title="Final de la línea">·</span></span></span>`;
      html += `<div class="ea-l">${fila}</div>`;
      base += linea.length + 1;
    }
    zona.innerHTML = html || '<p class="ayuda">Primero escribe o pega la letra en "Escribir".</p>';
  };
  /** Pone el acorde [ini,fin) en la posición pos (contada en el texto actual). */
  const moverAcorde = (ini, fin, pos) => {
    const v = ta.value, tok = v.slice(ini, fin);
    const sinEl = v.slice(0, ini) + v.slice(fin);
    const p = pos > ini ? pos - tok.length : pos;
    ta.value = sinEl.slice(0, p) + tok + sinEl.slice(p);
    return { ini: p, fin: p + tok.length };
  };

  const refrescar = () => { pintarTeclas(); if (modo === 'tocar') pintarZona(); ayuda(); };

  const insertar = ch => {
    const v = ta.value;
    if (modo === 'texto') {
      const p = Math.min(cursor, v.length);
      ta.value = v.slice(0, p) + `[${ch}]` + v.slice(p);
      cursor = p + ch.length + 2;
      if (!matchMedia('(pointer: coarse)').matches) { ta.focus(); ta.setSelectionRange(cursor, cursor); }
      return;
    }
    if (!sel) return toast('Primero toca la palabra donde va el acorde');
    if (sel.ini !== undefined) ta.value = v.slice(0, sel.ini) + `[${ch}]` + v.slice(sel.fin);
    else ta.value = v.slice(0, sel.pos) + `[${ch}]` + v.slice(sel.pos);
    sel = null;
    refrescar();
  };

  $('#eaModos', body).onclick = e => {
    const b = e.target.closest('[data-modo]');
    if (!b) return;
    modo = b.dataset.modo; sel = null;
    body.querySelectorAll('[data-modo]').forEach(x => x.classList.toggle('activo', x === b));
    if (modo === 'tocar') {
      const conv = aCorchetes(ta.value);
      if (conv !== ta.value) { ta.value = conv; toast('Acomodé los acordes de la línea de arriba dentro de la letra'); }
    }
    ta.hidden = modo === 'tocar';
    zona.hidden = modo !== 'tocar';
    refrescar();
  };
  $('#eaTeclas', body).onmousedown = e => e.preventDefault();   // no quitar el foco del texto
  $('#eaTeclas', body).onclick = e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.ch) insertar(b.dataset.ch);
    else if (b.hasAttribute('data-otro')) {
      const ch = (prompt('Escribe el acorde (ej: C#m7, G/B, Dsus4):') || '').trim();
      if (!ch) return;
      if (!esAcorde(ch)) return toast('Ese acorde no lo reconozco', true);
      insertar(ch);
    } else if (b.hasAttribute('data-quitar') && sel?.ini !== undefined) {
      ta.value = ta.value.slice(0, sel.ini) + ta.value.slice(sel.fin);
      sel = null; refrescar();
    } else if (b.dataset.mover && sel?.ini !== undefined) {
      // correr el acorde seleccionado una letra (sin pasar de renglón)
      const v = ta.value, paso = +b.dataset.mover;
      const sinEl = v.slice(0, sel.ini) + v.slice(sel.fin);
      let p = sel.ini + paso;
      if (paso > 0 && sinEl[sel.ini] === '[') p = sinEl.indexOf(']', sel.ini) + 1;
      if (paso < 0 && sinEl[p] === ']') p = sinEl.lastIndexOf('[', p);
      const cruza = sinEl[paso > 0 ? sel.ini : p] === '\n';
      if (p >= 0 && p <= sinEl.length && !cruza) {
        const tok = v.slice(sel.ini, sel.fin);
        ta.value = sinEl.slice(0, p) + tok + sinEl.slice(p);
        sel = { ini: p, fin: p + tok.length };
      }
      refrescar();
    } else if (b.dataset.mover && sel?.pos !== undefined) {
      const v = ta.value, paso = +b.dataset.mover;
      let nuevo = sel.pos + paso;
      // saltar por encima de un acorde completo
      if (paso > 0 && v[sel.pos] === '[') nuevo = v.indexOf(']', sel.pos) + 1;
      if (paso < 0 && v[nuevo] === ']') nuevo = v.lastIndexOf('[', nuevo);
      const cruzaLinea = v[paso > 0 ? sel.pos : nuevo] === '\n';
      if (nuevo >= 0 && nuevo <= v.length && !cruzaLinea) sel = { pos: nuevo };
      refrescar();
    }
  };
  zona.onclick = e => {
    const ch = e.target.closest('.ea-ch');
    const c = e.target.closest('[data-pos]');
    if (ch) sel = sel?.ini === +ch.dataset.ini ? null : { ini: +ch.dataset.ini, fin: +ch.dataset.fin };
    else if (c && sel?.ini !== undefined) {
      // con un acorde seleccionado, tocar una letra lo mueve ahí
      const pos = +c.dataset.pos;
      if (pos !== sel.ini && pos !== sel.fin) moverAcorde(sel.ini, sel.fin, pos);
      sel = null;
    }
    else if (c) sel = sel?.pos === +c.dataset.pos ? null : { pos: +c.dataset.pos };
    else return;
    refrescar();
  };
  form.tono_original.onchange = pintarTeclas;
  refrescar();

  form.onsubmit = e => {
    e.preventDefault();
    ocupado(form.querySelector('[type=submit]'), async () => {
      const f = Object.fromEntries(new FormData(form));
      const datos = {
        titulo: f.titulo.trim(),
        artista: f.artista.trim() || null,
        tono_original: f.tono_original || primerAcorde(f.letra) || null,
        bpm: f.bpm ? parseInt(f.bpm, 10) : null,
        compas: f.compas.trim() || null,
        letra: f.letra,
        video_url: urlSegura(f.video_url.trim()) || null,
        ...(st.faltaV6 ? {} : { ritmo: f.ritmo || null }),
      };
      if (datos.tono_original && !parseTono(datos.tono_original)) datos.tono_original = null;
      // ---- audio de referencia ----
      const archivo = form.audio.files?.[0];
      const audioTono = parseTono(f.audio_tono) ? f.audio_tono : null;
      const audioBpm = f.audio_bpm ? parseInt(f.audio_bpm, 10) : null;
      let rutaVieja = null;
      if (archivo) {
        if (archivo.size > 20 * 1024 * 1024) return toast('El audio pesa más de 20 MB. Usa un MP3 más liviano.', true);
        const ext = (archivo.name.split('.').pop() || 'mp3').toLowerCase().replace(/[^a-z0-9]/g, '') || 'mp3';
        const ruta = `${st.uid}/${Date.now()}.${ext}`;
        const { error: eUp } = await sb.storage.from('audios').upload(ruta, archivo, { contentType: archivo.type || 'audio/mpeg' });
        if (eUp) {
          if (/bucket|not found/i.test(eUp.message || '')) return toast(esAdmin() ? 'Ejecuta supabase/012_audio_referencia.sql en Supabase' : 'Los audios aún no están activados', true);
          return fallo(eUp, 'Audio');
        }
        Object.assign(datos, { audio_url: sb.storage.from('audios').getPublicUrl(ruta).data.publicUrl, audio_ruta: ruta, audio_tono: audioTono, audio_bpm: audioBpm });
        rutaVieja = x.audio_ruta || null;
      } else if (x.audio_url) {
        if (f.quitar_audio) { Object.assign(datos, { audio_url: null, audio_ruta: null, audio_tono: null, audio_bpm: null }); rutaVieja = x.audio_ruta || null; }
        else Object.assign(datos, { audio_tono: audioTono, audio_bpm: audioBpm });
      }
      const q = c
        ? sb.from('canciones').update(datos).eq('id', c.id).select('id').single()
        : sb.from('canciones').insert({ ...datos, creado_por: st.uid }).select('id').single();
      const { data, error } = await q;
      if (error) {
        if (/audio_/.test(error.message || '')) return toast(esAdmin() ? 'Ejecuta supabase/012_audio_referencia.sql en Supabase' : 'Los audios aún no están activados', true);
        return fallo(error, 'Canción');
      }
      if (rutaVieja) sb.storage.from('audios').remove([rutaVieja]);
      cerrarModal(); toast(c ? 'Canción actualizada' : 'Canción creada');
      if (c) rutear(); else location.hash = '#/cancion/' + data.id;
    });
  };
}

async function vistaCancion(ctx) {
  cargando('Canción', { atras: '#/canciones' });
  const id = ctx.id;
  const setId = ctx.q.get('set');
  const [rc, rn, rt, rs, rp] = await Promise.all([
    conCache('cancion:' + id, sb.from('canciones').select('*').eq('id', id).maybeSingle()),
    conCache('notas:' + id, sb.from('notas_cancion').select('*').eq('cancion_id', id)),
    conCache('tonos:' + id, sb.from('tonos_cantante').select('*').eq('cancion_id', id)),
    setId ? conCache('items:' + setId, sb.from('setlist_items').select(selItems()).eq('setlist_id', setId).order('orden')) : Promise.resolve({ data: null }),
    conCache('partituras:' + id, sb.from('partituras').select('*').eq('cancion_id', id).order('created_at')),
  ]);
  if (!ctx.vigente()) return;
  const err = rc.error || rn.error || rt.error || rs.error;
  if (err) return fallo(err, 'Canción');
  const usoC = (await cargarHistorial()).get(id);
  if (!ctx.vigente()) return;
  const c = rc.data;
  if (!c) { app.innerHTML = encabezado('Canción', { atras: '#/canciones' }) + '<div class="vacio">Esta canción ya no existe.</div>'; return; }

  const notas = Object.fromEntries((rn.data || []).map(n => [n.instrumento, n]));
  const partituras = rp.error ? [] : (rp.data || []);
  const ordenPart = p => (p.instrumento === st.perfil.instrumento ? 0 : p.instrumento === 'bateria' ? 1 : 2);
  partituras.sort((a, b) => ordenPart(a) - ordenPart(b));
  const tonos = (rt.data || []).sort((a, b) => nombreDe(a.cantante_id).localeCompare(nombreDe(b.cantante_id)));
  const items = rs.data;
  const idx = items ? Math.max(0, items.findIndex((it, i) => it.cancion_id === id && (ctx.q.get('i') == null || i === +ctx.q.get('i')))) : -1;
  const itemSet = items?.[idx];
  const vivo = !!(setId && ctx.q.get('vivo') === '1' && !st.faltaV2);
  const volverMis = ctx.q.get('volver') === 'mis';
  const irItem = i => { const it = items[i]; return `#/cancion/${it.cancion_id}?set=${setId}&i=${i}${it.tono ? '&tono=' + encodeURIComponent(it.tono) : ''}${vivo ? '&vivo=1' : ''}${volverMis ? '&volver=mis' : ''}`; };

  const original = parseTono(c.tono_original) ? c.tono_original : null;
  const menor = !!parseTono(original)?.menor;
  let semis = 0;
  // En un día, manda el tono guardado en el repertorio (así se ve al instante cualquier cambio)
  const pedido = itemSet?.tono || ctx.q.get('tono');
  if (original && pedido && parseTono(pedido)) semis = distancia(original, pedido);
  let tabNota = NOTAS_TABS[st.perfil.instrumento] ? st.perfil.instrumento : 'general';
  let editandoNota = false;

  const tonoActual = () => (original ? transponerTono(original, semis) : null);

  // ---- audio de referencia: suena en el tono elegido arriba y con el tempo que cada quien quiera ----
  const tonoAudio = parseTono(c.audio_tono) ? c.audio_tono : original;
  const bpmAudio = c.audio_bpm || c.bpm || null;
  let bpmMeta = bpmAudio, tempoLibre = 1, rep = null, rafAudio = 0;
  const semisAudio = () => (tonoAudio && tonoActual() ? distancia(tonoAudio, tonoActual()) : semis);
  const tempoAudio = () => (bpmAudio ? bpmMeta / bpmAudio : tempoLibre);
  const mmss = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
  const progresoAudio = () => {
    const box = $('#audioRef');
    if (!box || !rep) return;
    const e = rep.estado(), real = x => x / (e.tempo || 1);
    const prog = box.querySelector('.ar-prog'), tiempo = box.querySelector('.ar-tiempo');
    if (prog) prog.style.width = (e.dur ? (e.pos / e.dur) * 100 : 0) + '%';
    if (tiempo) tiempo.textContent = `${mmss(real(e.pos))} / ${mmss(real(e.dur))}`;
  };
  const pintarAudio = () => {
    const box = $('#audioRef');
    if (!box) return;
    const e = rep?.estado() || {};
    const s = semisAudio(), sonando = tonoActual() || '';
    const tempoTxt = bpmAudio ? `${bpmMeta} BPM` : `${Math.round(tempoLibre * 100)} %`;
    const cambiado = bpmAudio ? bpmMeta !== bpmAudio : tempoLibre !== 1;
    box.innerHTML = `
      <div class="ar-cab"><b>🎧 Audio de referencia</b>${e.procesando ? '<small>Preparando…</small>' : e.cargando ? '<small>Cargando…</small>' : ''}</div>
      <div class="ar-fila">
        <button class="btn-ico ar-play" data-acc="ar-play" aria-label="${e.tocando ? 'Pausar' : 'Reproducir'}">${e.cargando ? '<span class="spinner sm"></span>' : e.tocando ? '⏸' : '▶'}</button>
        <div class="ar-barra" data-acc="ar-ir" role="slider" aria-label="Posición"><div class="ar-prog"></div></div>
        <span class="ar-tiempo">0:00 / 0:00</span>
      </div>
      <div class="ar-fila ar-ajustes">
        <span class="ar-tono">Tono <b>${esc(tonoTxt(sonando) || (s > 0 ? '+' + s : s))}</b>${s ? `<small>${s > 0 ? '+' : ''}${s} st</small>` : '<small>original</small>'}</span>
        <span class="ar-tempo">
          <button class="btn-ico sm" data-acc="ar-tempo" data-d="-1" aria-label="Más lento">−</button>
          <button class="ar-bpm" data-acc="ar-tempo-escribir" title="Escribir tempo">${tempoTxt}</button>
          <button class="btn-ico sm" data-acc="ar-tempo" data-d="1" aria-label="Más rápido">+</button>
          ${cambiado ? `<button class="btn sm" data-acc="ar-tempo-orig">Original${bpmAudio ? ' ' + bpmAudio : ''}</button>` : ''}
        </span>
      </div>
      ${e.error ? `<p class="ayuda" style="color:var(--peligro);margin:6px 0 0">${esc(e.error)}</p>` : '<p class="ayuda ar-ayuda">El tono sigue al que elijas arriba.</p>'}`;
    progresoAudio();
    rep?.ajustar({ semis: s, tempo: tempoAudio() });
  };
  const animarAudio = () => {
    cancelAnimationFrame(rafAudio);
    const paso = () => { progresoAudio(); if (rep?.estado().tocando) rafAudio = requestAnimationFrame(paso); };
    paso();
  };
  st.limpiar.push(() => { cancelAnimationFrame(rafAudio); rep?.parar(); });
  const puedeTonos = () => esAdmin() || st.perfil.instrumento === 'voz' || tonos.some(t => t.cantante_id === st.uid);

  const pintar = () => {
    const actual = tonoActual();
    const bem = actual ? usaBemoles(actual) : false;
    const verCifrado = ajustes.vista === 'cifrado' && !!(c.letra || c.cifrado || esAdmin());
    const meta = [
      c.artista ? `<span class="tag">${esc(c.artista)}</span>` : '',
      original ? `<span class="tag">Original: ${esc(tonoTxt(original))}</span>` : '',
      c.bpm ? `<span class="tag">${c.bpm} BPM</span>` : '',
      c.compas ? `<span class="tag">${esc(c.compas)}</span>` : '',
      usoC ? `<span class="tag uso-tag ${frescura(usoC)}">🕒 ${esc(txtUltima(usoC.ultima_vez))} · ${usoC.veces_90d}× en 3 meses</span>` : '',
      ritmoDe(itemSet) || c.ritmo ? `<span class="tag">${esc(RITMOS[ritmoDe(itemSet) || c.ritmo])}</span>` : '',
      itemSet?.cantante_id ? `<span class="tag ok">🎤 ${esc(nombreDe(itemSet.cantante_id))}</span>` : '',
    ].join('');
    const lista = menor ? TONOS_MENORES : TONOS_MAYORES;
    const derecha = esAdmin() ? `<button class="btn-ico" data-acc="editar" aria-label="Editar">✏️</button>` : '';
    const miInstr = st.perfil.instrumento;
    const misNotas = [notas.general?.contenido ? ['General', notas.general.contenido] : null,
      miInstr !== 'general' && notas[miInstr]?.contenido ? [NOTAS_TABS[miInstr], notas[miInstr].contenido] : null].filter(Boolean);
    app.innerHTML = encabezado(c.titulo, { atras: volverMis ? '#/mis' : setId ? `#/dia/${setId}` : '#/canciones', derecha }) + `
      ${vivo ? `<button class="chip vivo ${st.seguirVivo ? 'activo' : ''}" data-acc="seguir" style="margin-bottom:10px">
        <span class="punto-vivo"></span>${st.seguirVivo ? (esAdmin() ? 'En vivo · tú controlas' : 'Siguiendo en vivo') : 'Libre · toca para volver al en vivo'}</button>` : ''}
      <div class="cancion-meta">${meta}</div>
      ${Array.isArray(c.medley) && c.medley.length ? htmlMedley(c) : ''}
      ${itemSet?.notas ? `<div class="card" style="padding:10px 12px">📝 ${esc(itemSet.notas)}</div>` : ''}
      <div class="controles">
        <div class="tono-actual" role="group" aria-label="Tono">
          <button class="btn-ico" data-acc="bajar" aria-label="Bajar medio tono">−</button>
          ${original
            ? `<select id="selTono" class="sel-tono" aria-label="Tono">${lista.map(t => `<option value="${t}" ${t === actual ? 'selected' : ''}>${esc(tonoTxt(t))}</option>`).join('')}</select>`
            : `<span class="tono-pill">${semis > 0 ? '+' : ''}${semis}</span>`}
          <button class="btn-ico" data-acc="subir" aria-label="Subir medio tono">+</button>
        </div>
        ${original ? (() => {
          const ops = [{ v: 'o', t: original, txt: `${tonoTxt(original)} · Original` },
            ...tonos.filter(t => parseTono(t.tono)).map(t => ({ v: 'c:' + t.cantante_id, t: t.tono, id: t.cantante_id,
              txt: `${tonoTxt(t.tono)} · ${nombreDe(t.cantante_id)}${itemSet?.cantante_id === t.cantante_id ? ' (hoy)' : ''}` }))];
          const coincide = o => distancia(original, o.t) === semis;
          const sel = ops.find(o => o.id && o.id === itemSet?.cantante_id && coincide(o))
            || (semis === 0 ? ops[0] : ops.find(o => o.id && coincide(o)));
          return `<label class="sel-cant${sel && sel.v !== 'o' ? ' activo' : ''}">
            <span aria-hidden="true">🎤</span>
            <select id="selCant" aria-label="Tono por cantante">
              ${ops.map(o => `<option value="${esc(o.v)}" ${o === sel ? 'selected' : ''}>${esc(o.txt)}</option>`).join('')}
              ${sel ? '' : '<option value="" selected disabled>Tono libre</option>'}
              ${puedeTonos() ? `<option value="+">${tonos.length ? '✏️ Editar tonos…' : '＋ Guardar mi tono…'}</option>` : ''}
            </select></label>`;
        })() : ''}
      </div>
      ${htmlMetro(c)}
      ${c.audio_url ? '<div class="card audio-ref" id="audioRef"></div>' : ''}
      ${original ? `
      ${setId && itemSet && esAdmin() && actual && actual !== (itemSet.tono || original) ? `<div class="card guardar-tono">
        <span>Tono de este día: <b>${esc(tonoTxt(itemSet.tono || original))}</b> → <b>${esc(tonoTxt(actual))}</b></span>
        <button class="btn prim sm" data-acc="guardar-tono-dia">💾 Guardar${itemSet.cantante_id ? ` para ${esc(nombreCorto(itemSet.cantante_id))}` : ''}</button>
      </div>` : ''}` : (esAdmin() ? `<p class="ayuda">Define el tono original (✏️) para poder guardar tonos por cantante.</p>` : '')}
      ${misNotas.map(([k, v]) => `<div class="card nota-mia"><b>📝 ${esc(k)}:</b> ${esc(v)}</div>`).join('')}
      ${partituras.some(p => p.instrumento === miInstr) ? `<button class="btn sm" style="margin-bottom:10px" data-acc="ver-part" data-instr="${esc(miInstr)}">📄 Ver mi partitura (${esc(INSTRUMENTOS[miInstr] || miInstr)})</button>` : ''}
      <div class="barra-vista">
      ${c.letra || c.cifrado || esAdmin() ? `<div class="segmentado vista-tg">
        <button data-acc="vista" data-v="letra" class="${verCifrado ? '' : 'activo'}">📝 Letra</button>
        <button data-acc="vista" data-v="cifrado" class="${verCifrado ? 'activo' : ''}">🎼 Cifrado</button>
        ${verCifrado && esAdmin() ? '<button data-acc="editar-cifrado">✏️ Ajustar</button>' : ''}
      </div>` : ''}
      ${c.letra || c.cifrado ? `<span class="ov-fuente" role="group" aria-label="Opciones de lectura">
          ${verCifrado ? '' : `<button class="btn-ico sm ${ajustes.acordes ? 'activo' : ''}" data-acc="acordes" aria-pressed="${ajustes.acordes}" title="Mostrar u ocultar acordes">🎸</button>`}
          <button class="btn-ico sm" data-acc="fuente-" aria-label="Letra más pequeña">A−</button>
          <button class="btn-ico sm" data-acc="fuente+" aria-label="Letra más grande">A+</button>
          <button class="btn-ico sm" data-acc="pdf" aria-label="Descargar en PDF" title="Descargar en PDF">⬇</button>
        </span>` : ''}
      </div>
      ${verCifrado ? (() => {
        const texto = c.cifrado || generarCifrado(c.letra);
        const grilla = texto ? renderCifrado(texto, { semis, bemoles: bem, latino: ajustes.latino }) : '';
        return `<div class="letra cf-wrap" style="--fuente-letra:${ajustes.fuente}px">
          <div class="cf-top"><span>${esc(c.compas || '4/4')}</span><b>${esc(c.titulo)}</b><span>${actual ? esc(tonoTxt(actual)) : ''}${c.bpm ? ` · ${c.bpm} bpm` : ''}</span></div>
          ${grilla || `<div class="vacio">${c.letra ? 'La letra no tiene acordes para armar el cifrado.' : 'Esta canción aún no tiene cifrado.'}${esAdmin() ? '<br>Toca <b>✏️ Ajustar</b> para escribirlo, importarlo de iReal Pro o sacarlo de un audio.' : ''}</div>`}
          ${grilla && !c.cifrado ? `<p class="ayuda">Vista automática: 1 acorde = 1 compás.${esAdmin() ? ' Toca <b>✏️ Ajustar</b> para corregirla.' : ''}</p>` : ''}
        </div>`;
      })() : `<div class="letra ${ajustes.acordes ? '' : 'sin-acordes'}" style="--fuente-letra:${ajustes.fuente}px">
        ${c.letra ? renderLetra(c.letra, { semis, bemoles: bem, acordes: ajustes.acordes, latino: ajustes.latino }) : '<div class="vacio">Sin letra todavía.</div>'}
      </div>`}
      <div class="seccion-t">Notas por instrumento</div>
      <div class="segmentado">${Object.entries(NOTAS_TABS).map(([k, v]) =>
        `<button data-acc="tab" data-tab="${k}" class="${k === tabNota ? 'activo' : ''}">${esc(v)}${notas[k]?.contenido ? ' •' : ''}</button>`).join('')}</div>
      <div class="notas-instr">${editandoNota
        ? `<textarea id="txtNota" maxlength="4000" placeholder="Ej: entrar en el coro, cortes en el puente, patrón…">${esc(notas[tabNota]?.contenido)}</textarea>
           <div class="fila" style="margin-top:8px"><button class="btn" data-acc="cancelar-nota">Cancelar</button><button class="btn prim" data-acc="guardar-nota">Guardar nota</button></div>`
        : `<div class="nota-vista ${notas[tabNota]?.contenido ? '' : 'vacia'}">${esc(notas[tabNota]?.contenido || 'Sin notas para ' + NOTAS_TABS[tabNota].toLowerCase() + '.')}</div>
           <button class="btn sm" style="margin-top:8px" data-acc="editar-nota">✏️ ${notas[tabNota]?.contenido ? 'Editar' : 'Agregar'} nota</button>
           ${notas[tabNota]?.updated_at ? `<span class="ayuda" style="margin-left:8px">${esc(nombreDe(notas[tabNota].autor_id))} · ${haceCuanto(notas[tabNota].updated_at)}</span>` : ''}`}
      </div>
      <div class="seccion-t">📄 Partituras</div>
      ${partituras.length ? `<div class="partituras">${partituras.map(p => `
        <div class="part-item">
          ${p.tipo === 'imagen'
            ? `<img src="${esc(p.url)}" alt="" loading="lazy" data-acc="ver-part" data-instr="${esc(p.instrumento)}">`
            : `<button class="part-doc" data-acc="abrir-part" data-id="${p.id}">${p.tipo === 'pdf' ? '📄 PDF' : '🔗 Link'}</button>`}
          <div class="part-info"><b>${ICON_INSTR[p.instrumento] || '📄'} ${esc(INSTRUMENTOS[p.instrumento] || p.instrumento)}</b>
            <small>${esc(p.titulo || '')}${p.titulo ? ' · ' : ''}${esc(nombreDe(p.subido_por))}</small></div>
          ${p.subido_por === st.uid || esAdmin() ? `<button class="x" data-acc="borrar-part" data-id="${p.id}" aria-label="Eliminar">🗑️</button>` : ''}
        </div>`).join('')}</div>` : '<p class="ayuda">Aún no hay partituras para esta canción.</p>'}
      <button class="btn sm" data-acc="subir-part">＋ Subir partitura</button>
      ${c.video_url ? `<div class="seccion-t">Referencia</div>${embedVideo(c.video_url)}` : ''}
      ${esAdmin() ? `<button class="btn peligro blk" data-acc="borrar" style="margin-top:28px">Eliminar canción</button>` : ''}
      ${items ? `<div style="height:56px"></div>` : ''}`;

    // Navegación dentro del ensayo
    $('.nav-set')?.remove();
    if (items && items.length > 1) {
      const nav = document.createElement('div');
      nav.className = 'nav-set';
      nav.innerHTML = `<div>
        <a class="btn-ico" ${idx > 0 ? `href="${irItem(idx - 1)}"` : 'style="opacity:.3"'} aria-label="Anterior">‹</a>
        <span>${vivo ? '<span class="punto-vivo"></span>' : ''}${idx + 1} / ${items.length}</span>
        <a class="btn-ico" ${idx < items.length - 1 ? `href="${irItem(idx + 1)}"` : 'style="opacity:.3"'} aria-label="Siguiente">›</a></div>`;
      // Un seguidor que navega por su cuenta pasa a modo libre
      nav.onclick = e => { if (vivo && !esAdmin() && e.target.closest('a[href]')) st.seguirVivo = false; };
      document.body.appendChild(nav);
      st.limpiar.push(() => nav.remove());
    }
    pintarAudio();
  };
  metroPreparar(c);
  st.limpiar.push(metroParar);
  pintar();

  // ---- Modo en vivo ----
  if (vivo) {
    if (esAdmin() && st.seguirVivo) {
      // El admin que navega controla lo que ven los demás
      sb.from('en_vivo').update({ indice: idx, cancion_id: id, tono: itemSet?.tono ?? null, actualizado_por: st.uid })
        .eq('setlist_id', setId).eq('activo', true).then(({ error }) => error && fallo(error, 'En vivo'));
    }
    const canal = sb.channel('vivo-' + setId)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'en_vivo', filter: `setlist_id=eq.${setId}` }, ({ new: v }) => {
        if (!ctx.vigente()) return;
        if (!v.activo) { toast('El en vivo terminó'); location.hash = irItem(idx).replace('&vivo=1', ''); return; }
        if (st.seguirVivo && v.actualizado_por !== st.uid && v.indice !== idx && items[v.indice]) location.hash = irItem(v.indice);
      })
      .subscribe();
    st.limpiar.push(() => sb.removeChannel(canal));
  }

  app.onchange = e => {
    if (e.target.id === 'selTono') { semis = distancia(original, e.target.value); pintar(); }
    else if (e.target.id === 'selCant') {
      const v = e.target.value;
      if (v === '+') { pintar(); modalTonos(c, tonos, () => rutear(), itemSet?.cantante_id); return; }
      if (v === 'o') semis = 0;
      else if (v.startsWith('c:')) { const t = tonos.find(x => x.cantante_id === v.slice(2)); if (t) semis = distancia(original, t.tono); }
      pintar();
    }
  };
  app.onclick = async e => {
    const el = e.target.closest('[data-acc]');
    if (!el) return;
    const acc = el.dataset.acc;
    if (acc === 'seguir') {
      st.seguirVivo = !st.seguirVivo;
      if (st.seguirVivo) {
        const { data: v } = await sb.from('en_vivo').select('*').eq('setlist_id', setId).maybeSingle();
        if (!v?.activo) { toast('El en vivo ya terminó'); location.hash = irItem(idx).replace('&vivo=1', ''); return; }
        if (esAdmin()) { rutear(); return; }
        if (v.indice !== idx && items[v.indice]) { location.hash = irItem(v.indice); return; }
      }
      pintar();
    }
    else if (acc === 'subir') { semis = ((semis + 1 + 6) % 12 + 12) % 12 - 6; pintar(); }
    else if (acc === 'bajar') { semis = ((semis - 1 + 6) % 12 + 12) % 12 - 6; pintar(); }
    else if (acc === 'tono') { semis = distancia(original, el.dataset.tono); pintar(); }
    else if (acc === 'acordes') { ajustes.acordes = !ajustes.acordes; guardarAjustes(); pintar(); }
    else if (acc === 'fuente+' || acc === 'fuente-') {
      ajustes.fuente = Math.min(34, Math.max(13, ajustes.fuente + (acc === 'fuente+' ? 2 : -2)));
      guardarAjustes(); $('.letra')?.style.setProperty('--fuente-letra', ajustes.fuente + 'px');
    }
    else if (acc === 'vista') { ajustes.vista = el.dataset.v; guardarAjustes(); pintar(); }
    else if (acc === 'pdf') {
      // Hoja limpia en el tono y la vista que la persona tiene elegidos → "Guardar como PDF"
      const actual = tonoActual();
      const bem = actual ? usaBemoles(actual) : false;
      const verCifrado = ajustes.vista === 'cifrado' && !!(c.letra || c.cifrado);
      const texto = verCifrado ? (c.cifrado || generarCifrado(c.letra)) : '';
      const cuerpo = verCifrado
        ? (texto ? renderCifrado(texto, { semis, bemoles: bem, latino: ajustes.latino }) : '')
        : (c.letra ? renderLetra(c.letra, { semis, bemoles: bem, acordes: ajustes.acordes, latino: ajustes.latino }) : '');
      if (!cuerpo) return toast('Esta canción no tiene letra ni cifrado para descargar.', true);
      const datos = [c.artista, actual ? `Tono: ${tonoTxt(actual)}${semis && original ? ` (original ${tonoTxt(original)})` : ''}` : (semis ? `Tono: ${semis > 0 ? '+' : ''}${semis}` : ''),
        c.bpm ? `${c.bpm} BPM` : '', c.compas || ''].filter(Boolean).map(esc).join(' · ');
      imprimirHoja(c.titulo, `
        <header class="pdf-cab"><h1>${esc(c.titulo)}</h1>${datos ? `<p>${datos}</p>` : ''}</header>
        <div class="letra${verCifrado ? ' cf-wrap' : ''}${!verCifrado && !ajustes.acordes ? ' sin-acordes' : ''}">${cuerpo}</div>
        <footer class="pdf-pie">Arpas · Ministerio de Alabanza Roca de Vida</footer>`);
    }
    else if (acc === 'editar-cifrado') modalCifrado(c, () => pintar());
    else if (acc.startsWith('met-')) metroAccion(acc, c, el);
    else if (acc === 'ar-play') {
      desbloquearAudio();
      if (!rep) {
        rep = crearReproductor(() => { pintarAudio(); animarAudio(); });
        rep.ajustar({ semis: semisAudio(), tempo: tempoAudio() });
        await rep.cargar(c.audio_url);
        if (rep.estado().listo) await rep.alternar();
      } else await rep.alternar();
    }
    else if (acc === 'ar-ir' && rep) { const r = el.getBoundingClientRect(); rep.ir((e.clientX - r.left) / r.width); }
    else if (acc === 'ar-tempo') {
      if (bpmAudio) bpmMeta = Math.min(Math.round(bpmAudio * 1.5), Math.max(Math.round(bpmAudio * 0.5), bpmMeta + +el.dataset.d));
      else tempoLibre = Math.min(1.5, Math.max(0.5, Math.round((tempoLibre + +el.dataset.d * 0.05) * 100) / 100));
      pintarAudio();
    }
    else if (acc === 'ar-tempo-orig') { bpmMeta = bpmAudio; tempoLibre = 1; pintarAudio(); }
    else if (acc === 'ar-tempo-escribir') {
      const v = parseInt(prompt(bpmAudio ? `Tempo en BPM (el audio está a ${bpmAudio}):` : 'Velocidad en % (100 = original):', bpmAudio ? bpmMeta : Math.round(tempoLibre * 100)), 10);
      if (!v) return;
      if (bpmAudio) bpmMeta = Math.min(Math.round(bpmAudio * 1.5), Math.max(Math.round(bpmAudio * 0.5), v));
      else tempoLibre = Math.min(1.5, Math.max(0.5, v / 100));
      pintarAudio();
    }
    else if (acc === 'tab') { tabNota = el.dataset.tab; editandoNota = false; pintar(); }
    else if (acc === 'editar-nota') { editandoNota = true; pintar(); $('#txtNota')?.focus(); }
    else if (acc === 'cancelar-nota') { editandoNota = false; pintar(); }
    else if (acc === 'guardar-nota') {
      const contenido = $('#txtNota').value.trim();
      await ocupado(el, async () => {
        const { data, error } = await sb.from('notas_cancion')
          .upsert({ cancion_id: id, instrumento: tabNota, contenido, autor_id: st.uid }, { onConflict: 'cancion_id,instrumento' })
          .select().single();
        if (error) return fallo(error, 'Nota');
        notas[tabNota] = data; editandoNota = false; pintar(); toast('Nota guardada');
      });
    }
    else if (acc === 'tonos') modalTonos(c, tonos, () => rutear(), itemSet?.cantante_id);
    else if (acc === 'guardar-tono-dia') ocupado(el, async () => {
      const tono = tonoActual();
      const { error } = await sb.from('setlist_items').update({ tono }).eq('id', itemSet.id);
      if (error) return fallo(error, 'Tono');
      if (itemSet.cantante_id) {
        // Guarda también el tono del cantante (la base lo copia a sus próximos días)
        const { error: e2 } = await sb.from('tonos_cantante')
          .upsert({ cancion_id: c.id, cantante_id: itemSet.cantante_id, tono }, { onConflict: 'cancion_id,cantante_id' });
        if (e2) return fallo(e2, 'Tono');
      }
      itemSet.tono = tono;
      toast(itemSet.cantante_id ? `Tono guardado para ${nombreCorto(itemSet.cantante_id)}` : 'Tono guardado para este día');
      rutear();
    });
    else if (acc === 'ver-part') verPartituras(partituras.filter(p => p.instrumento === el.dataset.instr));
    else if (acc === 'abrir-part') abrirArchivo(partituras.find(p => p.id === el.dataset.id));
    else if (acc === 'subir-part') modalPartitura(c);
    else if (acc === 'borrar-part') {
      const p = partituras.find(x => x.id === el.dataset.id);
      if (!confirm('¿Eliminar esta partitura?')) return;
      const { error } = await sb.from('partituras').delete().eq('id', p.id);
      if (error) return fallo(error, 'Partitura');
      if (p.ruta) sb.storage.from('partituras').remove([p.ruta]);
      toast('Partitura eliminada'); rutear();
    }
    else if (acc === 'editar') (Array.isArray(c.medley) && c.medley.length ? modalMedley(c) : modalCancion(c));
    else if (acc === 'actualizar-medley') actualizarMedley(c);
    else if (acc === 'borrar') {
      if (!confirm(`¿Eliminar "${c.titulo}"? También se borran sus notas, tonos y su lugar en los ensayos.`)) return;
      const { error } = await sb.from('canciones').delete().eq('id', id);
      if (error) return fallo(error, 'Canción');
      toast('Canción eliminada'); location.hash = '#/canciones';
    }
  };
}

// ---------- partituras ----------
// ---------- editor de cifrado en compases ----------

// =====================================================================
// METRÓNOMO (Web Audio, programado con anticipación para que no se atrase)
// =====================================================================
const metro = { ctx: null, on: false, bpm: 80, tiempos: 4, prox: 0, n: 0, timer: null, cola: [], cancion: null };

function metroPreparar(c) {
  if (metro.cancion !== c.id) { metroParar(); metro.cancion = c.id; metro.bpm = c.bpm || 80; }
  const num = parseInt(String(c.compas || '4/4').split('/')[0], 10);
  metro.tiempos = num >= 2 && num <= 12 ? num : 4;
}
function htmlMetro(c) {
  const luces = metro.tiempos <= 7 ? metro.tiempos : 1;
  const guardar = esAdmin() && metro.bpm !== c.bpm;
  return `<div class="metro${metro.on ? ' on' : ''}" id="metro">
    <button class="btn-ico metro-play" data-acc="met-play" aria-label="${metro.on ? 'Detener metrónomo' : 'Iniciar metrónomo'}">${metro.on ? '■' : '🥁'}</button>
    <button class="btn-ico" data-acc="met-menos" aria-label="Más lento">−</button>
    <span class="metro-bpm"><b id="metBpm">${metro.bpm}</b><small>BPM${c.bpm ? '' : ' ?'}</small></span>
    <button class="btn-ico" data-acc="met-mas" aria-label="Más rápido">+</button>
    <span class="metro-luces" aria-hidden="true">${Array.from({ length: luces }, (_, i) => `<i data-t="${i}"></i>`).join('')}</span>
    ${guardar ? `<button class="btn sm" data-acc="met-guardar">💾 ${c.bpm ? 'Guardar' : 'Guardar BPM'}</button>` : ''}
  </div>`;
}
function metroGolpe(t, acento) {
  const ctx = metro.ctx, o = ctx.createOscillator(), g = ctx.createGain();
  o.frequency.value = acento ? 1700 : 1050;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(acento ? 0.7 : 0.4, t + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
  o.connect(g).connect(ctx.destination);
  o.start(t); o.stop(t + 0.06);
}
function metroProgramar() {
  while (metro.prox < metro.ctx.currentTime + 0.12) {
    const t = metro.n % metro.tiempos;
    metroGolpe(metro.prox, t === 0);
    metro.cola.push({ at: metro.prox, t });
    metro.prox += 60 / metro.bpm; metro.n++;
  }
}
function metroDibujar() {
  if (!metro.on) return;
  const ahora = metro.ctx.currentTime;
  let ult = null;
  while (metro.cola.length && metro.cola[0].at <= ahora) ult = metro.cola.shift();
  if (ult) {
    const luces = document.querySelectorAll('#metro .metro-luces i');
    const k = luces.length === 1 ? 0 : ult.t;
    luces.forEach((l, i) => l.classList.toggle('activo', i === k));
    luces[k]?.classList.toggle('acento', ult.t === 0);
  }
  requestAnimationFrame(metroDibujar);
}
async function metroIniciar() {
  metro.ctx ??= new (window.AudioContext || window.webkitAudioContext)();
  await metro.ctx.resume();
  metro.on = true; metro.n = 0; metro.cola = [];
  metro.prox = metro.ctx.currentTime + 0.08;
  metroProgramar();
  metro.timer = setInterval(metroProgramar, 25);
  try { metro.wake = await navigator.wakeLock?.request('screen'); } catch {}
  requestAnimationFrame(metroDibujar);
}
function metroParar() {
  if (!metro.on) return;
  metro.on = false; clearInterval(metro.timer); metro.cola = [];
  metro.wake?.release?.().catch(() => {}); metro.wake = null;
  document.querySelectorAll('#metro .metro-luces i').forEach(l => l.classList.remove('activo', 'acento'));
}
async function metroAccion(acc, c, el) {
  const repintar = () => { const m = $('#metro'); if (m) m.outerHTML = htmlMetro(c); };
  if (acc === 'met-play') { metro.on ? metroParar() : await metroIniciar(); repintar(); }
  else if (acc === 'met-menos' || acc === 'met-mas') {
    metro.bpm = Math.min(240, Math.max(30, metro.bpm + (acc === 'met-mas' ? 1 : -1)));
    const b = $('#metBpm'); if (b) b.textContent = metro.bpm;
    clearTimeout(metro.tRep); metro.tRep = setTimeout(repintar, 600);   // mostrar 💾 al terminar de ajustar
  }
  else if (acc === 'met-guardar') {
    await ocupado(el, async () => {
      const { error } = await sb.from('canciones').update({ bpm: metro.bpm }).eq('id', c.id);
      if (error) return fallo(error, 'BPM');
      c.bpm = metro.bpm; toast(`BPM guardado: ${metro.bpm}`);
    });
    repintar();
  }
}

/** Semitonos entre dos tonos comparando su mayor relativa (Em → G = 0). */
function semisEntre(desde, hasta) {
  const a = parseTono(desde), b = parseTono(hasta);
  if (!a || !b) return 0;
  const ra = a.menor ? (a.idx + 3) % 12 : a.idx, rb = b.menor ? (b.idx + 3) % 12 : b.idx;
  let d = (rb - ra + 12) % 12;
  if (d > 6) d -= 12;
  return d;
}
/** Transpone todos los acordes de un texto de cifrado. */
function transponerTextoCifrado(txt, semis, bemoles) {
  if (!semis) return txt;
  return txt.split('\n').map(l => (/^\s*\*/.test(l) ? l
    : l.replace(/<[^>]*>|[^\s{}\[\]|<>]+/g, t => (esAcorde(t) ? transponerAcorde(t, semis, bemoles) : t)))).join('\n');
}

function modalCifrado(c, alGuardar) {
  const inicial = c.cifrado || generarCifrado(c.letra);
  const original = parseTono(c.tono_original) ? c.tono_original : null;
  const body = abrirModal('Cifrado en compases', `
    <form id="fCif">
      <p class="ayuda" style="margin-top:0">Escribe en el tono original${original ? ` (<b>${esc(tonoTxt(original))}</b>)` : ''}; se transpone solo.</p>
      <details class="cf-ayuda-d"><summary>Símbolos (estilo iReal Pro)</summary><pre class="cf-ayuda">${esc(AYUDA_CIFRADO)}</pre></details>
      <textarea name="cifrado" class="mono cf-editor" spellcheck="false" autocapitalize="off" autocomplete="off">${esc(inicial)}</textarea>
      <p class="ayuda" id="cfErr"></p>
      <div class="fila">
        <button class="btn sm" type="button" id="bGenerar">⚡ Desde la letra</button>
        <button class="btn sm" type="button" id="bIreal">📥 iReal Pro</button>
        <button class="btn sm" type="button" id="bAudio">🎤 Desde audio</button>
        ${c.cifrado ? '<button class="btn sm" type="button" id="bAuto">↺ Automático</button>' : ''}
      </div>
      <input type="file" id="cfArchivo" accept="audio/*,.mp3,.m4a,.wav,.aac" hidden>
      <div id="cfExtra"></div>
      <div class="seccion-t">Vista previa</div>
      <div class="letra cf-wrap cf-previa" id="cfPrevia"></div>
      <button class="btn prim blk" type="submit">Guardar cifrado</button>
    </form>`);
  const form = $('#fCif', body), ta = form.cifrado, extra = $('#cfExtra', body);
  const previa = () => {
    const errs = erroresCifrado(ta.value);
    $('#cfErr', body).textContent = errs.length ? `⚠️ No reconozco: ${errs.join(', ')}` : '';
    $('#cfPrevia', body).innerHTML = renderCifrado(ta.value, { latino: ajustes.latino }) || '<div class="vacio">Sin compases.</div>';
  };
  ta.oninput = previa;
  previa();
  let yaReemplazo = false;
  const reemplazar = (txt, preguntar = true) => {
    if (preguntar && !yaReemplazo && ta.value.trim() && ta.value.trim() !== txt.trim()
      && !confirm('¿Reemplazar lo escrito por el cifrado nuevo?')) return false;
    yaReemplazo = true; ta.value = txt; previa(); return true;
  };
  const usarBpm = async bpm => {
    const { error } = await sb.from('canciones').update({ bpm }).eq('id', c.id);
    if (error) return fallo(error, 'BPM');
    c.bpm = bpm; toast(`BPM guardado: ${bpm}`);
  };
  $('#bGenerar', body).onclick = () => { yaReemplazo = false; reemplazar(generarCifrado(c.letra)); };

  // ---------- importar de iReal Pro ----------
  $('#bIreal', body).onclick = () => {
    extra.innerHTML = `<div class="card cf-extra">
      <b>📥 Importar de iReal Pro</b>
      <p class="ayuda">En iReal Pro: canción → compartir → <i>Exportar · iReal Pro</i> (o copia el link del foro). Pega aquí el link que empieza con <code>irealb://</code>.</p>
      <textarea id="irLink" class="mono" rows="3" placeholder="irealb://…" spellcheck="false" autocapitalize="off"></textarea>
      <div class="fila"><button type="button" class="btn sm prim" id="irLeer">Leer link</button></div>
      <div id="irRes"></div></div>`;
    const res = $('#irRes', extra);
    $('#irLink', extra).focus();
    $('#irLeer', extra).onclick = () => {
      let canciones;
      try { canciones = leerIreal($('#irLink', extra).value); } catch (e) { res.innerHTML = `<p class="ayuda" style="color:var(--peligro)">${esc(e.message)}</p>`; return; }
      if (!canciones.length) { res.innerHTML = '<p class="ayuda" style="color:var(--peligro)">El link no trae canciones.</p>'; return; }
      const aplicar = k => {
        const x = canciones[k];
        let txt = x.cifrado;
        const semis = original && parseTono(x.tono) ? semisEntre(x.tono, original) : 0;
        if (semis && confirm(`En iReal está en ${x.tono}; el tono original de esta canción es ${original}.\n¿Pasar el cifrado a ${original}?`))
          txt = transponerTextoCifrado(txt, semis, usaBemoles(original));
        yaReemplazo = false;
        if (!reemplazar(txt)) return;
        res.innerHTML = `<p class="ayuda">✅ Importada <b>${esc(x.titulo)}</b>${x.tono ? ` · tono ${esc(x.tono)}` : ''}${x.bpm ? ` · ${x.bpm} BPM` : ''}. Revisa la vista previa y guarda.</p>
          ${x.bpm && x.bpm !== c.bpm ? `<button type="button" class="btn sm" id="irBpm">Usar ${x.bpm} BPM en la canción</button>` : ''}`;
        const b = $('#irBpm', res); if (b) b.onclick = () => ocupado(b, () => usarBpm(x.bpm));
      };
      if (canciones.length === 1) return aplicar(0);
      res.innerHTML = `<p class="ayuda">El link trae ${canciones.length} canciones. Elige una:</p>
        <div class="lista">${canciones.map((x, k) => `<button type="button" class="item" data-k="${k}"><div class="info"><b>${esc(x.titulo)}</b><small>${esc([x.compositor, x.estilo, x.tono].filter(Boolean).join(' · '))}</small></div></button>`).join('')}</div>`;
      res.onclick = e => { const b = e.target.closest('[data-k]'); if (b) aplicar(+b.dataset.k); };
    };
  };

  // ---------- desde audio ----------
  const archivo = $('#cfArchivo', body);
  $('#bAudio', body).onclick = () => archivo.click();
  archivo.onchange = async () => {
    const file = archivo.files[0];
    if (!file) return;
    extra.innerHTML = `<div class="card cf-extra"><b>🎤 Analizando ${esc(file.name)}…</b>
      <div class="cf-barra"><i id="auBarra"></i></div><p class="ayuda" id="auEstado">Leyendo el audio…</p></div>`;
    let r;
    try {
      const { analizarArchivo, cifradoDesdeAnalisis } = await import('./audio-cifrado.js');
      r = await analizarArchivo(file, p => {
        const b = $('#auBarra', extra); if (b) b.style.width = Math.round(p * 100) + '%';
        const e = $('#auEstado', extra); if (e) e.textContent = p < 0.56 ? 'Escuchando los acordes…' : p < 0.8 ? 'Buscando el pulso…' : 'Armando los compases…';
      });
      const op = { tempo: 1, desfase: null, dos: true, aOriginal: true };
      yaReemplazo = false;
      const pintarAudio = (primera = false) => {
        const out = cifradoDesdeAnalisis(r, op);
        op.desfase = out.desfase;
        const semis = original ? semisEntre(out.tono, original) : 0;
        const txt = op.aOriginal && semis ? transponerTextoCifrado(out.texto, semis, usaBemoles(original)) : out.texto;
        if (!reemplazar(txt, primera)) { extra.innerHTML = ''; return; }
        extra.innerHTML = `<div class="card cf-extra">
          <b>🎤 Borrador desde audio</b>
          <p class="ayuda">Tono detectado <b>${esc(out.tono)}</b> · <b>${out.bpm}</b> BPM · ${out.compases} compases. Es un borrador: escúchalo y corrige.</p>
          ${semis ? `<label class="check"><input type="checkbox" id="auOrig" ${op.aOriginal ? 'checked' : ''}> Pasar al tono original (${esc(tonoTxt(original))})</label>` : ''}
          <div class="fila">
            <span class="ayuda" style="margin:0">Inicio del compás</span>
            <button type="button" class="btn sm" data-au="desf" data-v="-1">◀</button><button type="button" class="btn sm" data-au="desf" data-v="1">▶</button>
          </div>
          <div class="fila">
            <span class="ayuda" style="margin:0">Tempo</span>
            ${[[0.5, 'Mitad'], [1, 'Detectado'], [2, 'Doble']].map(([v, t]) => `<button type="button" class="btn sm ${op.tempo === v ? 'prim' : ''}" data-au="tempo" data-v="${v}">${t}</button>`).join('')}
          </div>
          <div class="fila">
            <button type="button" class="btn sm ${op.dos ? '' : 'prim'}" data-au="dos">${op.dos ? 'Solo 1 acorde por compás' : 'Permitir 2 acordes por compás'}</button>
            ${out.bpm !== c.bpm ? `<button type="button" class="btn sm" data-au="bpm" data-v="${out.bpm}">Usar ${out.bpm} BPM en la canción</button>` : ''}
          </div></div>`;
      };
      pintarAudio(true);
      extra.onclick = e => {
        const b = e.target.closest('[data-au]'); if (!b) return;
        const a = b.dataset.au;
        if (a === 'desf') op.desfase = (op.desfase + +b.dataset.v + 4) % 4;
        else if (a === 'tempo') { op.tempo = +b.dataset.v; op.desfase = null; }
        else if (a === 'dos') op.dos = !op.dos;
        else if (a === 'bpm') return ocupado(b, () => usarBpm(+b.dataset.v));
        pintarAudio();
      };
      extra.onchange = e => { if (e.target.id === 'auOrig') { op.aOriginal = e.target.checked; pintarAudio(); } };
    } catch (e) {
      console.error(e);
      extra.innerHTML = `<p class="ayuda" style="color:var(--peligro)">No se pudo analizar ese archivo. Prueba con un mp3, m4a o wav.</p>`;
    } finally { archivo.value = ''; }
  };

  const guardar = async valor => {
    const { error } = await sb.from('canciones').update({ cifrado: valor }).eq('id', c.id);
    if (error) return fallo(error, 'Cifrado');
    c.cifrado = valor; cerrarModal(); toast('Cifrado guardado'); alGuardar?.();
  };
  const ba = $('#bAuto', body);
  if (ba) ba.onclick = () => confirm('¿Borrar el cifrado ajustado y usar la vista automática?') && guardar(null);
  form.onsubmit = e => {
    e.preventDefault();
    ocupado(form.querySelector('[type=submit]'), () => guardar(ta.value.trim() || null));
  };
}

function verPartituras(lista) {
  const imgs = lista.filter(p => p.tipo === 'imagen');
  const otros = lista.filter(p => p.tipo !== 'imagen');
  if (!imgs.length && otros.length === 1) return abrirArchivo(otros[0]);
  const body = abrirModal('', `
    <div class="visor-part">
      <button class="visor-cerrar" data-cerrar aria-label="Cerrar">×</button>
      ${imgs.map(p => `<img src="${esc(p.url)}" alt="${esc(p.titulo || 'Partitura')}">`).join('')}
      ${otros.map(p => `<button class="btn blk" data-doc="${p.id}">${p.tipo === 'pdf' ? '📄 Abrir PDF' : '🔗 Abrir link'} ${esc(p.titulo || '')}</button>`).join('')}
    </div>`, { visor: true });
  body.querySelectorAll('[data-cerrar]').forEach(b => (b.onclick = cerrarModal));
  body.querySelectorAll('[data-doc]').forEach(b => (b.onclick = () => abrirArchivo(otros.find(p => p.id === b.dataset.doc))));
}

async function abrirArchivo(p) {
  if (!p) return;
  if (p.tipo !== 'pdf') return window.open(p.url, '_blank', 'noopener');
  // PDF: usar la copia guardada si existe (sirve sin internet)
  try {
    const r = (await caches.match(p.url)) || (await fetch(p.url));
    const u = URL.createObjectURL(await r.blob());
    if (!window.open(u, '_blank')) location.href = u;
  } catch { window.open(p.url, '_blank', 'noopener'); }
}

function modalPartitura(c) {
  const def = INSTRUMENTOS[st.perfil.instrumento] && st.perfil.instrumento !== 'voz' ? st.perfil.instrumento : 'bateria';
  const body = abrirModal('Subir partitura', `
    <form id="fPart">
      <p class="ayuda" style="margin-top:0">${esc(c.titulo)}</p>
      <label>Instrumento</label><select name="instrumento">${opcionesInstrumento(def)}</select>
      <label>Título (opcional)</label><input name="titulo" maxlength="80" placeholder="Ej: Groove del coro, Hoja 1">
      <div class="segmentado" id="segOrigen" style="margin-top:14px">
        <button type="button" data-o="archivo" class="activo">📷 Foto o PDF</button>
        <button type="button" data-o="link">🔗 Link</button>
      </div>
      <div id="oArchivo">
        <input type="file" name="archivos" accept="image/*,application/pdf" multiple>
        <p class="ayuda">Puedes tomar la foto con la cámara o elegir varias páginas a la vez. Máx. 15 MB por archivo.</p>
      </div>
      <div id="oLink" hidden>
        <input name="url" type="url" inputmode="url" placeholder="https://drive.google.com/…">
        <p class="ayuda">En Drive, comparte como "Cualquier persona con el enlace".</p>
      </div>
      <button class="btn prim blk" type="submit">Subir</button>
    </form>`);
  const form = $('#fPart', body);
  let origen = 'archivo';
  $('#segOrigen', body).onclick = e => {
    const b = e.target.closest('[data-o]'); if (!b) return;
    origen = b.dataset.o;
    body.querySelectorAll('[data-o]').forEach(x => x.classList.toggle('activo', x === b));
    $('#oArchivo', body).hidden = origen !== 'archivo';
    $('#oLink', body).hidden = origen !== 'link';
  };
  form.onsubmit = e => {
    e.preventDefault();
    ocupado(form.querySelector('[type=submit]'), async () => {
      const instrumento = form.instrumento.value;
      const titulo = form.titulo.value.trim() || null;
      const filas = [];
      try {
        if (origen === 'link') {
          const url = urlSegura(form.url.value.trim());
          if (!url) return toast('El link no es válido', true);
          filas.push({ cancion_id: c.id, instrumento, titulo, tipo: 'link', url, subido_por: st.uid });
        } else {
          const archivos = [...form.archivos.files];
          if (!archivos.length) return toast('Elige una foto o un PDF', true);
          for (const [i, f] of archivos.entries()) {
            const esPdf = f.type === 'application/pdf';
            const blob = esPdf ? f : await comprimirImagen(f, 2400, 0.9);
            if (blob.size > 15 * 1024 * 1024) { toast(`${f.name} pesa más de 15 MB`, true); continue; }
            const ext = esPdf ? 'pdf' : blob.type === 'image/png' ? 'png' : blob.type === 'image/heic' ? 'heic' : 'jpg';
            const ruta = `${st.uid}/${c.id}-${Date.now()}-${i}.${ext}`;
            const { error } = await sb.storage.from('partituras').upload(ruta, blob, { contentType: blob.type || (esPdf ? 'application/pdf' : 'image/jpeg') });
            if (error) throw error;
            filas.push({
              cancion_id: c.id, instrumento, subido_por: st.uid, ruta,
              titulo: archivos.length > 1 ? `${titulo || 'Página'} ${i + 1}` : titulo,
              tipo: esPdf ? 'pdf' : 'imagen',
              url: sb.storage.from('partituras').getPublicUrl(ruta).data.publicUrl,
            });
          }
        }
        if (!filas.length) return;
        const { error } = await sb.from('partituras').insert(filas);
        if (error) throw error;
        cerrarModal(); toast(filas.length > 1 ? `${filas.length} páginas subidas` : 'Partitura subida'); rutear();
      } catch (err) { fallo(err, 'Partitura'); }
    });
  };
}

function modalTonos(c, tonos, alGuardar, preCantante) {
  const opcionesCantante = (esAdmin() ? cantantes() : [st.perfil])
    .map(p => `<option value="${p.id}">${esc(p.nombre)}${p.instrumento ? ' · ' + esc(INSTRUMENTOS[p.instrumento] || '') : ''}</option>`).join('');
  const editable = t => esAdmin() || t.cantante_id === st.uid;
  const body = abrirModal('Tonos por cantante', `
    <p class="ayuda" style="margin-top:0">${esc(c.titulo)} · original ${esc(tonoTxt(c.tono_original))}</p>
    <div class="lista">${tonos.map(t => `
      <div class="item" style="cursor:default">
        <span class="tono-pill">${esc(tonoTxt(t.tono))}</span>
        <div class="info"><b>${esc(nombreDe(t.cantante_id))}</b><small>${esc(t.notas || haceCuanto(t.updated_at))}</small></div>
        ${editable(t) ? `<button class="btn-ico" data-borrar="${t.id}" aria-label="Eliminar">🗑️</button>` : ''}
      </div>`).join('') || '<p class="ayuda">Aún no hay tonos guardados.</p>'}</div>
    <form id="fTono" style="margin-top:8px">
      <div class="fila">
        <div><label>Cantante</label><select name="cantante_id" required>${opcionesCantante}</select></div>
        <div><label>Tono</label><select name="tono" required>${opcionesTono('', parseTono(c.tono_original)?.menor ? TONOS_MENORES : TONOS_MAYORES, 'Elige…')}</select></div>
      </div>
      <label>Nota (opcional)</label><input name="notas" maxlength="200" placeholder="Ej: con capo 2, baja en el puente">
      <button class="btn prim blk">Guardar tono</button>
    </form>`);
  const form = $('#fTono', body);
  const precargar = () => {
    const t = tonos.find(x => x.cantante_id === form.cantante_id.value);
    form.tono.value = t?.tono || '';
    form.notas.value = t?.notas || '';
  };
  if (preCantante && form.cantante_id.querySelector(`option[value="${preCantante}"]`)) form.cantante_id.value = preCantante;
  form.cantante_id.onchange = precargar; precargar();
  form.onsubmit = e => {
    e.preventDefault();
    ocupado(form.querySelector('button'), async () => {
      const f = Object.fromEntries(new FormData(form));
      const { error } = await sb.from('tonos_cantante')
        .upsert({ cancion_id: c.id, cantante_id: f.cantante_id, tono: f.tono, notas: f.notas.trim() || null }, { onConflict: 'cancion_id,cantante_id' });
      if (error) return fallo(error, 'Tono');
      cerrarModal(); toast('Tono guardado · se aplicó a sus próximos días'); alGuardar();
    });
  };
  body.querySelectorAll('[data-borrar]').forEach(b => (b.onclick = async () => {
    if (!confirm('¿Eliminar este tono?')) return;
    const { error } = await sb.from('tonos_cantante').delete().eq('id', b.dataset.borrar);
    if (error) return fallo(error, 'Tono');
    cerrarModal(); toast('Tono eliminado'); alGuardar();
  }));
}

// =====================================================================
// AGENDA: calendario, días de servicio, equipo y planificación
// =====================================================================
const DIAS_SEM = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const DIAS_INI = ['D', 'L', 'M', 'M', 'J', 'V', 'S'];
const ICON_ESTADO = { confirmado: '✅', por_confirmar: '🤔', rechazado: '❌', pendiente: '⏳' };
const TXT_ESTADO = { confirmado: 'Confirmado', por_confirmar: 'Por confirmar', rechazado: 'No puede', pendiente: 'Sin responder' };
const SIN_CONFIRMAR = ['pendiente', 'por_confirmar'];
const TOAST_ESTADO = { confirmado: '¡Gracias! Confirmado ✅', por_confirmar: 'Anotado: por confirmar 🤔', rechazado: 'Avisamos que no puedes ❌' };
/** Avisa si falta ejecutar 009 (estado nuevo o recordatorios). Devuelve true si era ese el error. */
function avisoV9(error) {
  const m = error?.message || '';
  if (error?.code === '23514' || error?.code === 'PGRST202' || /asignaciones_estado_check|recordar_pendientes/.test(m)) {
    toast(esAdmin() ? 'Ejecuta supabase/009_confirmaciones_recordatorios.sql en Supabase' : 'Esta opción aún no está activada', true);
    return true;
  }
  return false;
}
/** Botones Confirmar / Reasignar para mis puestos (ids). Si ya pedí un cambio, muestra en qué va. */
const botonesEstado = (acc, ids, actual) => {
  const enCurso = ids.map(cambioActivo).filter(Boolean);
  const libres = ids.filter(id => !cambioActivo(id));
  const datos = `data-id="${libres[0]}" data-ids="${libres.join(',')}"`;
  return enCurso.map(c => `<div class="cambio-curso"><span>🔄 ${c.estado === 'suplente'
      ? `Esperando que <b>${esc(nombreDe(c.suplente_id))}</b> acepte`
      : `En aprobación${c.suplente_id ? ` · <b>${esc(nombreDe(c.suplente_id))}</b> aceptó` : ' · sin suplente'}`}${ids.length > 1 ? ` (${esc(ROLES[c.rol] || c.rol)})` : ''}</span>
      <button class="btn-link" data-acc="cambio-cancelar" data-id="${c.id}">Cancelar</button></div>`).join('')
    + (libres.length ? `
  <button class="btn sm ${actual === 'confirmado' ? 'prim' : ''}" data-acc="${acc}" ${datos} data-estado="confirmado">✅ Confirmar</button>
  <button class="btn sm" data-acc="reasignar" ${datos}>🔄 Reasignar</button>` : '');
};
const cambioActivo = id => st.cambios.find(c => c.asignacion_id === id && c.solicitante_id === st.uid && ['suplente', 'admin'].includes(c.estado));
/** Aviso de por qué volvió a mí un puesto que quise reasignar. */
const notaCambio = asigs => asigs.filter(a => a.estado !== 'confirmado').map(a => {
  const c = st.cambios.find(x => x.asignacion_id === a.id && x.solicitante_id === st.uid && ['no_acepto', 'rechazado'].includes(x.estado));
  if (!c) return '';
  return `<p class="cambio-nota">${c.estado === 'no_acepto' ? `${esc(nombreDe(c.suplente_id))} no puede suplirte. Elige a otra persona.`
    : `Tu cambio no se aprobó${c.comentario ? `: “${esc(c.comentario)}”` : '.'}`}</p>`;
}).join('');
const SEL_ASIG = () => (st.faltaV4 ? 'id, perfil_id, rol, estado' : 'id, perfil_id, rol, estado, dirige');
const selDia = () => `*, asignaciones(${SEL_ASIG()})`;
const SEL_ITEMS_BASE = '*, cancion:canciones(id, titulo, artista, tono_original)';
const selItems = () => (st.faltaV6 ? SEL_ITEMS_BASE : '*, cancion:canciones(id, titulo, artista, tono_original, ritmo)');
// ---------- ritmo (rápida / lenta) ----------
const RITMOS = { rapida: '⚡ Rápida', lenta: '🕊️ Lenta' };
const RITMOS_PL = { rapida: '⚡ Rápidas', lenta: '🕊️ Lentas', '': '🎵 Sin definir' };
const ICON_RITMO = { rapida: '⚡', lenta: '🕊️' };
const ritmoDe = it => it?.ritmo || it?.cancion?.ritmo || '';
const ORDEN_RITMO = { rapida: 0, lenta: 1, '': 2 };
const hayRitmo = items => items.some(i => ritmoDe(i));
/** HTML del buscador de canciones (reemplaza al <select>, que en iPhone no deja buscar). */
const htmlBuscadorCanciones = (name = 'cancion_id') => `
  <div class="bc">
    <input type="hidden" name="${name}">
    <div class="bc-sel item" hidden></div>
    <div class="bc-busca">
      <div class="buscador" style="margin:0 0 6px"><input type="search" class="bc-q" placeholder="Buscar por nombre, artista o letra…" autocomplete="off" enterkeyhint="search"></div>
      <div class="bc-res"></div>
    </div>
  </div>`;

/** Activa el buscador. etiqueta(c) agrega texto extra a cada resultado (p. ej. última vez usada). */
function iniciarBuscadorCanciones(caja, canciones, { valor = '', etiqueta = () => '', alElegir = () => {} } = {}) {
  const hid = caja.querySelector('input[type=hidden]'), q = caja.querySelector('.bc-q');
  const res = caja.querySelector('.bc-res'), sel = caja.querySelector('.bc-sel'), busca = caja.querySelector('.bc-busca');
  const sinAcordes = t => (t || '').replace(/\[[^\]]*\]/g, '');
  const idx = canciones.map(c => ({ c, tit: normalizar(`${c.titulo} ${c.artista || ''}`), letra: normalizar(sinAcordes(c.letra)) }));
  const pintar = () => {
    const palabras = normalizar(q.value).trim().split(/\s+/).filter(Boolean);
    if (!palabras.length) { res.innerHTML = '<p class="ayuda" style="text-align:center;margin:8px 0">✍️ Escribe el nombre, el artista o una frase de la letra</p>'; return; }
    const enTit = [], enLetra = [];
    for (const x of idx) {
      if (palabras.every(p => x.tit.includes(p))) enTit.push(x.c);
      else if (palabras.length && palabras.every(p => x.tit.includes(p) || x.letra.includes(p))) enLetra.push(x.c);
    }
    const fila = (c, deLetra) => `<button type="button" class="bc-op" data-id="${c.id}">
      <b>${ICON_RITMO[c.ritmo] ? ICON_RITMO[c.ritmo] + ' ' : ''}${esc(c.titulo)}</b>
      <small>${[c.artista, c.tono_original ? 'Tono ' + tonoTxt(c.tono_original) : '', etiqueta(c), deLetra ? '📝 coincide en la letra' : ''].filter(Boolean).map(esc).join(' · ')}</small></button>`;
    res.innerHTML = enTit.map(c => fila(c, false)).join('') + enLetra.map(c => fila(c, true)).join('')
      || '<p class="ayuda" style="text-align:center">Sin resultados</p>';
  };
  const elegir = (id, avisar = true) => {
    const c = canciones.find(x => x.id === id);
    hid.value = c ? c.id : '';
    sel.hidden = !c; busca.hidden = !!c;
    if (c) sel.innerHTML = `<div class="info"><b>${esc(c.titulo)}</b><small>${esc([c.artista, c.tono_original ? 'Tono ' + tonoTxt(c.tono_original) : ''].filter(Boolean).join(' · '))}</small></div>
      <button type="button" class="btn sm" data-cambiar style="margin:0">Cambiar</button>`;
    else { q.value = ''; pintar(); }
    if (avisar) alElegir(hid.value);
  };
  q.oninput = pintar;
  q.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); const p = res.querySelector('.bc-op'); if (p) elegir(p.dataset.id); } };
  res.onclick = e => { const b = e.target.closest('.bc-op'); if (b) elegir(b.dataset.id); };
  sel.onclick = e => { if (e.target.closest('[data-cambiar]')) { elegir(''); q.focus(); } };
  pintar();
  if (valor) elegir(valor, false);
  else setTimeout(() => q.focus(), 80);   // listo para escribir apenas se abre
  return { elegir, valor: () => hid.value };
}

// >>> ORDENAR (funciones puras)
/** Posición donde cae la fila i al moverla dy píxeles. filas: [{ top, alto }] de arriba a abajo. */
function posicionAlArrastrar(filas, i, dy) {
  const arriba = filas[i].top + dy, abajo = arriba + filas[i].alto;
  const centro = f => f.top + f.alto / 2;
  return i - filas.slice(0, i).filter(f => arriba < centro(f)).length + filas.slice(i + 1).filter(f => abajo > centro(f)).length;
}
/** Ids del repertorio por ritmo: rápidas, lentas y sin definir. Los backup siempre al final. */
function idsPorRitmo(items, peso) {
  return [...items].sort((a, b) => (!!a.backup - !!b.backup) || peso(a) - peso(b) || a.orden - b.orden).map(x => x.id);
}
// <<< ORDENAR

/**
 * Arrastrar filas .set-item por su agarradera [data-acc="drag"]. Llama alSoltar(ids) si cambió el orden.
 * Mientras se arrastra solo se mueven con transform: si la fila cambia de sitio en la página, el celular pierde el dedo y se traba.
 * Cada fila se mueve dentro de su grupo (canciones o backup).
 */
function activarArrastre(lista, alSoltar) {
  if (!lista) return;
  let activo = false;
  lista.addEventListener('pointerdown', e => {
    const h = e.target.closest('[data-acc="drag"]');
    if (!h || activo || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault();
    const fila = h.closest('.set-item');
    const todas = [...lista.querySelectorAll('.set-item')];
    const grupo = [fila];
    for (let x = fila.previousElementSibling; x?.classList.contains('set-item'); x = x.previousElementSibling) grupo.unshift(x);
    for (let x = fila.nextElementSibling; x?.classList.contains('set-item'); x = x.nextElementSibling) grupo.push(x);
    if (grupo.length < 2) return;
    activo = true;
    const medidas = grupo.map(f => { const r = f.getBoundingClientRect(); return { top: r.top + scrollY, alto: r.height }; });
    const nums = grupo.map(f => f.querySelector('.num')), base = todas.indexOf(grupo[0]) + 1;
    const i = grupo.indexOf(fila), n = grupo.length - 1;
    const paso = medidas[i].alto + (medidas[1].top - medidas[0].top - medidas[0].alto);
    const min = medidas[0].top - medidas[i].top, max = medidas[n].top + medidas[n].alto - medidas[i].top - medidas[i].alto;
    const y0 = e.clientY + scrollY;
    let y = e.clientY, destino = i, cuadro = 0;
    try { h.setPointerCapture(e.pointerId); } catch {}
    fila.classList.add('arrastrando'); lista.classList.add('ordenando');
    navigator.vibrate?.(15);

    const pintar = () => {
      const dy = Math.max(min, Math.min(max, y + scrollY - y0));
      fila.style.transform = `translateY(${dy}px)`;
      const d = posicionAlArrastrar(medidas, i, dy);
      if (d === destino) return;
      destino = d;
      grupo.forEach((f, k) => {
        const corre = k === i ? 0 : k > i && k <= d ? -1 : k < i && k >= d ? 1 : 0;
        if (k !== i) f.style.transform = corre ? `translateY(${corre * paso}px)` : '';
        nums[k].textContent = base + (k === i ? d : k + corre);
      });
    };
    // Un cuadro a la vez: sigue al dedo y desplaza la pantalla aunque el dedo esté quieto en el borde
    const seguir = () => {
      if (!lista.isConnected) return terminar(false);
      if (y < 90) scrollBy(0, -9); else if (y > innerHeight - 120) scrollBy(0, 9);
      pintar();
      cuadro = requestAnimationFrame(seguir);
    };
    const mover = ev => { if (ev.pointerId === e.pointerId) y = ev.clientY; };
    const terminar = guardar => {
      cancelAnimationFrame(cuadro);
      ['pointermove', 'pointerup', 'pointercancel'].forEach((t, k) => window.removeEventListener(t, [mover, soltar, cancelar][k]));
      fila.classList.remove('arrastrando'); lista.classList.remove('ordenando');
      grupo.forEach((f, k) => { f.style.transform = ''; nums[k].textContent = base + k; });
      activo = false;
      if (!guardar || destino === i) return;
      const ids = todas.map(f => f.dataset.id), [id] = ids.splice(base - 1 + i, 1);
      ids.splice(base - 1 + destino, 0, id);
      // El toque que termina el arrastre no debe abrir una canción
      const frenar = ev => { ev.stopPropagation(); ev.preventDefault(); };
      window.addEventListener('click', frenar, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', frenar, { capture: true }), 80);
      alSoltar(ids);
    };
    const soltar = ev => { if (ev.pointerId !== e.pointerId) return; y = ev.clientY; pintar(); terminar(true); };
    const cancelar = ev => { if (ev.pointerId === e.pointerId) terminar(false); };
    window.addEventListener('pointermove', mover);
    window.addEventListener('pointerup', soltar);
    window.addEventListener('pointercancel', cancelar);
    cuadro = requestAnimationFrame(seguir);
  });
}

/** Guarda el orden de un día en una sola operación (028). Sin ese script, canción por canción como antes. */
async function guardarOrdenDia(setId, ids) {
  const { error } = await sb.rpc('ordenar_repertorio', { p_setlist: setId, p_ids: ids });
  if (error?.code !== 'PGRST202') return error;
  const rs = await Promise.all(ids.map((id, k) => sb.from('setlist_items').update({ orden: k }).eq('id', id).neq('orden', k)));
  return rs.find(r => r.error)?.error || null;
}
const pad = n => String(n).padStart(2, '0');
const claveDia = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const isoSinMs = d => d.toISOString().replace(/\.\d{3}Z$/, 'Z');
const mesActual = () => claveDia(new Date()).slice(0, 7);
const rangoMes = mes => { const [y, m] = mes.split('-').map(Number); return [new Date(y, m - 1, 1), new Date(y, m, 1)]; };
const moverMes = (mes, n) => { const [y, m] = mes.split('-').map(Number); return claveDia(new Date(y, m - 1 + n, 1)).slice(0, 7); };
const nombreMes = mes => { const [y, m] = mes.split('-').map(Number); return new Date(y, m - 1, 1).toLocaleDateString('es-PA', { month: 'long', year: 'numeric' }); };
const fmtCorta = iso => new Date(iso).toLocaleDateString('es-PA', { weekday: 'short', day: 'numeric', month: 'short' }).replace(/\./g, '');
const nombreCorto = id => { const p = (nombreDe(id) || '').trim().split(/\s+/); return p.length > 1 ? `${p[0]} ${p[1][0]}.` : p[0]; };
const misRoles = s => (s.asignaciones || []).filter(a => a.perfil_id === st.uid);
const ordenRol = r => { const i = Object.keys(ROLES).indexOf(r); return i < 0 ? 99 : i; };
/** Etiqueta de una asignación: una Voz marcada como "dirige" se muestra como Dirige. */
const etiquetaRol = a => (a.dirige ? '👑 Dirige' : ROLES[a.rol] || (a.rol === 'dirige' ? 'Dirige' : a.rol === 'coros' ? 'Voz' : a.rol));
const ordenAsig = (a, b) => ordenRol(a.rol) - ordenRol(b.rol) || (b.dirige === true) - (a.dirige === true);
/** Agrupa asignaciones por etiqueta (Dirige primero, luego Voz, luego instrumentos). */
function gruposRol(asig, roles) {
  const out = [];
  roles.forEach(r => {
    const as = asig.filter(a => a.rol === r);
    if (r === 'voz') {
      const d = as.filter(a => a.dirige), v = as.filter(a => !a.dirige);
      if (d.length) out.push(['Dirige', d]);
      if (v.length) out.push(['Voz', v]);
    } else if (as.length) out.push([ROLES[r] || r, as]);
  });
  return out;
}
const tipoDe = s => st.tipos.find(t => t.id === s.tipo_evento_id)
  || (s.tipo === 'ensayo' ? { nombre: 'Ensayo', emoji: '🎹', color: '#4fc38a' } : { nombre: 'Evento', emoji: '📅', color: '#e0b458' });
const esTipoEnsayo = t => /ensayo/i.test(t?.nombre || '');

async function cargarTipos() {
  const { data, error } = await conCache('tipos', sb.from('tipos_evento').select('*').order('orden'));
  st.faltaV2 = !!error && !esErrorRed(error);
  st.tipos = data || [];
  if (!st.faltaV2 && navigator.onLine) {
    const r4 = await sb.from('asignaciones').select('dirige').limit(1);
    st.faltaV4 = !!r4.error && !esErrorRed(r4.error);
    const r6 = await sb.from('setlist_items').select('ritmo').limit(1);
    st.faltaV6 = !!r6.error && !esErrorRed(r6.error);
    const r24 = await sb.from('tipos_evento').select('max_canciones').limit(1);
    st.faltaV24 = !!r24.error && !esErrorRed(r24.error);
  }
}

function avisoV2() {
  return `<div class="card" style="border-color:var(--peligro)">⚠️ La agenda necesita una actualización de la base de datos.
    ${esAdmin() ? 'Ejecuta <b>supabase/002_agenda.sql</b> en Supabase → SQL Editor.' : 'Avísale a un administrador.'}</div>`;
}

/** Fecha/hora de ensayo sugerida para un tipo y una fecha (formato datetime-local). */
function ensayoSugerido(t, fecha) {
  if (!t?.ensayo_hora || !fecha) return '';
  const d = new Date(`${fecha}T00:00`);
  const atras = t.ensayo_dia_semana == null ? 0 : (d.getDay() - t.ensayo_dia_semana + 7) % 7;
  d.setDate(d.getDate() - atras);
  return `${claveDia(d)}T${t.ensayo_hora.slice(0, 5)}`;
}

function etiquetaMia(s) {
  const mios = misRoles(s);
  if (!mios.length) return '';
  if (mios.some(a => a.estado === 'pendiente')) return '<span class="tag warn">Te toca · confirma</span>';
  if (mios.some(a => a.estado === 'por_confirmar')) return '<span class="tag warn">🤔 Por confirmar</span>';
  if (mios.every(a => a.estado === 'rechazado')) return '<span class="tag">No puedes</span>';
  return '<span class="tag ok">Te toca ✅</span>';
}

function filaDia(s, { ensayo = false } = {}) {
  const t = tipoDe(s);
  const f = new Date(ensayo ? s.ensayo_fecha : s.fecha);
  return `<a class="item" href="#/dia/${s.id}" style="border-left:3px solid ${esc(t.color)}">
    <div class="fecha-box"><small>${f.toLocaleDateString('es-PA', { month: 'short' }).replace('.', '')}</small><b>${f.getDate()}</b></div>
    <div class="info"><b>${ensayo ? '🎹 Ensayo · ' : esc(t.emoji) + ' '}${esc(s.titulo)}</b>
      <small>${DIAS_SEM[f.getDay()]} · ${fmtHora(f)}${!ensayo && s.ensayo_fecha ? ` · ensayo ${fmtCorta(s.ensayo_fecha)} ${fmtHora(s.ensayo_fecha)}` : ''}${s.lugar ? ' · ' + esc(s.lugar) : ''}</small></div>
    ${ensayo ? '' : etiquetaMia(s)}</a>`;
}

/** Tarjeta "Te toca servir" con botones de confirmación. */
function tarjetaPorConfirmar(asigs) {
  if (!asigs.length) return tarjetaCambios();
  return tarjetaCambios() + `<div class="card confirmar">
    <div style="font-weight:800;margin-bottom:6px;display:flex;justify-content:space-between;align-items:center">🙋 Te toca servir <a href="#/mis" class="ayuda" style="margin:0;font-weight:600">Mis días ›</a></div>
    ${asigs.map(a => `
      <div class="conf-fila">
        <a href="#/dia/${a.setlist.id}" class="info"><b>${esc(tipoDe(a.setlist).emoji)} ${esc(a.setlist.titulo)}</b>
          <small>${fmtCorta(a.setlist.fecha)} · ${fmtHora(a.setlist.fecha)} · ${esc(etiquetaRol(a))}</small></a>
        ${botonesEstado('conf', [a.id], a.estado)}
      </div>${notaCambio([a])}`).join('')}
  </div>`;
}

async function responderAsignacion(id, estado) {
  const { error } = await sb.from('asignaciones').update({ estado }).eq('id', id);
  if (error) return avisoV9(error) || fallo(error, 'Confirmación');
  toast(TOAST_ESTADO[estado]);
  actualizarBadgeMis();
  rutear();
}

async function misPendientes() {
  if (st.faltaV2) return [];
  const [{ data }] = await Promise.all([conCache('pendientes', sb.from('asignaciones')
    .select(`${SEL_ASIG()}, setlist:setlists(id, titulo, fecha, tipo_evento_id, tipo)`)
    .eq('perfil_id', st.uid).in('estado', SIN_CONFIRMAR)), cargarCambios()]);
  const limite = Date.now() - 12 * 3600e3;
  return (data || []).filter(a => a.setlist && new Date(a.setlist.fecha) >= limite)
    .sort((a, b) => a.setlist.fecha.localeCompare(b.setlist.fecha));
}

/** Resumen compacto de un día (para el muro y para compartir). */
function resumenDia(s, items) {
  const asig = (s.asignaciones || []).filter(a => a.estado !== 'rechazado');
  const linea = roles => gruposRol(asig, roles)
    .map(([et, as]) => `<span class="rs-rol">${esc(et)}:</span> ${as.map(a => esc(nombreDe(a.perfil_id))).join(', ')}`).join(' · ');
  const canto = linea(ROLES_CANTO);
  const instr = linea(Object.keys(ROLES).filter(r => !ROLES_CANTO.includes(r)));
  const its = [...(items || [])].filter(i => i.cancion).sort((a, b) => a.orden - b.orden);
  return `<div class="resumen">
    <div>📅 <b>${fmtCorta(s.fecha)}</b> · ${fmtHora(s.fecha)}${s.ensayo_fecha ? `<br>🎹 Ensayo: ${fmtCorta(s.ensayo_fecha)} · ${fmtHora(s.ensayo_fecha)}` : ''}${s.lugar ? `<br>📍 ${esc(s.lugar)}` : ''}</div>
    ${canto ? `<div class="rs-bloque"><div class="rs-t">🎤 Cantores</div>${canto}</div>` : ''}
    ${instr ? `<div class="rs-bloque"><div class="rs-t">🎸 Instrumentistas</div>${instr}</div>` : ''}
    ${its.length ? `<div class="rs-bloque"><div class="rs-t">🎵 Canciones</div><ol>${its.map(i =>
      `<li>${ICON_RITMO[ritmoDe(i)] ? ICON_RITMO[ritmoDe(i)] + ' ' : ''}${esc(i.cancion.titulo)} — <b class="tono-txt">${esc(tonoTxt(i.tono || i.cancion.tono_original))}</b>${i.cantante_id ? ` <small>(${esc(nombreDe(i.cantante_id))})</small>` : ''}</li>`).join('')}</ol></div>` : ''}
  </div>`;
}

// ---------- vista: calendario ----------
async function vistaAgenda(ctx) {
  cargando('Agenda');
  if (st.faltaV2) { app.innerHTML = encabezado('Agenda') + avisoV2(); return; }
  const mes = ctx.q.get('mes') || mesActual();
  const [ini, fin] = rangoMes(mes);
  const a = isoSinMs(ini), b = isoSinMs(fin);
  const [rm, rp, pend] = await Promise.all([
    conCache('agenda:' + mes, sb.from('setlists').select(selDia()).or(`and(fecha.gte.${a},fecha.lt.${b}),and(ensayo_fecha.gte.${a},ensayo_fecha.lt.${b})`).order('fecha')),
    conCache('proximos', sb.from('setlists').select(selDia()).gte('fecha', isoSinMs(new Date(Date.now() - 12 * 3600e3))).order('fecha').limit(40)),
    misPendientes(),
  ]);
  if (!ctx.vigente()) return;
  if (rm.error && esErrorRed(rm.error) && rp.data) rm.data = rp.data, rm.error = null;   // sin internet: usar lo descargado
  if (rm.error || rp.error) return fallo(rm.error || rp.error, 'Agenda');

  const porDia = {};
  rm.data.forEach(s => {
    const f = new Date(s.fecha);
    if (f >= ini && f < fin) (porDia[claveDia(f)] ??= []).push({ s, ensayo: false });
    if (s.ensayo_fecha) {
      const e = new Date(s.ensayo_fecha);
      if (e >= ini && e < fin) (porDia[claveDia(e)] ??= []).push({ s, ensayo: true });
    }
  });
  const hoyK = claveDia(new Date());
  let sel = ctx.q.get('dia') || (mes === mesActual() ? hoyK : null);
  let soloMios = ctx.q.get('mios') === '1';
  const diasMes = new Date(fin - 1).getDate();

  const pintar = () => {
    let celdas = '<div class="cal-sem">' + DIAS_INI.map(d => `<span>${d}</span>`).join('') + '</div><div class="cal-grid">';
    for (let i = 0; i < ini.getDay(); i++) celdas += '<span></span>';
    for (let d = 1; d <= diasMes; d++) {
      const k = `${mes}-${pad(d)}`;
      const evs = porDia[k] || [];
      const mio = evs.some(x => !x.ensayo && misRoles(x.s).some(r => r.estado !== 'rechazado'));
      celdas += `<button class="cal-dia ${k === hoyK ? 'hoy' : ''} ${k === sel ? 'sel' : ''} ${mio ? 'mio' : ''}" data-dia="${k}">
        <span>${d}</span><i>${evs.slice(0, 3).map(x => {
          const c = esc(tipoDe(x.s).color);
          return `<b style="border-color:${c};background:${x.ensayo ? 'transparent' : c}"></b>`;
        }).join('')}</i></button>`;
    }
    celdas += '</div>';
    const delDia = sel ? (porDia[sel] || []) : [];
    const proximos = rp.data.filter(s => !soloMios || misRoles(s).length);
    app.innerHTML = encabezado('Agenda') + `
      ${tarjetaPorConfirmar(pend)}
      ${esAdmin() ? `<div class="admin-bar">
        <button class="btn sm prim" data-acc="nuevo">＋ Nuevo día</button>
        <button class="btn sm" data-acc="generar">🗓️ Generar mes</button>
        <a class="btn sm" href="#/plan?mes=${mes}">📋 Planificación</a>
        <button class="btn sm" data-acc="tipos">⚙️ Tipos y horarios</button>
        ${Object.values(porDia).flat().some(x => new Date(x.s.fecha) >= ini && new Date(x.s.fecha) < fin) ? '<button class="btn sm peligro" data-acc="eliminar-mes">🗑️ Eliminar mes</button>' : ''}
      </div>` : ''}
      <div class="card cal">
        <div class="cal-head">
          <button class="btn-ico" data-mes="-1" aria-label="Mes anterior">‹</button>
          <b>${esc(nombreMes(mes))}</b>
          <button class="btn-ico" data-mes="1" aria-label="Mes siguiente">›</button>
        </div>
        ${celdas}
        <div class="cal-ley">${st.tipos.map(t => `<span><b style="background:${esc(t.color)}"></b>${esc(t.nombre)}</span>`).join('')}<span><b class="hueco"></b>Ensayo previo</span></div>
      </div>
      ${sel ? `<div class="seccion-t">${esc(new Date(sel + 'T12:00').toLocaleDateString('es-PA', { weekday: 'long', day: 'numeric', month: 'long' }))}</div>
        <div class="lista">${delDia.map(x => filaDia(x.s, { ensayo: x.ensayo })).join('') || '<p class="ayuda">Nada programado este día.</p>'}</div>
        ${esAdmin() ? `<button class="btn sm" style="margin-top:8px" data-acc="nuevo" data-fecha="${sel}">＋ Programar este día</button>` : ''}` : ''}
      <div class="seccion-t" style="display:flex;justify-content:space-between;align-items:center"><span>Próximos</span>
        <span class="segmentado" style="margin:0"><button data-acc="mios" data-v="0" class="${soloMios ? '' : 'activo'}">Todos</button><button data-acc="mios" data-v="1" class="${soloMios ? 'activo' : ''}">Mis días</button></span></div>
      <div class="lista">${proximos.map(s => filaDia(s)).join('') || `<div class="vacio"><span class="grande">📅</span>${soloMios ? 'No tienes días asignados.' : 'No hay nada programado.'}</div>`}</div>`;
  };
  pintar();

  app.onclick = e => {
    const dia = e.target.closest('[data-dia]');
    if (dia) { sel = dia.dataset.dia; pintar(); return; }
    const m = e.target.closest('[data-mes]');
    if (m) { location.hash = `#/agenda?mes=${moverMes(mes, +m.dataset.mes)}`; return; }
    const el = e.target.closest('[data-acc]');
    if (!el) return;
    const acc = el.dataset.acc;
    if (ACC_CAMBIO.includes(acc)) accCambio(el);
    else if (acc === 'conf') responderAsignacion(el.dataset.id, el.dataset.estado);
    else if (acc === 'eliminar-mes') modalEliminarMes(mes);
    else if (acc === 'mios') { soloMios = el.dataset.v === '1'; pintar(); }
    else if (acc === 'nuevo') modalDia(null, el.dataset.fecha);
    else if (acc === 'generar') modalGenerarMes(mes);
    else if (acc === 'tipos') modalTipos();
  };
}

// ---------- modal: crear/editar día ----------
function modalDia(s, fechaPreset) {
  const x = s || {};
  const f0 = x.fecha ? aLocalInput(x.fecha) : '';
  const tipo0 = st.tipos.find(t => t.id === x.tipo_evento_id) || st.tipos.find(t => t.recurrente) || st.tipos[0];
  const fecha0 = f0.slice(0, 10) || fechaPreset || claveDia(new Date());
  const hora0 = f0.slice(11, 16) || tipo0?.hora?.slice(0, 5) || '';
  const ens0 = x.ensayo_fecha ? aLocalInput(x.ensayo_fecha) : (s ? '' : ensayoSugerido(tipo0, fecha0));
  const body = abrirModal(s ? 'Editar día' : 'Programar día', `
    <form id="fDia">
      <label>Tipo</label>
      <select name="tipo_evento_id">${st.tipos.map(t => `<option value="${t.id}" ${t.id === tipo0?.id ? 'selected' : ''}>${esc(t.emoji)} ${esc(t.nombre)}</option>`).join('')}</select>
      <label>Título</label><input name="titulo" required maxlength="120" value="${esc(x.titulo || tipo0?.nombre || '')}">
      <div class="fila">
        <div><label>Fecha</label><input name="fecha" type="date" required value="${fecha0}"></div>
        <div><label>Hora</label><input name="hora" type="time" required value="${hora0}"></div>
      </div>
      <label class="check"><input type="checkbox" name="conEnsayo" ${ens0 ? 'checked' : ''}> 🎹 Tiene ensayo previo</label>
      <div id="campoEns" ${ens0 ? '' : 'hidden'}><label>Fecha y hora del ensayo</label><input name="ensayo" type="datetime-local" value="${ens0}"></div>
      <label>Lugar</label><input name="lugar" maxlength="120" value="${esc(x.lugar)}">
      <label>Notas</label><textarea name="notas" maxlength="2000" placeholder="Vestimenta, indicaciones…">${esc(x.notas)}</textarea>
      <button class="btn prim blk" type="submit">${s ? 'Guardar' : 'Crear'}</button>
    </form>`);
  const form = $('#fDia', body);
  let ensTocado = !!s;
  form.ensayo.oninput = () => (ensTocado = true);
  const sugerir = () => {
    const t = st.tipos.find(t => t.id === form.tipo_evento_id.value);
    if (!ensTocado) {
      const sug = ensayoSugerido(t, form.fecha.value);
      form.ensayo.value = sug;
      form.conEnsayo.checked = !!sug;
      $('#campoEns', body).hidden = !sug;
    }
  };
  form.tipo_evento_id.onchange = () => {
    const t = st.tipos.find(t => t.id === form.tipo_evento_id.value);
    if (!s && st.tipos.some(o => o.nombre === form.titulo.value) || !form.titulo.value) form.titulo.value = t?.nombre || '';
    if (!s && t?.hora) form.hora.value = t.hora.slice(0, 5);
    sugerir();
  };
  form.fecha.onchange = sugerir;
  form.conEnsayo.onchange = () => { $('#campoEns', body).hidden = !form.conEnsayo.checked; ensTocado = true; };

  form.onsubmit = e => {
    e.preventDefault();
    ocupado(form.querySelector('[type=submit]'), async () => {
      const f = Object.fromEntries(new FormData(form));
      const t = st.tipos.find(t => t.id === f.tipo_evento_id);
      if (f.conEnsayo && !f.ensayo) return toast('Indica la fecha del ensayo', true);
      const datos = {
        tipo_evento_id: f.tipo_evento_id || null,
        tipo: esTipoEnsayo(t) ? 'ensayo' : 'evento',
        titulo: f.titulo.trim(),
        fecha: new Date(`${f.fecha}T${f.hora}`).toISOString(),
        ensayo_fecha: f.conEnsayo ? new Date(f.ensayo).toISOString() : null,
        lugar: f.lugar.trim() || null,
        notas: f.notas.trim() || null,
      };
      const { data, error } = s
        ? await sb.from('setlists').update(datos).eq('id', s.id).select('id').single()
        : await sb.from('setlists').insert({ ...datos, creado_por: st.uid }).select('id').single();
      if (error) return fallo(error, 'Día');
      cerrarModal(); toast('Guardado');
      if (s) rutear(); else location.hash = '#/dia/' + data.id;
    });
  };
}

// >>> PROPUESTA (funciones puras)
// Reglas de la propuesta del mes. No usa nada de fuera de esta sección
// (ni `st`, ni `sb`, ni el DOM): se prueba con `node --test tests/`.
/**
 * @typedef {{ id: string, fecha: string, tipo_evento_id: string,
 *   asignaciones: { perfil_id: string, rol: string, estado: string, dirige: boolean }[],
 *   items: { cancion_id: string, cantante_id: string|null, backup: boolean }[] }} Dia
 * @typedef {{ id: string, nombre: string, instrumento: string, tambien?: string[] }} Perfil
 * @typedef {{ perfil_id: string, desde: string, hasta: string, motivo: string }} Indisp
 * @typedef {{ perfil_id: string|null, rol: string, dirige: boolean, nuevo: boolean, fijo: boolean }} Puesto
 */
const ORDEN_ROLES_PROP = ['voz', 'piano', 'guitarra', 'guitarra_electrica', 'bajo', 'bateria', 'percusion', 'otro'];

/** Día calendario local (YYYY-MM-DD) de un instante ISO. */
function diaLocal(iso) {
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Moda de la cantidad de gente por rol, para cada tipo de evento.
 *  Cuentan todos los días del tipo (un rol ausente cuenta 0); si la moda es 0, el rol no entra. */
function plantillaEquipo(hist) {
  const porTipo = {}; // tipo -> [{ rol: cantidad }] (uno por día)
  (hist || []).forEach((d) => {
    const porRol = {};
    (d.asignaciones || []).forEach((a) => { porRol[a.rol] = (porRol[a.rol] || 0) + 1; });
    (porTipo[d.tipo_evento_id] ||= []).push(porRol);
  });
  const res = {};
  Object.entries(porTipo).forEach(([tipo, dias]) => {
    res[tipo] = {};
    new Set(dias.flatMap((r) => Object.keys(r))).forEach((rol) => {
      const m = {}; // cantidad -> veces
      dias.forEach((r) => { const c = r[rol] || 0; m[c] = (m[c] || 0) + 1; });
      // moda; en empate, la cantidad mayor
      const [cant] = Object.entries(m).sort((a, b) => b[1] - a[1] || Number(b[0]) - Number(a[0]))[0];
      if (Number(cant) > 0) res[tipo][rol] = Number(cant);
    });
  });
  return res;
}

/** Propone el equipo de cada día. Devuelve { [setlistId]: Puesto[] }.
 *  `bloqueados` (opcional): { [setlistId]: perfil_id[] } que dijeron "No puedo" ese día; ahí no se proponen.
 *  `previo` (opcional): los Dia[] del mes anterior. De ahí sale cuánta gente va por rol (si ese tipo tuvo
 *  equipo ese mes; si no, de toda la historia) y, a igual carga, va antes quien sirvió menos ese mes.
 *  `maxVoz` (opcional): máximo de días en el mes para cada voz. */
function proponerEquipo({ dias, hist, perfiles, indisp, bloqueados, previo, maxVoz }) {
  const conEquipo = (previo || []).filter((d) => (d.asignaciones || []).length);
  const plantilla = { ...plantillaEquipo(hist), ...plantillaEquipo(conEquipo) };
  const sirvioPrevio = {}; // perfil_id -> días que sirvió el mes anterior
  conEquipo.forEach((d) => new Set(d.asignaciones.map((a) => a.perfil_id)).forEach((id) => {
    sirvioPrevio[id] = (sirvioPrevio[id] || 0) + 1;
  }));
  const porId = new Map((perfiles || []).map((p) => [p.id, p]));
  const nombre = (id) => (porId.get(id)?.nombre || '').toLocaleLowerCase('es');
  const cmpTxt = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

  // Historia: quién sirvió cuándo, por rol+tipo, y quién dirigió.
  const candHist = {}; // `${tipo}|${rol}` -> Set(perfil_id)
  const ultimoServicio = {}; // perfil_id -> última fecha local
  const dirigioTipo = {}; // tipo -> Set(perfil_id)
  const ultimoDirigio = {}; // perfil_id -> última fecha local
  (hist || []).forEach((d) => {
    const f = diaLocal(d.fecha);
    (d.asignaciones || []).forEach((a) => {
      (candHist[`${d.tipo_evento_id}|${a.rol}`] ||= new Set()).add(a.perfil_id);
      if (!ultimoServicio[a.perfil_id] || f > ultimoServicio[a.perfil_id]) ultimoServicio[a.perfil_id] = f;
      if (a.dirige) {
        (dirigioTipo[d.tipo_evento_id] ||= new Set()).add(a.perfil_id);
        if (!ultimoDirigio[a.perfil_id] || f > ultimoDirigio[a.perfil_id]) ultimoDirigio[a.perfil_id] = f;
      }
    });
  });

  // Carga del mes: lo ya guardado cuenta desde el inicio.
  const carga = {}; // perfil_id -> días en el mes
  const dirigidos = {}; // perfil_id -> veces que dirige en el mes
  (dias || []).forEach((d) => {
    (d.asignaciones || []).forEach((a) => {
      carga[a.perfil_id] = (carga[a.perfil_id] || 0) + 1;
      if (a.dirige) dirigidos[a.perfil_id] = (dirigidos[a.perfil_id] || 0) + 1;
    });
  });

  const noDisponible = (id, f) => (indisp || []).some((i) => i.perfil_id === id && i.desde <= f && f <= i.hasta);
  const lleno = (id) => maxVoz != null && (carga[id] || 0) >= maxVoz;
  const cantaMes = new Set(); // voces ya puestas en el mes
  (dias || []).forEach((d) => (d.asignaciones || []).forEach((a) => { if (a.rol === 'voz') cantaMes.add(a.perfil_id); }));
  const esVoz = (id) => cantaMes.has(id) || porId.get(id)?.instrumento === 'voz';
  // (días en el mes asc, días el mes anterior asc, última vez que sirvió asc [nunca primero], nombre)
  const comparar = (a, b) => {
    const c = (carga[a] || 0) - (carga[b] || 0) || (sirvioPrevio[a] || 0) - (sirvioPrevio[b] || 0);
    if (c) return c;
    return cmpTxt(ultimoServicio[a] || '', ultimoServicio[b] || '') || cmpTxt(nombre(a), nombre(b));
  };

  const tambien = (id, rol) => !!porId.get(id)?.tambien?.includes(rol);
  const cantoPrevio = new Set(conEquipo.flatMap((d) => d.asignaciones.filter((a) => a.rol === 'voz').map((a) => a.perfil_id)));

  const res = {};
  const enOrden = [...(dias || [])].sort((a, b) => cmpTxt(a.fecha, b.fecha));
  enOrden.forEach((d) => {
    res[d.id] = (d.asignaciones || []).map((a) => ({ perfil_id: a.perfil_id, rol: a.rol, dirige: !!a.dirige, nuevo: false, fijo: true }));
  });

  // Llena los puestos que faltan de un día, solo de los roles que acepta `cual`
  const llenar = (d, cual) => {
    const f = diaLocal(d.fecha);
    const tipo = d.tipo_evento_id;
    const quiere = plantilla[tipo] || {};
    const puestos = res[d.id];
    const usados = new Set(puestos.map((p) => p.perfil_id).filter(Boolean));
    const bloq = new Set((bloqueados || {})[d.id] || []);
    const roles = [...new Set([...ORDEN_ROLES_PROP, ...Object.keys(quiere)])].filter((r) => quiere[r] && cual(r));
    roles.forEach((rol) => {
      const faltan = quiere[rol] - puestos.filter((p) => p.rol === rol && p.fijo).length;
      for (let i = 0; i < faltan; i++) {
        const libre = (id) => porId.has(id) && !usados.has(id) && !noDisponible(id, f) && !bloq.has(id) && !(rol === 'voz' && lleno(id));
        let nuevo;
        const deHist = candHist[`${tipo}|${rol}`] || new Set();
        const declarados = (perfiles || []).filter((p) => tambien(p.id, rol)).map((p) => p.id);
        // Quien cubre un segundo puesto no puede dejar vacío el suyo ese día
        const haceFalta = (id) => {
          const suyo = porId.get(id)?.instrumento;
          if (!suyo || suyo === rol || !quiere[suyo]) return false;
          const quedan = quiere[suyo] - puestos.filter((p) => p.rol === suyo).length;
          const otros = [...(candHist[`${tipo}|${suyo}`] || [])].filter((x) => x !== id && porId.has(x) && !usados.has(x) && !noDisponible(x, f) && !bloq.has(x));
          return quedan > 0 && !!candHist[`${tipo}|${suyo}`]?.has(id) && otros.length < quedan;
        };
        let cands = [...new Set([...deHist, ...declarados])].filter(libre).sort(comparar);
        if (cands.some((x) => !haceFalta(x))) cands = cands.filter((x) => !haceFalta(x));
        else if (cands.length && cands.every((x) => !deHist.has(x))) cands = [];
        // Voces: un instrumentista que no cantó el mes anterior solo entra si no hay más voces
        const habitual = (x) => porId.get(x)?.instrumento === 'voz' || cantoPrevio.has(x);
        if (rol === 'voz' && conEquipo.length && cands.some(habitual)) cands = cands.filter(habitual);
        if (!cands.length) {
          cands = (perfiles || []).filter((p) => p.instrumento === rol).map((p) => p.id).filter(libre).sort(comparar);
        }
        if (!cands.length) {
          puestos.push({ perfil_id: null, rol, dirige: false, nuevo: false, fijo: false });
          continue;
        }
        // En instrumentos, una voz que ya llegó a su máximo solo entra si no hay nadie más
        const id = cands.find((x) => !(esVoz(x) && lleno(x))) || cands[0];
        nuevo = !deHist.has(id);
        if (rol === 'voz') cantaMes.add(id);
        usados.add(id);
        carga[id] = (carga[id] || 0) + 1;
        if (!ultimoServicio[id] || f > ultimoServicio[id]) ultimoServicio[id] = f; // cuenta lo ya propuesto
        puestos.push({ perfil_id: id, rol, dirige: false, nuevo, fijo: false });
      }
    });
  };
  // Primero las voces de todo el mes: así quien canta y también toca no gasta sus días en el instrumento
  enOrden.forEach((d) => llenar(d, (r) => r === 'voz'));
  enOrden.forEach((d) => llenar(d, (r) => r !== 'voz'));

  enOrden.forEach((d) => {
    const f = diaLocal(d.fecha);
    const tipo = d.tipo_evento_id;
    const puestos = res[d.id];
    // Quién dirige: si ya hay uno fijo se queda; si no, rota entre las voces propuestas
    // (una voz fija no cambia: confirmar_propuesta no la manda, y el 👑 se perdería).
    const voces = puestos.filter((p) => p.rol === 'voz' && p.perfil_id && !p.fijo);
    if (voces.length && !puestos.some((p) => p.dirige)) {
      const dirigieron = voces.filter((p) => dirigioTipo[tipo]?.has(p.perfil_id));
      let elegida;
      if (dirigieron.length) {
        elegida = dirigieron.sort((a, b) =>
          (dirigidos[a.perfil_id] || 0) - (dirigidos[b.perfil_id] || 0) ||
          cmpTxt(ultimoDirigio[a.perfil_id] || '', ultimoDirigio[b.perfil_id] || '') ||
          cmpTxt(nombre(a.perfil_id), nombre(b.perfil_id)))[0];
      } else {
        elegida = voces.sort((a, b) => comparar(a.perfil_id, b.perfil_id))[0];
      }
      elegida.dirige = true;
      dirigidos[elegida.perfil_id] = (dirigidos[elegida.perfil_id] || 0) + 1;
      ultimoDirigio[elegida.perfil_id] = f;
    }
  });
  return res;
}


/**
 * @typedef {{ id: string, titulo: string, tono_original: string|null, ritmo: 'rapida'|'lenta'|null }} Cancion
 * @typedef {{ cancion_id: string, ultima_vez: string|null, veces_90d: number }} Hist
 * @typedef {{ cancion_id: string, cantante_id: string, tono: string }} Tono
 * @typedef {{ id: string, dia_semana: number, max_canciones?: number|null, backups?: number }} Tipo
 * @typedef {{ setlist_id: string, fecha: string, tipo_evento_id: string, cancion_id: string,
 *   cantante_id: string|null, ritmo: string|null }} HistItem
 * @typedef {{ cancion_id: string, cantante_id: string|null, tono: string|null, sinTono: boolean,
 *   backup: boolean, ritmo: string|null, nueva: boolean }} Pieza
 */

/** Máximo de canciones y backups de un tipo. Sin 024 (`max_canciones` undefined) usa el día de la semana. */
function topesDe(tipo) {
  const t = tipo || {};
  if (t.max_canciones === undefined) {
    if (t.dia_semana === 0) return { max: 10, backups: 2 };
    if (t.dia_semana === 3) return { max: 3, backups: 0 };
    return { max: null, backups: 0 };
  }
  return { max: t.max_canciones ?? null, backups: t.backups || 0 };
}

/** Tono de una canción para una voz: el guardado o el original (marcado "sin tono guardado"). */
function tonoPropuesto(cancionId, cantanteId, tonos, canciones) {
  const t = cantanteId && (tonos || []).find((x) => x.cancion_id === cancionId && x.cantante_id === cantanteId);
  if (t) return { tono: t.tono, sinTono: false };
  const c = (canciones || []).find((x) => x.id === cancionId);
  return { tono: c?.tono_original ?? null, sinTono: true };
}

/** Propone las canciones de cada día sin repertorio. Devuelve { [setlistId]: Pieza[] } en el orden final.
 *  `histDias` (opcional, los Dia[] pasados): si viene, los días sin canciones cuentan 0 en la mediana. */
function proponerRepertorio({ dias, equipo, tipos, canciones, historial, histItems, tonos, histDias }) {
  const cmpTxt = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const aDia = (iso) => { const [y, m, d] = diaLocal(iso).split('-').map(Number); return Date.UTC(y, m - 1, d) / 864e5; };
  const tipoPor = new Map((tipos || []).map((t) => [t.id, t]));
  const histPor = new Map((historial || []).map((h) => [h.cancion_id, h]));
  const titulo = (c) => (c.titulo || '').toLocaleLowerCase('es');

  // Historia por tipo: canciones por día (para la mediana) y mezcla de ritmos.
  const porSetlist = {}; // tipo -> setlist -> cantidad
  const ritmos = {}; // tipo -> { rapida, lenta }
  const cantoAntes = new Set(); // `${cantante}|${cancion}`
  (histItems || []).forEach((it) => {
    const s = (porSetlist[it.tipo_evento_id] ||= {});
    s[it.setlist_id] = (s[it.setlist_id] || 0) + 1;
    const r = (ritmos[it.tipo_evento_id] ||= { rapida: 0, lenta: 0 });
    if (it.ritmo === 'rapida' || it.ritmo === 'lenta') r[it.ritmo]++;
    if (it.cantante_id) cantoAntes.add(`${it.cantante_id}|${it.cancion_id}`);
  });
  if (histDias) { // cada día pasado del tipo cuenta, con 0 si no tuvo canciones
    const cant = {};
    (histItems || []).forEach((it) => { cant[it.setlist_id] = (cant[it.setlist_id] || 0) + 1; });
    Object.keys(porSetlist).forEach((t) => { porSetlist[t] = {}; });
    histDias.forEach((d) => { (porSetlist[d.tipo_evento_id] ||= {})[d.id] = cant[d.id] || 0; });
  }
  const mediana = (tipo) => {
    const v = Object.values(porSetlist[tipo] || {}).sort((a, b) => a - b);
    if (!v.length) return 0;
    const m = v.length >> 1;
    return v.length % 2 ? v[m] : Math.round((v[m - 1] + v[m]) / 2);
  };

  // Lo ya guardado en el mes cuenta para no repetir.
  const usadas = new Set();
  (dias || []).forEach((d) => (d.items || []).forEach((it) => usadas.add(it.cancion_id)));

  const res = {};
  [...(dias || [])].sort((a, b) => cmpTxt(a.fecha, b.fecha)).forEach((d) => {
    if ((d.items || []).length) return; // ya tiene repertorio: no se toca
    const tipo = d.tipo_evento_id;
    const topes = topesDe(tipoPor.get(tipo));
    let total = mediana(tipo);
    if (topes.max != null) total = Math.min(total, topes.max);
    if (total <= 0) return;
    const nBackup = Math.min(topes.backups, total);
    const nPrin = total - nBackup;
    const r = ritmos[tipo] || { rapida: 0, lenta: 0 };
    const conRitmo = r.rapida + r.lenta;
    const nRap = conRitmo ? Math.round((r.rapida / conRitmo) * nPrin) : 0;
    const nLen = conRitmo ? nPrin - nRap : 0;

    // Elegibles del día, por prioridad.
    const hoy = aDia(d.fecha);
    const puntaje = new Map();
    const elegibles = (canciones || []).filter((c) => {
      if (usadas.has(c.id)) return false;
      const h = histPor.get(c.id);
      if (!h?.ultima_vez) { puntaje.set(c.id, 10000 - 10 * (h?.veces_90d || 0)); return true; }
      const desde = hoy - aDia(h.ultima_vez);
      puntaje.set(c.id, desde - 10 * (h.veces_90d || 0));
      return desde >= 28;
    }).sort((a, b) => puntaje.get(b.id) - puntaje.get(a.id) || cmpTxt(titulo(a), titulo(b)));

    const tomadas = new Set();
    let hayNueva = false;
    const esNueva = (c) => !histPor.get(c.id)?.ultima_vez;
    const tomar = (ritmo) => {
      const ok = (c) => !tomadas.has(c.id) && !(hayNueva && esNueva(c));
      const c = ritmo
        ? elegibles.find((x) => ok(x) && x.ritmo === ritmo) || elegibles.find((x) => ok(x) && !x.ritmo)
        : elegibles.find(ok);
      if (!c) return null;
      tomadas.add(c.id);
      if (esNueva(c)) hayNueva = true;
      return c;
    };
    const llenar = (n, ritmo) => { const out = []; for (let i = 0; i < n; i++) { const c = tomar(ritmo); if (c) out.push(c); } return out; };

    const orden = { rapida: 0, lenta: 1 };
    const libres = llenar(nPrin - nRap - nLen, null)
      .sort((a, b) => (orden[a.ritmo] ?? 2) - (orden[b.ritmo] ?? 2));
    const principal = [...llenar(nRap, 'rapida'), ...llenar(nLen, 'lenta'), ...libres];
    const backups = [];
    for (let i = 0; i < nBackup; i++) { const c = tomar(i % 2 ? 'lenta' : 'rapida'); if (c) backups.push(c); }
    if (!principal.length && !backups.length) return;
    principal.concat(backups).forEach((c) => usadas.add(c.id));

    // Reparto parejo entre las voces del día; quien dirige abre.
    const puestos = (equipo || {})[d.id] || [];
    const voces = [...new Set(puestos.filter((p) => p.rol === 'voz' && p.perfil_id).map((p) => p.perfil_id))];
    const dirige = puestos.find((p) => p.rol === 'voz' && p.perfil_id && p.dirige)?.perfil_id || null;
    const cuenta = Object.fromEntries(voces.map((v) => [v, 0]));
    const afin = (v, c) => cantoAntes.has(`${v}|${c.id}`) || (tonos || []).some((t) => t.cantante_id === v && t.cancion_id === c.id);
    const menos = (vs) => vs.reduce((a, b) => (cuenta[b] < cuenta[a] ? b : a));
    const repartir = (lista, base) => {
      const tope = voces.length ? Math.ceil((base + lista.length) / voces.length) : 0;
      const quien = new Array(lista.length).fill(null);
      const dar = (i, v) => { quien[i] = v; cuenta[v]++; };
      if (!voces.length) return quien;
      if (dirige && base === 0 && lista.length) dar(0, dirige);
      lista.forEach((c, i) => { // primero, quien ya tiene la canción
        if (quien[i]) return;
        const vs = voces.filter((v) => cuenta[v] < tope && afin(v, c));
        if (vs.length) dar(i, menos(vs));
      });
      lista.forEach((c, i) => {
        if (quien[i]) return;
        const vs = voces.filter((v) => cuenta[v] < tope);
        dar(i, menos(vs.length ? vs : voces));
      });
      return quien;
    };
    const qPrin = repartir(principal, 0);
    const qBack = repartir(backups, principal.length);

    const pieza = (c, cantante_id, backup) => ({
      cancion_id: c.id, cantante_id, ...tonoPropuesto(c.id, cantante_id, tonos, canciones),
      backup, ritmo: c.ritmo || null, nueva: esNueva(c),
    });
    res[d.id] = [
      ...principal.map((c, i) => pieza(c, qPrin[i], false)),
      ...backups.map((c, i) => pieza(c, qBack[i], true)),
    ];
  });
  return res;
}

/** Historial para la regla de 4 semanas, sumando lo ya guardado entre hoy y el inicio del mes
 *  (`proximas` = [{ cancion_id, fecha }]): cada canción toma la fecha más tardía como `ultima_vez`. */
function historialConProximas(historial, proximas) {
  const res = new Map((historial || []).map((h) => [h.cancion_id, h]));
  (proximas || []).forEach(({ cancion_id, fecha }) => {
    const h = res.get(cancion_id);
    if (!h) res.set(cancion_id, { cancion_id, ultima_vez: fecha, veces_90d: 0 });
    else if (!h.ultima_vez || new Date(fecha) > new Date(h.ultima_vez)) res.set(cancion_id, { ...h, ultima_vez: fecha });
  });
  return [...res.values()];
}

/** Las canciones de la voz que sale pasan a la que entra, con su tono (o el original marcado). */
function reasignarCanciones(piezas, deId, aId, tonos, canciones) {
  return (piezas || []).map((p) => (p.cantante_id === deId
    ? { ...p, cantante_id: aId || null, ...tonoPropuesto(p.cancion_id, aId, tonos, canciones) }
    : p));
}

/** Quita de una propuesta guardada lo que ya no existe: puestos con perfil borrado quedan en "Falta"
 *  (perfil_id null), piezas con canción borrada desaparecen, cantantes borrados quedan sin cantante. */
function limpiarPropuesta(prop, { perfiles, canciones }) {
  const equipo = {};
  Object.entries(prop.equipo || {}).forEach(([id, puestos]) => {
    equipo[id] = puestos.map((p) => (p.perfil_id && !perfiles.has(p.perfil_id)
      ? { ...p, perfil_id: null, dirige: false, nuevo: false, fijo: false } : p));
  });
  const repertorio = {};
  Object.entries(prop.repertorio || {}).forEach(([id, piezas]) => {
    repertorio[id] = piezas.filter((p) => canciones.has(p.cancion_id))
      .map((p) => (p.cantante_id && !perfiles.has(p.cantante_id) ? { ...p, cantante_id: null } : p));
  });
  return { ...prop, equipo, repertorio };
}

/** Carga de confirmar_propuesta: solo puestos propuestos (no fijos, con persona) y días sin repertorio guardado. */
function payloadPropuesta(p) {
  const dias = (p.dias || []).map((d) => {
    const puestos = ((p.equipo || {})[d.id] || []).filter((x) => x.perfil_id);
    const cupos = {}; // total de puestos por rol (fijos + propuestos): el servidor no llena más que esto
    puestos.forEach((x) => { cupos[x.rol] = (cupos[x.rol] || 0) + 1; });
    return {
    setlist_id: d.id, cupos,
    asignaciones: puestos.filter((x) => !x.fijo)
      .map((x) => ({ perfil_id: x.perfil_id, rol: x.rol, dirige: !!x.dirige })),
    items: d.guardadas ? [] : (((p.repertorio || {})[d.id]) || []).map((x, i) => ({
      cancion_id: x.cancion_id, cantante_id: x.cantante_id || null, tono: x.tono || null, backup: !!x.backup, orden: i,
    })),
    };
  });
  return { mes: p.mes, dias };
}

const PROP = { diaLocal, plantillaEquipo, proponerEquipo, topesDe, proponerRepertorio, historialConProximas, reasignarCanciones, limpiarPropuesta, payloadPropuesta };
// <<< PROPUESTA

// ---------- propuesta del mes: datos y borrador en el celular ----------
const claveBorrador = mes => 'arpas.propuesta.' + mes;
function guardarBorrador(p) {
  try { localStorage.setItem(claveBorrador(p.mes), JSON.stringify(p)); return true; } catch { return false; }
}
function leerBorrador(mes) {
  try { return JSON.parse(localStorage.getItem(claveBorrador(mes)) || 'null'); } catch { return null; }
}
function borrarBorrador(mes) {
  try { localStorage.removeItem(claveBorrador(mes)); } catch { /* nada */ }
}

const MAX_VOZ_MES = 3; // días que sirve cada voz al mes, como máximo

/** Reúne los datos del mes y de los 3 meses anteriores, y arma la propuesta de equipo y repertorio. */
async function armarPropuesta(mes, tipoIds) {
  const [ini, fin] = rangoMes(mes);
  const hIni = new Date(ini.getFullYear(), ini.getMonth() - 3, 1);
  const ultimo = new Date(fin.getFullYear(), fin.getMonth(), fin.getDate() - 1);
  const sinRechazados = d => ({ ...d, asignaciones: (d.asignaciones || []).filter(a => a.estado !== 'rechazado') });
  const selMes = `id, fecha, tipo_evento_id, asignaciones(${SEL_ASIG()}), items:setlist_items(cancion_id, cantante_id${st.faltaV24 ? '' : ', backup'})`;
  const selHist = `id, fecha, tipo_evento_id, asignaciones(${SEL_ASIG()}), items:setlist_items(cancion_id, cantante_id${st.faltaV6 ? '' : ', ritmo, cancion:canciones(ritmo)'})`;
  // Días entre hoy y el inicio del mes: sus canciones guardadas cuentan para la regla de 4 semanas
  // (historial_canciones solo cuenta días pasados).
  const hoy0 = new Date(); hoy0.setHours(0, 0, 0, 0);
  const [rMes, rHist, rCan, rTodos, historial, rTon, indisp, rProx] = await Promise.all([
    sb.from('setlists').select(selMes).in('tipo_evento_id', tipoIds).gte('fecha', isoSinMs(ini)).lt('fecha', isoSinMs(fin)).order('fecha'),
    sb.from('setlists').select(selHist).in('tipo_evento_id', tipoIds).gte('fecha', isoSinMs(hIni)).lt('fecha', isoSinMs(ini)).order('fecha'),
    sb.from('canciones').select('id, titulo, tono_original' + (st.faltaV6 ? '' : ', ritmo')),
    sb.from('setlists').select('id, fecha, items:setlist_items(cancion_id)').gte('fecha', isoSinMs(ini)).lt('fecha', isoSinMs(fin)),
    cargarHistorial(),
    sb.from('tonos_cantante').select('cancion_id, cantante_id, tono'),
    cargarIndisp(claveDia(ini), claveDia(ultimo)),
    hoy0 < ini
      ? sb.from('setlists').select('fecha, items:setlist_items(cancion_id)').gte('fecha', isoSinMs(hoy0)).lt('fecha', isoSinMs(ini))
      : Promise.resolve({ data: [] }),
  ]);
  for (const r of [rMes, rHist, rCan, rTodos, rTon, rProx]) if (r.error) throw r.error;

  // Quien dijo "No puedo" a un día no se vuelve a proponer para ese mismo día.
  const bloqueados = {};
  (rMes.data || []).forEach(d => (d.asignaciones || []).forEach(a => {
    if (a.estado === 'rechazado') (bloqueados[d.id] ||= []).push(a.perfil_id);
  }));
  const proximas = (rProx.data || []).flatMap(d => (d.items || []).map(it => ({ cancion_id: it.cancion_id, fecha: d.fecha })));
  const dias = (rMes.data || []).map(sinRechazados);
  const histDias = (rHist.data || []).map(sinRechazados);
  const histItems = histDias.flatMap(d => (d.items || []).map(it => ({
    setlist_id: d.id, fecha: d.fecha, tipo_evento_id: d.tipo_evento_id,
    cancion_id: it.cancion_id, cantante_id: it.cantante_id, ritmo: it.ritmo || it.cancion?.ritmo || null,
  })));
  // Canciones ya guardadas en días de otros tipos del mes: cuentan como usadas, sin entrar a la propuesta.
  const propios = new Set(dias.map(d => d.id));
  const otros = (rTodos.data || []).filter(d => !propios.has(d.id) && (d.items || []).length);
  const canciones = rCan.data || [], tonos = rTon.data || [];
  const hist = [...historial.values()];
  const perfiles = aprobados();
  const iniPrevio = new Date(ini.getFullYear(), ini.getMonth() - 1, 1);
  const previo = histDias.filter(d => new Date(d.fecha) >= iniPrevio);
  const equipo = PROP.proponerEquipo({ dias, hist: histDias, perfiles, indisp, bloqueados, previo, maxVoz: MAX_VOZ_MES });
  const repertorio = PROP.proponerRepertorio({
    dias: [...dias, ...otros], equipo, tipos: st.tipos, canciones,
    historial: PROP.historialConProximas(hist, proximas), histItems, tonos, histDias,
  });
  return {
    mes, creada: new Date().toISOString(),
    // guardadas: el día ya tenía repertorio; no se toca (confirmar_propuesta lo omite)
    dias: dias.map(d => ({ id: d.id, fecha: d.fecha, tipo_evento_id: d.tipo_evento_id, guardadas: (d.items || []).length > 0 })),
    equipo, repertorio,
    base: {
      canciones, historial: hist, tonos, indisp,
      // canciones guardadas entre hoy y el inicio del mes (regla de 4 semanas al cambiar o agregar)
      proximas,
      // canciones ya guardadas en cualquier día del mes (todos los tipos): no se ofrecen al cambiar o agregar
      usadasMes: [...new Set((rTodos.data || []).flatMap(d => (d.items || []).map(it => it.cancion_id)))],
      histEquipo: histDias.map(d => ({ id: d.id, fecha: d.fecha, tipo_evento_id: d.tipo_evento_id,
        asignaciones: d.asignaciones.map(a => ({ perfil_id: a.perfil_id, rol: a.rol, dirige: !!a.dirige })) })),
    },
  };
}

// ---------- modal: generar mes ----------
function modalGenerarMes(mes) {
  const rec = st.tipos.filter(t => t.recurrente && t.dia_semana != null);
  if (!rec.length) return toast('No hay tipos recurrentes. Configúralos en ⚙️ Tipos y horarios', true);
  const body = abrirModal('Generar mes', `
    <form id="fGen">
      <label>Mes</label><input name="mes" type="month" required value="${mes}">
      <label>Crear automáticamente</label>
      ${rec.map(t => `<label class="check"><input type="checkbox" name="t" value="${t.id}" checked>
        ${esc(t.emoji)} ${esc(t.nombre)} — todos los ${DIAS_SEM[t.dia_semana].toLowerCase()} ${t.hora ? t.hora.slice(0, 5) : '(sin hora)'}${t.ensayo_hora ? ` · ensayo ${t.ensayo_dia_semana == null ? 'mismo día' : DIAS_SEM[t.ensayo_dia_semana].toLowerCase()} ${t.ensayo_hora.slice(0, 5)}` : ''}</label>`).join('')}
      <p class="ayuda">Los días que ya existan no se duplican. Después puedes editar cada día.</p>
      <label class="check"><input type="checkbox" name="proponer" checked> Proponer equipo y canciones</label>
      <button class="btn prim blk" type="submit">Generar</button>
    </form>`);
  const form = $('#fGen', body);
  form.onsubmit = e => {
    e.preventDefault();
    ocupado(form.querySelector('[type=submit]'), async () => {
      const fd = new FormData(form);
      const elegidos = rec.filter(t => fd.getAll('t').includes(t.id));
      const m = fd.get('mes');
      const proponer = fd.get('proponer') != null && elegidos.length > 0;
      if (proponer && leerBorrador(m) && !confirm('Ya tienes una propuesta sin confirmar de este mes. ¿Reemplazarla?')) return;
      const [ini, fin] = rangoMes(m);
      const { data: existentes, error: e1 } = await sb.from('setlists').select('tipo_evento_id, fecha')
        .gte('fecha', isoSinMs(ini)).lt('fecha', isoSinMs(fin));
      if (e1) return fallo(e1, 'Generar');
      const ya = new Set(existentes.map(x => `${x.tipo_evento_id}|${claveDia(new Date(x.fecha))}`));
      const filas = [];
      for (let d = new Date(ini); d < fin; d.setDate(d.getDate() + 1)) {
        const k = claveDia(d);
        for (const t of elegidos) {
          if (d.getDay() !== t.dia_semana || ya.has(`${t.id}|${k}`)) continue;
          const ens = ensayoSugerido(t, k);
          filas.push({
            titulo: t.nombre, tipo: esTipoEnsayo(t) ? 'ensayo' : 'evento', tipo_evento_id: t.id,
            fecha: new Date(`${k}T${(t.hora || '00:00').slice(0, 5)}`).toISOString(),
            ensayo_fecha: ens ? new Date(ens).toISOString() : null, creado_por: st.uid,
          });
        }
      }
      if (!filas.length && !proponer) { cerrarModal(); return toast('Ese mes ya estaba generado'); }
      if (filas.length) {
        const { error } = await sb.from('setlists').insert(filas);
        if (error) return fallo(error, 'Generar');
      }
      if (proponer) {
        let p;
        try { p = await armarPropuesta(m, elegidos.map(t => t.id)); } catch (err) { return fallo(err, 'Propuesta'); }
        if (!guardarBorrador(p)) return toast('No se pudo guardar la propuesta en este celular', true);
        cerrarModal();
        toast(filas.length ? `Se crearon ${filas.length} días` : 'Propuesta lista');
        const destP = '#/propuesta?mes=' + m;
        if (location.hash === destP) rutear(); else location.hash = destP;
        return;
      }
      cerrarModal(); toast(`Se crearon ${filas.length} días`);
      const destino = `#/agenda?mes=${m}`;
      if (location.hash === destino) rutear(); else location.hash = destino;
    });
  };
}

// ---------- modal: tipos y horarios ----------
function modalTipos(editar) {
  if (editar !== undefined) return modalTipoForm(editar);
  const desc = t => [
    t.recurrente && t.dia_semana != null ? `Cada ${DIAS_SEM[t.dia_semana].toLowerCase()}` : 'Sin día fijo',
    t.hora ? t.hora.slice(0, 5) : '',
    t.ensayo_hora ? `ensayo ${t.ensayo_dia_semana == null ? 'mismo día' : DIAS_SEM[t.ensayo_dia_semana].toLowerCase()} ${t.ensayo_hora.slice(0, 5)}` : '',
  ].filter(Boolean).join(' · ');
  const body = abrirModal('Tipos y horarios', `
    <p class="ayuda" style="margin-top:0">Horarios predeterminados al programar o generar el mes. Cada día se puede ajustar después.</p>
    <div class="lista">${st.tipos.map(t => `
      <div class="item" data-tipo="${t.id}" style="border-left:3px solid ${esc(t.color)}">
        <span style="font-size:22px">${esc(t.emoji)}</span>
        <div class="info"><b>${esc(t.nombre)}</b><small>${esc(desc(t))}</small></div><span>✏️</span>
      </div>`).join('')}</div>
    <button class="btn blk" id="bNuevoTipo">＋ Nuevo tipo de día</button>`);
  body.querySelectorAll('[data-tipo]').forEach(el => (el.onclick = () => modalTipoForm(st.tipos.find(t => t.id === el.dataset.tipo))));
  $('#bNuevoTipo', body).onclick = () => modalTipoForm(null);
}

function modalTipoForm(t) {
  const x = t || { emoji: '⭐', color: '#c58af0', recurrente: false };
  const optDias = (sel, extra) => extra + DIAS_SEM.map((d, i) => `<option value="${i}" ${sel === i ? 'selected' : ''}>${d}</option>`).join('');
  const ensSel = x.ensayo_hora ? (x.ensayo_dia_semana == null ? 'mismo' : x.ensayo_dia_semana) : '';
  const body = abrirModal(t ? 'Editar tipo de día' : 'Nuevo tipo de día', `
    <form id="fTipo">
      <div class="fila">
        <div style="flex:0 0 70px"><label>Emoji</label><input name="emoji" maxlength="4" required value="${esc(x.emoji)}"></div>
        <div><label>Nombre</label><input name="nombre" required maxlength="60" value="${esc(x.nombre)}"></div>
        <div style="flex:0 0 60px"><label>Color</label><input name="color" type="color" value="${esc(x.color)}" style="padding:4px;height:46px"></div>
      </div>
      <label class="check"><input type="checkbox" name="recurrente" ${x.recurrente ? 'checked' : ''}> Se repite cada semana (para "Generar mes")</label>
      <div class="fila">
        <div><label>Día</label><select name="dia_semana">${optDias(x.dia_semana, '<option value="">Sin día fijo</option>')}</select></div>
        <div><label>Hora</label><input name="hora" type="time" value="${x.hora ? x.hora.slice(0, 5) : ''}"></div>
      </div>
      <div class="fila">
        <div><label>Ensayo</label><select name="ensayo_dia">
          <option value="" ${ensSel === '' ? 'selected' : ''}>Sin ensayo fijo</option>
          <option value="mismo" ${ensSel === 'mismo' ? 'selected' : ''}>El mismo día</option>
          ${DIAS_SEM.map((d, i) => `<option value="${i}" ${ensSel === i ? 'selected' : ''}>${d} anterior</option>`).join('')}</select></div>
        <div><label>Hora de ensayo</label><input name="ensayo_hora" type="time" value="${x.ensayo_hora ? x.ensayo_hora.slice(0, 5) : ''}"></div>
      </div>
      ${st.faltaV24 ? '' : `<div class="fila">
        <div><label>Máx. canciones</label><input name="max_canciones" type="number" min="1" max="30" inputmode="numeric" placeholder="Sin tope" value="${x.max_canciones ?? ''}"></div>
        <div><label>Backup</label><input name="backups" type="number" min="0" max="5" inputmode="numeric" value="${x.backups ?? 0}"></div>
      </div>
      <p class="ayuda" style="margin-top:0">Backup = canciones de reserva al final del repertorio.</p>`}
      <button class="btn prim blk" type="submit">Guardar</button>
      ${t ? '<button class="btn peligro blk" type="button" id="bBorrarTipo">Eliminar tipo</button>' : ''}
      <button class="btn blk" type="button" id="bVolver">‹ Volver</button>
    </form>`);
  const form = $('#fTipo', body);
  $('#bVolver', body).onclick = () => modalTipos();
  form.onsubmit = e => {
    e.preventDefault();
    ocupado(form.querySelector('[type=submit]'), async () => {
      const f = Object.fromEntries(new FormData(form));
      if (f.recurrente && f.dia_semana === '') return toast('Un tipo que se repite necesita día', true);
      if (f.ensayo_dia !== '' && !f.ensayo_hora) return toast('Indica la hora del ensayo', true);
      const datos = {
        emoji: f.emoji.trim(), nombre: f.nombre.trim(), color: f.color, recurrente: !!f.recurrente,
        dia_semana: f.dia_semana === '' ? null : +f.dia_semana, hora: f.hora || null,
        ensayo_dia_semana: f.ensayo_dia === '' || f.ensayo_dia === 'mismo' ? null : +f.ensayo_dia,
        ensayo_hora: f.ensayo_dia === '' ? null : f.ensayo_hora,
      };
      if (!st.faltaV24) {
        const mx = f.max_canciones === '' || f.max_canciones == null ? null : Math.round(+f.max_canciones);
        const bk = f.backups === '' || f.backups == null ? 0 : Math.round(+f.backups);
        if (mx !== null && !(mx >= 1 && mx <= 30)) return toast('Máx. canciones: entre 1 y 30, o vacío para sin tope', true);
        if (!(bk >= 0 && bk <= 5)) return toast('Backup: entre 0 y 5', true);
        datos.max_canciones = mx; datos.backups = bk;
      }
      const { error } = t
        ? await sb.from('tipos_evento').update(datos).eq('id', t.id)
        : await sb.from('tipos_evento').insert({ ...datos, orden: st.tipos.length + 1 });
      if (error) return fallo(error, 'Tipo');
      await cargarTipos(); toast('Guardado'); modalTipos();
    });
  };
  const bb = $('#bBorrarTipo', body);
  if (bb) bb.onclick = async () => {
    if (!confirm(`¿Eliminar el tipo "${t.nombre}"? Los días ya creados se conservan.`)) return;
    const { error } = await sb.from('tipos_evento').delete().eq('id', t.id);
    if (error) return fallo(error, 'Tipo');
    await cargarTipos(); toast('Eliminado'); modalTipos();
  };
}

// ---------- modal: asignar equipo ----------
async function modalAsignar(s, rolInicial) {
  const ind = await cargarIndisp(claveDia(new Date(s.fecha)), claveDia(new Date(s.fecha)));
  const nd = pid => ind.find(i => i.perfil_id === pid);
  let rol = ROLES[rolInicial] ? rolInicial : 'voz';
  let asig = [...(s.asignaciones || [])];
  const relevante = p => tocaRol(p, rol);
  const conDirige = () => rol === 'voz' && !st.faltaV4;
  const pintar = () => {
    const gente = aprobados().sort((a, b) => relevante(b) - relevante(a) || a.nombre.localeCompare(b.nombre));
    const corte = gente.findIndex(p => !relevante(p));
    const body = abrirModal('Equipo del día', `
      <p class="ayuda" style="margin-top:0">${esc(s.titulo)} · ${fmtCorta(s.fecha)} ${fmtHora(s.fecha)}</p>
      <div class="segmentado">${Object.entries(ROLES).map(([k, v]) => {
        const n = asig.filter(a => a.rol === k).length;
        return `<button type="button" data-rol="${k}" class="${k === rol ? 'activo' : ''}">${esc(v)}${n ? ` (${n})` : ''}</button>`;
      }).join('')}</div>
      ${conDirige() ? '<p class="ayuda" style="margin-top:0">Marca 👑 a quien dirige este día (puede ser más de uno).</p>' : ''}
      <form id="fAsig"><div class="lista-check">
        ${gente.map((p, i) => {
          const actual = asig.find(a => a.perfil_id === p.id && a.rol === rol);
          const otros = asig.filter(a => a.perfil_id === p.id && a.rol !== rol).map(etiquetaRol).join(', ');
          return `${i === corte && corte > 0 ? '<div class="sep-check">Otros integrantes</div>' : ''}
            <div class="fila-check-wrap">
            <label class="check fila-check${nd(p.id) ? ' no-disp' : ''}"><input type="checkbox" name="p" value="${p.id}" ${actual ? 'checked' : ''}>
            <span><b>${esc(p.nombre)}</b> <small>${esc(INSTRUMENTOS[p.instrumento] || '')}${otros ? ' · ya en: ' + esc(otros) : ''}</small>${nd(p.id) ? `<small class="nd">🚫 No disponible${nd(p.id).motivo ? ': ' + esc(nd(p.id).motivo) : ''}</small>` : ''}</span>
            ${actual ? `<span title="${actual.estado}">${ICON_ESTADO[actual.estado]}</span>` : ''}</label>
            ${conDirige() ? `<label class="dirige-tg" title="Dirige"><input type="checkbox" name="d" value="${p.id}" ${actual?.dirige ? 'checked' : ''}><span>👑</span></label>` : ''}
            </div>`;
        }).join('')}
      </div>
      <button class="btn prim blk" type="submit">Guardar ${esc(ROLES[rol])}</button></form>
      <button class="btn blk" data-cerrar>Listo</button>`);
    body.querySelectorAll('[data-rol]').forEach(b => (b.onclick = () => { rol = b.dataset.rol; pintar(); }));
    const form = $('#fAsig', body);
    // Marcar 👑 implica estar asignado como Voz
    form.querySelectorAll('[name=d]').forEach(d => (d.onchange = () => {
      if (d.checked) form.querySelector(`[name=p][value="${d.value}"]`).checked = true;
    }));
    form.querySelectorAll('[name=p]').forEach(c => (c.onchange = () => {
      const d = form.querySelector(`[name=d][value="${c.value}"]`);
      if (d && !c.checked) d.checked = false;
    }));
    form.onsubmit = e => {
      e.preventDefault();
      ocupado(form.querySelector('[type=submit]'), async () => {
        const fd = new FormData(form);
        const quiero = new Set(fd.getAll('p'));
        const dirigen = new Set(fd.getAll('d'));
        const actuales = asig.filter(a => a.rol === rol);
        const quitar = actuales.filter(a => !quiero.has(a.perfil_id)).map(a => a.id);
        const agregar = [...quiero].filter(pid => !actuales.some(a => a.perfil_id === pid))
          .map(pid => ({ setlist_id: s.id, perfil_id: pid, rol, ...(conDirige() ? { dirige: dirigen.has(pid) } : {}) }));
        const cambiar = conDirige()
          ? actuales.filter(a => quiero.has(a.perfil_id) && !!a.dirige !== dirigen.has(a.perfil_id)) : [];
        if (quitar.length) { const { error } = await sb.from('asignaciones').delete().in('id', quitar); if (error) return fallo(error, 'Equipo'); }
        if (agregar.length) { const { error } = await sb.from('asignaciones').insert(agregar); if (error) return fallo(error, 'Equipo'); }
        for (const a of cambiar) {
          const { error } = await sb.from('asignaciones').update({ dirige: dirigen.has(a.perfil_id) }).eq('id', a.id);
          if (error) return fallo(error, 'Equipo');
        }
        const { data } = await sb.from('asignaciones').select(SEL_ASIG()).eq('setlist_id', s.id);
        asig = data || [];
        s.asignaciones = asig;
        toast(`${ROLES[rol]} guardado`);
        pintar();
      });
    };
  };
  pintar();
  dlg.addEventListener('close', () => rutear(), { once: true });
}

// ---------- vista: propuesta del mes ----------
const diaCortoProp = f => { const d = new Date(f); return `${DIAS_SEM[d.getDay()].slice(0, 3)} ${d.getDate()}`; };
const diaLargoProp = f => { const d = new Date(f); return `${DIAS_SEM[d.getDay()].toLowerCase()} ${d.getDate()}`; };
const diaTituloProp = f => { const d = new Date(f); return `${DIAS_SEM[d.getDay()]} ${d.getDate()}`; };
const diasTxt = n => `${n} día${n === 1 ? '' : 's'}`;

async function vistaPropuesta(ctx) {
  const mes = ctx.q.get('mes') || '';
  if (!esAdmin() || !/^\d{4}-\d{2}$/.test(mes)) { location.replace('#/agenda'); return; }
  const titulo = 'Propuesta de ' + nombreMes(mes);
  const atras = '#/agenda?mes=' + mes;
  const guardada = leerBorrador(mes);
  if (!guardada?.dias || !guardada.base) {
    app.innerHTML = encabezado(titulo, { atras }) + `
      <div class="card vacio"><span class="grande">🗓️</span>No hay una propuesta sin confirmar de este mes.<br>
        <button type="button" class="btn prim" data-acc="generar" style="margin-top:14px">Generar propuesta</button></div>`;
    app.onclick = e => { if (e.target.closest('[data-acc=generar]')) modalGenerarMes(mes); };
    return;
  }
  // Lo que ya no existe (perfiles o canciones borrados) se descarta antes de mostrar.
  const p = PROP.limpiarPropuesta(guardada, {
    perfiles: new Set(aprobados().map(x => x.id)),
    canciones: new Set((guardada.base.canciones || []).map(c => c.id)),
  });
  const base = p.base;
  const dias = [...p.dias].sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0));
  const diaPor = new Map(dias.map(d => [d.id, d]));
  const canPor = new Map((base.canciones || []).map(c => [c.id, c]));
  const histPor = new Map((base.historial || []).map(h => [h.cancion_id, h]));
  // Para la regla de 4 semanas: también lo guardado entre hoy y el inicio del mes (borradores viejos no lo traen)
  const histRegla = new Map(PROP.historialConProximas(base.historial, base.proximas).map(h => [h.cancion_id, h]));
  const sirvio = new Set(); // `${tipo}|${rol}|${perfil}` en los 3 meses anteriores
  (base.histEquipo || []).forEach(d => (d.asignaciones || []).forEach(a => sirvio.add(`${d.tipo_evento_id}|${a.rol}|${a.perfil_id}`)));
  let tab = ctx.q.get('tab') === 'repertorio' ? 'repertorio' : 'equipo';

  const puestosDe = id => p.equipo[id] || [];
  const vocesDe = id => [...new Set(puestosDe(id).filter(x => x.rol === 'voz' && x.perfil_id).map(x => x.perfil_id))];
  const cargaMes = () => {
    const m = new Map();
    dias.forEach(d => new Set(puestosDe(d.id).filter(x => x.perfil_id).map(x => x.perfil_id)).forEach(id => m.set(id, (m.get(id) || 0) + 1)));
    return m;
  };
  const noDispEn = (id, d) => { const k = PROP.diaLocal(d.fecha); return (base.indisp || []).find(i => i.perfil_id === id && i.desde <= k && k <= i.hasta); };
  const nombresVoces = ids => (ids.length ? new Intl.ListFormat('es', { type: 'conjunction' }).format(ids.map(nombreCorto)) : 'sin voces');
  const ordenarPiezas = id => { const l = p.repertorio[id] || []; p.repertorio[id] = [...l.filter(x => !x.backup), ...l.filter(x => x.backup)]; };
  const guardar = () => { if (!guardarBorrador(p)) toast('No se pudo guardar la propuesta en este celular', true); pintar(); };

  app.innerHTML = encabezado(titulo, { atras, sub: `${diasTxt(dias.length)} · nada se ha guardado todavía` }) + '<div class="prop" id="prop"></div>';
  const cuerpo = $('#prop');

  // ---------- Equipo ----------
  const celda = (d, x, i) => {
    const txt = x.perfil_id ? `${x.dirige ? '<span aria-label="dirige">👑</span> ' : ''}${esc(nombreCorto(x.perfil_id))}` : 'Falta';
    const cls = !x.perfil_id ? 'prop-falta' : x.nuevo ? 'prop-nuevo' : '';
    if (x.fijo) return `<span class="p prop-fijo" title="Ya estaba asignado">${txt}</span>`;
    return `<button type="button" class="prop-p" data-puesto="${d.id}|${i}"><span class="${cls}">${txt}</span></button>`;
  };
  const htmlEquipo = () => {
    const roles = [...new Set([...Object.keys(ROLES), ...dias.flatMap(d => puestosDe(d.id).map(x => x.rol))])]
      .filter(r => dias.some(d => puestosDe(d.id).some(x => x.rol === r)));
    if (!roles.length) return '<div class="card vacio">Sin equipo propuesto: estos tipos de día no tienen historia en los últimos 3 meses.</div>';
    const cnt = cargaMes();
    const filas = [...cnt.entries()].sort((a, b) => b[1] - a[1] || nombreDe(a[0]).localeCompare(nombreDe(b[0])));
    return `<div class="tabla-wrap"><table class="plan prop-tabla">
      <thead><tr><th></th>${dias.map(d => `<th>${esc(tipoDe(d).emoji)}<b>${esc(diaCortoProp(d.fecha))}</b></th>`).join('')}</tr></thead>
      <tbody>${roles.map(r => `<tr><th>${ICON_INSTR[r] || '🎵'} ${esc(ROLES[r] || r)}</th>${dias.map(d => {
        const ps = puestosDe(d.id).map((x, i) => [x, i]).filter(([x]) => x.rol === r);
        return `<td>${ps.map(([x, i]) => celda(d, x, i)).join('') || '<span class="vacio-c">—</span>'}</td>`;
      }).join('')}</tr>`).join('')}</tbody></table></div>
      <p class="ayuda prop-ley">👑 dirige · <span class="prop-nuevo">nombre</span> nuevo en ese día · <span class="prop-falta">Falta</span>: nadie disponible · 🔒 ya estaba asignado. Toca un nombre para cambiarlo.</p>
      ${filas.length ? `<div class="seccion-t">Carga del mes</div>
      <div class="card prop-carga">${filas.map(([id, n]) => {
        const otros = [...new Set(dias.flatMap(d => puestosDe(d.id).filter(x => x.perfil_id === id).map(x => x.rol)))].filter(r => r !== 'voz');
        return `<span class="prop-n">${esc(nombreCorto(id))}${otros.length ? `<small>${esc(otros.map(r => (ROLES[r] || r).toLowerCase()).join(', '))}</small>` : ''}</span>
          <span class="prop-pips" aria-hidden="true">${dias.map(d => `<i${puestosDe(d.id).some(x => x.perfil_id === id) ? ' class="f"' : ''}></i>`).join('')}</span>
          <span class="prop-v">${diasTxt(n)}</span>`;
      }).join('')}</div>` : ''}`;
  };

  // ---------- Repertorio ----------
  const filaPieza = (d, x, i) => {
    const c = canPor.get(x.cancion_id);
    const aviso = !!x.cantante_id && x.sinTono;
    return `<button type="button" class="prop-can" data-pieza="${d.id}|${i}">
      <span class="prop-r">${ICON_RITMO[x.ritmo] || '·'}</span>
      <span class="prop-t"><b>${esc(c?.titulo || 'Canción')}</b><small${aviso ? ' class="prop-w"' : ''}>${esc(aviso ? `${nombreCorto(x.cantante_id)} no tiene tono guardado` : txtUltima(histPor.get(x.cancion_id)?.ultima_vez))}</small></span>
      <span class="prop-who"><span class="avatar sm" title="${esc(x.cantante_id ? nombreDe(x.cantante_id) : 'Sin cantante')}">${x.cantante_id ? esc(iniciales(nombreDe(x.cantante_id))) : '—'}</span><span class="prop-key${aviso ? ' sin' : ''}">${esc(tonoTxt(x.tono))}</span></span>
    </button>`;
  };
  const htmlRepertorio = () => {
    if (!dias.length) return '<div class="card vacio">No hay días en esta propuesta.</div>';
    return dias.map(d => {
      if (d.guardadas) return `<div class="prop-dh"><b>${esc(tipoDe(d).emoji)} ${esc(diaTituloProp(d.fecha))}</b><small>Ya guardado</small></div>
        <div class="prop-lst"><p class="prop-nota">Este día ya tiene canciones guardadas; se editan <a href="#/dia/${d.id}">desde el día</a>.</p></div>`;
      const lista = p.repertorio[d.id];
      const ps = (lista || []).map((x, i) => [x, i]);
      const prin = ps.filter(([x]) => !x.backup), back = ps.filter(([x]) => x.backup);
      const resumen = !ps.length ? 'Sin canciones' : back.length ? `${prin.length} + ${back.length} backup`
        : `${prin.length} canci${prin.length === 1 ? 'ón' : 'ones'}`;
      return `<div class="prop-dh"><b>${esc(tipoDe(d).emoji)} ${esc(diaTituloProp(d.fecha))}</b><small>${esc(resumen)} · ${esc(nombresVoces(vocesDe(d.id)))}</small></div>
        <div class="prop-lst">
          ${lista ? '' : '<p class="prop-nota">Sin canciones propuestas para este día.</p>'}
          ${prin.map(([x, i]) => filaPieza(d, x, i)).join('')}
          ${back.length ? `<div class="prop-bk">🔁 Backup</div>${back.map(([x, i]) => filaPieza(d, x, i)).join('')}` : ''}
          <button type="button" class="prop-mas" data-agregar="${d.id}">＋ Agregar canción</button>
        </div>`;
    }).join('');
  };

  // ---------- Barra de abajo ----------
  const htmlBarra = () => {
    const n = new Set(dias.flatMap(d => puestosDe(d.id).filter(x => x.perfil_id && !x.fijo).map(x => x.perfil_id))).size;
    const txt = n ? `Confirmar y avisar a ${n} persona${n === 1 ? '' : 's'}` : 'Confirmar propuesta';
    return `<div class="prop-bar">
      ${st.faltaV24
        ? `<p class="prop-aviso">Para confirmar, ejecuta supabase/024_propuesta_mes.sql y vuelve a publicar avisos-disc</p>
           <button type="button" class="btn prim blk" disabled>${esc(txt)}</button>`
        : `<p class="prop-aviso">🔔 Cada persona recibirá un solo aviso con todos sus días</p>
           <button type="button" class="btn prim blk" data-acc="confirmar">${esc(txt)}</button>`}
      <button type="button" class="prop-desc" data-acc="descartar">Descartar propuesta</button>
    </div>`;
  };

  const pintar = () => {
    const sl = $('.tabla-wrap', cuerpo)?.scrollLeft || 0;
    const y = window.scrollY;
    const nEq = dias.reduce((n, d) => n + puestosDe(d.id).filter(x => !x.perfil_id || x.nuevo).length, 0);
    const nRep = dias.reduce((n, d) => n + (d.guardadas ? [] : p.repertorio[d.id] || []).filter(x => x.sinTono && x.cantante_id).length, 0);
    const pest = (k, et, n) => `<button type="button" role="tab" aria-selected="${tab === k}" data-tab="${k}">${et}${n ? ` <i class="prop-cnt" title="Por revisar">${n}</i>` : ''}</button>`;
    cuerpo.innerHTML = `
      <div class="prop-seg" role="tablist">${pest('equipo', '👥 Equipo', nEq)}${pest('repertorio', '🎵 Repertorio', nRep)}</div>
      ${tab === 'equipo' ? htmlEquipo() : htmlRepertorio()}
      ${htmlBarra()}`;
    const w = $('.tabla-wrap', cuerpo);
    if (w) w.scrollLeft = sl;
    window.scrollTo(0, y);
  };

  // ---------- Hoja: cambiar a alguien ----------
  const cambiarPersona = (dId, i, nuevoId) => {
    const ps = puestosDe(dId), x = ps[i], d = diaPor.get(dId);
    const viejo = x.perfil_id;
    x.perfil_id = nuevoId;
    x.nuevo = !!nuevoId && !sirvio.has(`${d.tipo_evento_id}|${x.rol}|${nuevoId}`);
    if (x.rol !== 'voz') return;
    if (!nuevoId && x.dirige) { // quien dirigía sale: dirige otra voz propuesta
      x.dirige = false;
      const otra = ps.find(y => y.rol === 'voz' && y.perfil_id && !y.fijo);
      if (otra) otra.dirige = true;
    }
    if (nuevoId && !ps.some(y => y.dirige)) x.dirige = true;
    if (p.repertorio[dId]) {
      const a = nuevoId || ps.find(y => y.rol === 'voz' && y.dirige && y.perfil_id)?.perfil_id || vocesDe(dId)[0] || null;
      p.repertorio[dId] = PROP.reasignarCanciones(p.repertorio[dId], viejo, a, base.tonos, base.canciones);
    }
  };
  const hojaPuesto = (dId, i) => {
    const d = diaPor.get(dId), x = puestosDe(dId)[i];
    if (!d || !x || x.fijo) return;
    const tipoTxt = (tipoDe(d).nombre || 'este tipo de día').toLowerCase();
    const rolTxt = (ROLES[x.rol] || x.rol).toLowerCase();
    const cnt = cargaMes();
    const enDia = new Set(puestosDe(dId).filter(y => y.perfil_id).map(y => y.perfil_id));
    const ha = id => sirvio.has(`${d.tipo_evento_id}|${x.rol}|${id}`);
    const cands = aprobados().filter(q => !enDia.has(q.id)).sort((a, b) =>
      !!noDispEn(a.id, d) - !!noDispEn(b.id, d) || ha(b.id) - ha(a.id)
      || (cnt.get(a.id) || 0) - (cnt.get(b.id) || 0) || a.nombre.localeCompare(b.nombre));
    const afin = q => ha(q.id) || tocaRol(q, x.rol);
    const propios = cands.filter(afin), otros = cands.filter(q => !afin(q));
    const fila = (q, prim) => {
      const nd = noDispEn(q.id, d), n = cnt.get(q.id) || 0;
      return `<div class="prop-cand${nd ? ' bloq' : ''}"><span class="avatar sm">${esc(iniciales(q.nombre))}</span>
        <div class="prop-ci"><b>${esc(q.nombre)}</b><small>${nd ? `🚫 ${esc(nd.motivo || 'No disponible')}`
          : `${ha(q.id) ? 'Ya sirvió en ' : 'Nuevo en '}${esc(tipoTxt)} · ${diasTxt(n)} este mes`}</small></div>
        ${nd ? '' : `<button type="button" class="btn sm${prim ? ' prim' : ''}" data-poner="${q.id}">Poner</button>`}</div>`;
    };
    const actual = x.perfil_id
      ? `<div class="prop-cand"><span class="avatar sm">${esc(iniciales(nombreDe(x.perfil_id)))}</span>
          <div class="prop-ci"><b>${esc(nombreDe(x.perfil_id))}</b><small>Propuesto${x.nuevo ? ` · nuevo en ${esc(tipoTxt)}` : ''} · ${diasTxt(cnt.get(x.perfil_id) || 0)} este mes</small></div>
          <span class="prop-chip">Actual</span></div>`
      : `<div class="prop-cand"><span class="avatar sm">?</span><div class="prop-ci"><b class="prop-falta">Falta</b><small>No se encontró a nadie disponible</small></div></div>`;
    const voces = puestosDe(dId).map((y, k) => [y, k]).filter(([y]) => y.rol === 'voz' && y.perfil_id);
    const dirFijo = voces.find(([y]) => y.fijo && y.dirige);
    const dirige = x.rol === 'voz' && voces.length ? `<div class="seccion-t">👑 Quién dirige</div>
      ${dirFijo ? `<p class="ayuda">Dirige ${esc(nombreDe(dirFijo[0].perfil_id))} (ya estaba asignado).</p>`
        : `<div class="prop-cands">${voces.map(([y, k]) => `<div class="prop-cand"><span class="avatar sm">${esc(iniciales(nombreDe(y.perfil_id)))}</span>
          <div class="prop-ci"><b>${esc(nombreDe(y.perfil_id))}</b></div>
          ${y.dirige ? '<span class="prop-chip">👑 Dirige</span>' : y.fijo ? '' : `<button type="button" class="btn sm" data-dirige="${k}">👑 Que dirija</button>`}</div>`).join('')}</div>`}` : '';
    const primero = propios.find(q => !noDispEn(q.id, d));
    const body = abrirModal(`${ICON_INSTR[x.rol] || '🎵'} ${ROLES[x.rol] || x.rol} · ${diaLargoProp(d.fecha)}`, `<div id="propHoja">
      <p class="ayuda" style="margin-top:0">Primero quienes han servido de ${esc(rolTxt)} en ${esc(tipoTxt)} y menos días tienen este mes.</p>
      <div class="prop-cands">${actual}${propios.map(q => fila(q, q === primero)).join('')}</div>
      ${propios.length ? '' : `<p class="ayuda">Nadie más tiene ${esc(rolTxt)} en su perfil.</p>`}
      ${otros.length ? `<details class="prop-otros"><summary>Otros integrantes (${otros.length})</summary><div class="prop-cands">${otros.map(q => fila(q, false)).join('')}</div></details>` : ''}
      ${x.perfil_id ? '<button type="button" class="btn blk" data-vaciar>Dejar el puesto vacío</button>' : ''}
      ${dirige}</div>`);
    $('#propHoja', body).onclick = e => {
      const b = e.target.closest('[data-poner],[data-vaciar],[data-dirige]');
      if (!b) return;
      if (b.dataset.dirige != null) {
        puestosDe(dId).forEach(y => { if (y.rol === 'voz' && !y.fijo) y.dirige = false; });
        puestosDe(dId)[Number(b.dataset.dirige)].dirige = true;
      } else cambiarPersona(dId, i, b.dataset.poner || null);
      cerrarModal(); guardar();
    };
  };

  // ---------- Hojas: canción del día ----------
  const diaNum = iso => { const [a, m, dd] = PROP.diaLocal(iso).split('-').map(Number); return Date.UTC(a, m - 1, dd) / 864e5; };
  /** Canciones que se pueden poner ese día (mismas reglas y prioridad que la propuesta). `idx`: la pieza que se cambia. */
  const elegibles = (dId, idx) => {
    const d = diaPor.get(dId);
    const usadas = new Set(base.usadasMes || []); // borradores viejos no lo traen
    Object.entries(p.repertorio).forEach(([id, l]) => (l || []).forEach((y, k) => { if (!(id === dId && k === idx)) usadas.add(y.cancion_id); }));
    const otraNueva = (p.repertorio[dId] || []).some((y, k) => k !== idx && y.nueva);
    const hoy = diaNum(d.fecha), punt = new Map();
    return (base.canciones || []).filter(c => {
      if (usadas.has(c.id)) return false;
      const h = histRegla.get(c.id);
      if (!h?.ultima_vez) { punt.set(c.id, 10000 - 10 * (h?.veces_90d || 0)); return !otraNueva; } // máximo 1 nunca cantada por día
      const desde = hoy - diaNum(h.ultima_vez);
      punt.set(c.id, desde - 10 * (h.veces_90d || 0));
      return desde >= 28;
    }).sort((a, b) => punt.get(b.id) - punt.get(a.id) || (a.titulo || '').localeCompare(b.titulo || '', 'es'));
  };
  const nuevaPieza = (cid, cantante, backup) => ({
    cancion_id: cid, cantante_id: cantante, ...tonoPropuesto(cid, cantante, base.tonos, base.canciones),
    backup, ritmo: canPor.get(cid)?.ritmo || null, nueva: !histRegla.get(cid)?.ultima_vez,
  });
  /** Buscador + lista de elegibles dentro de una hoja; `alElegir(cancion_id)`. */
  const buscadorHTML = '<input type="search" id="propBusca" placeholder="Buscar canción…" autocomplete="off"><div class="prop-busca-lista" id="propLista"></div>';
  const conBuscador = (body, dId, idx, excluir, alElegir) => {
    const todas = elegibles(dId, idx).filter(c => c.id !== excluir);
    const lista = $('#propLista', body), busca = $('#propBusca', body);
    const pintarLista = () => {
      const q = normalizar(busca.value).trim();
      const ok = q ? todas.filter(c => normalizar(c.titulo).includes(q)) : todas;
      lista.innerHTML = ok.slice(0, 40).map(c => `<button type="button" class="prop-can" data-cancion="${c.id}">
          <span class="prop-r">${ICON_RITMO[c.ritmo] || '·'}</span>
          <span class="prop-t"><b>${esc(c.titulo)}</b><small>${esc(txtUltima(histPor.get(c.id)?.ultima_vez))}</small></span></button>`).join('')
        + (ok.length > 40 ? `<p class="prop-nota">${ok.length - 40} más. Usa el buscador.</p>` : '')
        + (ok.length ? '' : `<p class="prop-nota">No hay canciones elegibles para este día${q ? ' con ese nombre' : ''}.</p>`);
    };
    busca.oninput = pintarLista;
    lista.onclick = e => { const b = e.target.closest('[data-cancion]'); if (b) alElegir(b.dataset.cancion); };
    pintarLista();
  };
  const hojaAgregar = dId => {
    const d = diaPor.get(dId);
    if (!d || d.guardadas) return;
    const body = abrirModal(`＋ Agregar canción · ${diaLargoProp(d.fecha)}`, `
      <p class="ayuda" style="margin-top:0">Primero las que hace más tiempo no se cantan. No aparecen las cantadas en las últimas 4 semanas ni las que ya están en el mes.</p>
      ${buscadorHTML}`);
    conBuscador(body, dId, -1, null, cid => {
      const l = p.repertorio[dId] || [];
      const voces = vocesDe(dId);
      const dir = puestosDe(dId).find(y => y.rol === 'voz' && y.dirige && y.perfil_id)?.perfil_id;
      const cuenta = v => l.filter(y => y.cantante_id === v).length;
      const quien = voces.length ? voces.reduce((a, b) => (cuenta(b) < cuenta(a) || (cuenta(b) === cuenta(a) && b === dir) ? b : a)) : null;
      p.repertorio[dId] = [...l, nuevaPieza(cid, quien, false)];
      ordenarPiezas(dId);
      cerrarModal(); guardar();
    });
  };
  const hojaPieza = (dId, i) => {
    const d = diaPor.get(dId), x = (p.repertorio[dId] || [])[i];
    if (!d || !x || d.guardadas) return;
    const c = canPor.get(x.cancion_id);
    const voces = vocesDe(dId);
    if (x.cantante_id && !voces.includes(x.cantante_id)) voces.push(x.cantante_id);
    const listaTonos = t => (t && !TODOS_LOS_TONOS.includes(t) ? [t, ...TODOS_LOS_TONOS] : TODOS_LOS_TONOS);
    const avisoTxt = (v, sin) => (v && sin ? `${nombreCorto(v)} no tiene tono guardado: se usa el original.` : '');
    const body = abrirModal(c?.titulo || 'Canción', `
      <p class="ayuda" style="margin-top:0">${esc(tipoDe(d).emoji)} ${esc(diaLargoProp(d.fecha))} · ${esc(txtUltima(histPor.get(x.cancion_id)?.ultima_vez))}</p>
      <form id="fPropPieza">
        <div class="fila">
          <div><label>Canta</label><select name="cantante"><option value="">Sin cantante</option>${voces.map(v => `<option value="${v}" ${v === x.cantante_id ? 'selected' : ''}>${esc(nombreDe(v))}</option>`).join('')}</select></div>
          <div><label>Tono</label><select name="tono">${opcionesTono(x.tono || '', listaTonos(x.tono), 'Sin definir')}</select></div>
        </div>
        <p class="ayuda prop-w" id="propAvisoTono">${esc(avisoTxt(x.cantante_id, x.sinTono))}</p>
        <label class="check"><input type="checkbox" name="backup" ${x.backup ? 'checked' : ''}> 🔁 Backup</label>
        <div class="fila" style="margin-top:16px">
          <button type="button" class="btn peligro" data-quitar>Quitar</button>
          <button type="submit" class="btn prim">Guardar</button>
        </div>
      </form>
      <div class="seccion-t">Cambiar canción</div>
      ${buscadorHTML}`);
    const form = $('#fPropPieza', body);
    const selTono = form.elements.tono, aviso = $('#propAvisoTono', body);
    let sug = { tono: x.tono, sinTono: x.sinTono }; // tono sugerido para la voz elegida
    form.elements.cantante.onchange = () => {
      const v = form.elements.cantante.value || null;
      sug = tonoPropuesto(x.cancion_id, v, base.tonos, base.canciones);
      if (sug.tono && ![...selTono.options].some(o => o.value === sug.tono)) selTono.add(new Option(tonoTxt(sug.tono), sug.tono), 1);
      selTono.value = sug.tono || '';
      aviso.textContent = avisoTxt(v, sug.sinTono);
    };
    selTono.onchange = () => { aviso.textContent = selTono.value === (sug.tono || '') ? avisoTxt(form.elements.cantante.value, sug.sinTono) : ''; };
    form.onsubmit = e => {
      e.preventDefault();
      const tono = selTono.value || null;
      Object.assign(x, {
        cantante_id: form.elements.cantante.value || null, tono,
        sinTono: tono === (sug.tono || null) ? sug.sinTono : false, // si se elige otro tono a mano, ya no falta
        backup: form.elements.backup.checked,
      });
      ordenarPiezas(dId);
      cerrarModal(); guardar();
    };
    $('[data-quitar]', form).onclick = () => {
      p.repertorio[dId] = p.repertorio[dId].filter(y => y !== x);
      cerrarModal(); guardar();
    };
    conBuscador(body, dId, i, x.cancion_id, cid => {
      const l = p.repertorio[dId];
      l[l.indexOf(x)] = nuevaPieza(cid, x.cantante_id, x.backup);
      cerrarModal(); guardar();
    });
  };

  app.onclick = e => {
    const b = e.target.closest('[data-tab],[data-puesto],[data-pieza],[data-agregar],[data-acc]');
    if (!b || !cuerpo.contains(b)) return;
    if (b.dataset.tab) {
      if (b.dataset.tab === tab) return;
      tab = b.dataset.tab;
      history.replaceState(null, '', `#/propuesta?mes=${mes}${tab === 'repertorio' ? '&tab=repertorio' : ''}`);
      pintar(); window.scrollTo(0, 0);
    } else if (b.dataset.puesto) {
      const [id, i] = b.dataset.puesto.split('|'); hojaPuesto(id, Number(i));
    } else if (b.dataset.pieza) {
      const [id, i] = b.dataset.pieza.split('|'); hojaPieza(id, Number(i));
    } else if (b.dataset.agregar) hojaAgregar(b.dataset.agregar);
    else if (b.dataset.acc === 'confirmar') ocupado(b, () => confirmarPropuesta(p));
    else if (b.dataset.acc === 'descartar') {
      if (!confirm('¿Descartar la propuesta? Se pierden los cambios. Los días ya creados se quedan en la agenda.')) return;
      borrarBorrador(mes); location.hash = atras;
    }
  };
  pintar();
}

/** Guarda la propuesta del mes de una vez (RPC confirmar_propuesta) y avisa una sola vez a cada persona. */
async function confirmarPropuesta(p) {
  if (st.faltaV24) return toast('Para confirmar, ejecuta supabase/024_propuesta_mes.sql y vuelve a publicar avisos-disc', true);
  const payload = PROP.payloadPropuesta(p);
  const personas = new Set(payload.dias.flatMap(d => d.asignaciones.map(a => a.perfil_id)));
  const N = payload.dias.length, P = personas.size;
  if (!confirm('Se guardará el equipo y el repertorio de ' + N + ' días y se avisará a ' + P + ' personas. ¿Confirmar?')) return;
  const { data, error } = await sb.rpc('confirmar_propuesta', { p: payload });
  if (error) return fallo(error, 'Confirmar'); // el borrador se conserva
  const r = data || {};
  borrarBorrador(p.mes);
  const omitidos = r.omitidos || [];
  const destino = '#/agenda?mes=' + p.mes;
  if (!omitidos.length) {
    toast('Listo: ' + (r.asignadas || 0) + ' asignaciones y ' + (r.canciones || 0) + ' canciones. Se avisó a ' + (r.avisados || 0) + ' personas.');
    location.hash = destino;
    return;
  }
  const diaPorId = new Map((p.dias || []).map(d => [d.id, d]));
  const lineas = omitidos.map(o => {
    const d = diaPorId.get(o.setlist_id);
    const tipo = d && st.tipos.find(t => t.id === d.tipo_evento_id);
    const dia = d ? diaTituloProp(d.fecha) + (tipo ? ' (' + tipo.nombre + ')' : '') : 'Un día';
    const quien = o.perfil_id ? nombreDe(o.perfil_id) : 'Alguien';
    const det = o.que === 'persona' || o.que === 'puesto' ? quien + ': ' + (o.detalle || '').toLowerCase() : o.detalle;
    return '<li><b>' + esc(dia) + '</b>: ' + esc(det) + '</li>';
  }).join('');
  location.hash = destino; // primero se va a la agenda: la propuesta ya no existe
  abrirModal('Casi todo listo', `
    <p>Se guardaron ${r.asignadas || 0} asignaciones y ${r.canciones || 0} canciones. Se avisó a ${r.avisados || 0} personas.</p>
    <p class="ayuda">Esto no se guardó porque cambió desde que armaste la propuesta:</p>
    <ul>${lineas}</ul>
    <button type="button" class="btn prim blk" data-ir>Ir a la agenda</button>`);
  $('[data-ir]', dlg).onclick = () => cerrarModal();
}

// ---------- vista: planificación del mes ----------
async function vistaPlan(ctx) {
  const mes = ctx.q.get('mes') || mesActual();
  cargando('Planificación', { atras: `#/agenda?mes=${mes}` });
  if (st.faltaV2) { app.innerHTML = encabezado('Planificación', { atras: '#/agenda' }) + avisoV2(); return; }
  const [ini, fin] = rangoMes(mes);
  const { data, error } = await conCache('plan:' + mes, sb.from('setlists').select(selDia() + ', setlist_items(id)')
    .gte('fecha', isoSinMs(ini)).lt('fecha', isoSinMs(fin)).order('fecha'));
  if (!ctx.vigente()) return;
  if (error) return fallo(error, 'Planificación');
  const ind = await cargarIndisp(claveDia(ini), claveDia(new Date(fin - 864e5)));
  if (!ctx.vigente()) return;
  const ndDia = s => { const k = claveDia(new Date(s.fecha)); return ind.filter(i => i.desde <= k && i.hasta >= k); };
  const usados = new Set(data.flatMap(s => s.asignaciones.map(a => a.rol)));
  const cols = Object.keys(ROLES).filter(r => r !== 'otro' || usados.has('otro'));
  const conteo = new Map();
  data.forEach(s => new Set(s.asignaciones.filter(a => a.estado !== 'rechazado').map(a => a.perfil_id)).forEach(id => conteo.set(id, (conteo.get(id) || 0) + 1)));
  const sinAsignar = aprobados().filter(p => !conteo.has(p.id));

  app.innerHTML = encabezado('Planificación', { atras: `#/agenda?mes=${mes}`, sub: nombreMes(mes) }) + `
    <div class="cal-head" style="margin-bottom:10px">
      <a class="btn-ico" href="#/plan?mes=${moverMes(mes, -1)}" aria-label="Mes anterior">‹</a>
      <b>${esc(nombreMes(mes))}</b>
      <a class="btn-ico" href="#/plan?mes=${moverMes(mes, 1)}" aria-label="Mes siguiente">›</a>
    </div>
    ${data.length ? `<div class="fila" style="margin-bottom:10px">
      <button class="btn sm" data-acc="xls-exp">⬇️ Exportar Excel</button>
      ${esAdmin() ? '<button class="btn sm" data-acc="xls-imp">⬆️ Importar Excel</button><input type="file" id="xlsArchivo" accept=".xlsx,.xls,.csv" hidden>' : ''}
    </div>` : ''}
    ${data.length ? `<div class="tabla-wrap"><table class="plan">
      <thead><tr><th>Día</th>${cols.map(c => `<th>${esc(ROLES[c])}</th>`).join('')}<th>🎵</th></tr></thead>
      <tbody>${data.map(s => {
        const t = tipoDe(s);
        return `<tr><th style="border-left:3px solid ${esc(t.color)}"><a href="#/dia/${s.id}">${esc(t.emoji)} ${fmtCorta(s.fecha)}</a><small>${fmtHora(s.fecha)}</small>${ndDia(s).length ? `<small class="nd" title="No disponibles">🚫 ${ndDia(s).map(i => esc(nombreCorto(i.perfil_id))).join(', ')}</small>` : ''}</th>
          ${cols.map(c => {
            const as = s.asignaciones.filter(a => a.rol === c);
            return `<td class="${esAdmin() ? 'editable' : ''}" data-acc="celda" data-id="${s.id}" data-rol="${c}">${as.map(a =>
              `<span class="p ${a.estado}${ndDia(s).some(i => i.perfil_id === a.perfil_id) ? ' choque' : ''}" title="${TXT_ESTADO[a.estado] || a.estado}${a.dirige ? ' · dirige' : ''}">${a.dirige ? '👑 ' : ''}${esc(nombreCorto(a.perfil_id))}</span>`).join('') || '<span class="vacio-c">—</span>'}</td>`;
          }).join('')}
          <td>${s.setlist_items.length || '—'}</td></tr>`;
      }).join('')}</tbody></table></div>
      <p class="ayuda">👑 dirige · ✅ confirmado · ⏳ <span class="p pendiente" style="padding:0 4px">sin responder</span> · <span class="p por_confirmar" style="padding:0 4px">🤔 por confirmar</span> · <span class="p rechazado" style="padding:0 4px">no puede</span>${esAdmin() ? ' · Toca una celda para asignar.' : ''}</p>`
      : `<div class="vacio"><span class="grande">📋</span>No hay días este mes.${esAdmin() ? '<br>Usa <b>Generar mes</b> en la Agenda.' : ''}</div>`}
    ${data.length ? `<div class="seccion-t">Participación del mes</div>
      <div class="card" style="font-size:14px">${[...conteo.entries()].sort((a, b) => b[1] - a[1]).map(([id, n]) => `${esc(nombreDe(id))} <b>${n}</b>`).join(' · ') || 'Nadie asignado aún.'}
      ${sinAsignar.length ? `<p class="ayuda" style="margin-bottom:0">Sin asignar: ${sinAsignar.map(p => esc(p.nombre)).join(', ')}</p>` : ''}</div>` : ''}`;

  const archivo = $('#xlsArchivo');
  if (archivo) archivo.onchange = () => { const f = archivo.files[0]; archivo.value = ''; if (f) importarExcel(f, mes, data); };
  app.onclick = e => {
    const x = e.target.closest('[data-acc^=xls]');
    if (x) {
      if (x.dataset.acc === 'xls-exp') ocupado(x, () => exportarExcel(mes, data));
      else archivo?.click();
      return;
    }
    const el = e.target.closest('[data-acc=celda]');
    if (!el || !esAdmin() || e.target.closest('a')) return;
    const s = data.find(x => x.id === el.dataset.id);
    modalAsignar(s, el.dataset.rol);
  };
}

// ---------- Excel de asignaciones (una fila por día, una columna por rol) ----------
let _xlsx = null;
function cargarXLSX() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  return (_xlsx ??= new Promise((ok, mal) => {
    const sc = document.createElement('script');
    sc.src = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
    sc.onload = () => ok(window.XLSX);
    sc.onerror = () => { _xlsx = null; mal(new Error('No se pudo cargar el lector de Excel (¿sin internet?)')); };
    document.head.appendChild(sc);
  }));
}
const COLS_EXCEL = () => [['dirige', 'Dirige'], ...Object.entries(ROLES)];
const dosDig = n => String(n).padStart(2, '0');
const fechaExcel = iso => { const d = new Date(iso); return `${dosDig(d.getDate())}/${dosDig(d.getMonth() + 1)}/${d.getFullYear()}`; };
const horaExcel = iso => { const d = new Date(iso); return `${dosDig(d.getHours())}:${dosDig(d.getMinutes())}`; };

async function exportarExcel(mes, data) {
  let X;
  try { X = await cargarXLSX(); } catch (e) { return toast(e.message, true); }
  const cols = COLS_EXCEL();
  const filas = data.map(s => {
    const asig = (s.asignaciones || []).filter(a => a.estado !== 'rechazado');
    const fila = { Fecha: fechaExcel(s.fecha), Hora: horaExcel(s.fecha), 'Día': `${tipoDe(s).nombre || ''}${s.titulo && s.titulo !== tipoDe(s).nombre ? ' · ' + s.titulo : ''}` };
    cols.forEach(([k, et]) => {
      const as = k === 'dirige' ? asig.filter(a => a.rol === 'voz' && a.dirige)
        : k === 'voz' ? asig.filter(a => a.rol === 'voz' && !a.dirige) : asig.filter(a => a.rol === k);
      fila[et] = as.map(a => nombreDe(a.perfil_id)).join(', ');
    });
    fila.ID = s.id;
    return fila;
  });
  const wb = X.utils.book_new();
  const ws = X.utils.json_to_sheet(filas, { header: ['Fecha', 'Hora', 'Día', ...cols.map(c => c[1]), 'ID'] });
  ws['!cols'] = [{ wch: 11 }, { wch: 6 }, { wch: 22 }, ...cols.map(() => ({ wch: 22 })), { wch: 10, hidden: true }];
  X.utils.book_append_sheet(wb, ws, 'Asignaciones');
  const gente = aprobados().sort((a, b) => a.nombre.localeCompare(b.nombre))
    .map(p => ({ Nombre: p.nombre, Instrumento: INSTRUMENTOS[p.instrumento] || '' }));
  const ws2 = X.utils.json_to_sheet(gente);
  ws2['!cols'] = [{ wch: 28 }, { wch: 20 }];
  X.utils.book_append_sheet(wb, ws2, 'Integrantes');
  X.writeFile(wb, `asignaciones_${mes}.xlsx`);
  toast('Excel descargado');
}

// Convierte la celda "Fecha" (texto dd/mm/aaaa, fecha de Excel o número) a aaaa-mm-dd
function leerFechaExcel(v, X) {
  if (v instanceof Date) return claveDia(v);
  if (typeof v === 'number') { const d = X.SSF.parse_date_code(v); return d ? `${d.y}-${dosDig(d.m)}-${dosDig(d.d)}` : null; }
  const t = String(v || '').trim();
  let m = /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/.exec(t);
  if (m) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${dosDig(m[2])}-${dosDig(m[1])}`;
  m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t);
  return m ? `${m[1]}-${dosDig(m[2])}-${dosDig(m[3])}` : null;
}

async function importarExcel(file, mes, data) {
  let X;
  try { X = await cargarXLSX(); } catch (e) { return toast(e.message, true); }
  let filas;
  try {
    const wb = X.read(await file.arrayBuffer());   // sin cellDates: evita corrimientos por zona horaria
    filas = X.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '', raw: true });
  } catch { return toast('No pude leer el archivo. ¿Es un Excel válido?', true); }
  if (!filas.length) return toast('El archivo no tiene filas', true);

  // Columnas → roles
  const porEtiqueta = new Map(COLS_EXCEL().flatMap(([k, et]) => [[normalizar(et), k], [normalizar(k), k]]));
  porEtiqueta.set('voz principal', 'voz'); porEtiqueta.set('coros', 'voz'); porEtiqueta.set('percusion', 'percusion');
  const encabezados = Object.keys(filas[0]);
  const colRol = encabezados.map(h => [h, porEtiqueta.get(normalizar(h).trim())]).filter(([, k]) => k);
  if (!colRol.length) return toast('No encontré columnas de roles (Dirige, Voz, Piano…). Usa el Excel exportado como plantilla.', true);
  const colFecha = encabezados.find(h => normalizar(h).trim() === 'fecha');
  const colHora = encabezados.find(h => normalizar(h).trim() === 'hora');
  const colId = encabezados.find(h => normalizar(h).trim() === 'id');

  // Nombres → integrantes (nombre completo, "Nombre A.", o solo el nombre si es único)
  const idx = new Map(), primeros = new Map();
  aprobados().forEach(p => {
    idx.set(normalizar(p.nombre).trim(), p.id);
    idx.set(normalizar(nombreCorto(p.id)).trim(), p.id);
    const pri = normalizar(p.nombre).trim().split(/\s+/)[0];
    primeros.set(pri, primeros.has(pri) ? null : p.id);
  });
  const buscar = n => { const k = normalizar(n).replace(/\s+/g, ' ').trim(); return idx.get(k) || primeros.get(k) || null; };

  const plan = [], noDias = [], noNombres = new Set();
  const usados = new Set();
  filas.forEach((f, n) => {
    let s = colId && data.find(x => x.id === String(f[colId]).trim());
    if (!s && colFecha) {
      const dia = leerFechaExcel(f[colFecha], X);
      const cand = data.filter(x => claveDia(new Date(x.fecha)) === dia);
      const hv = colHora ? f[colHora] : '';
      const hora = typeof hv === 'number'   // Excel guarda la hora como fracción del día
        ? `${dosDig(Math.floor(((hv % 1) * 1440 + 0.5) / 60))}:${dosDig(Math.round((hv % 1) * 1440) % 60)}`
        : String(hv).trim().padStart(5, '0');
      s = cand.length > 1 && hora ? cand.find(x => horaExcel(x.fecha) === hora) || cand[0] : cand[0];
    }
    const vacia = colRol.every(([h]) => !String(f[h]).trim());
    if (!s) { if (!vacia || (colFecha && String(f[colFecha]).trim())) noDias.push((colFecha && (leerFechaExcel(f[colFecha], X) || String(f[colFecha]))) || `fila ${n + 2}`); return; }
    if (usados.has(s.id)) return;
    usados.add(s.id);
    const quiero = new Map();   // perfil|rol -> dirige
    colRol.forEach(([h, k]) => String(f[h]).split(/[,;\n\/]|\s+y\s+/i).map(x => x.trim()).filter(Boolean).forEach(nom => {
      const pid = buscar(nom);
      if (!pid) { noNombres.add(nom); return; }
      const rol = k === 'dirige' ? 'voz' : k;
      const clave = pid + '|' + rol;
      quiero.set(clave, (quiero.get(clave) || false) || k === 'dirige');
    }));
    plan.push({ s, quiero });
  });
  if (!plan.length) return toast('Ninguna fila coincide con los días de este mes', true);

  const total = plan.reduce((t, p) => t + p.quiero.size, 0);
  const body = abrirModal('Importar asignaciones', `
    <p style="margin-top:0">Se van a <b>reemplazar</b> las asignaciones de <b>${plan.length}</b> día(s) de ${esc(nombreMes(mes))} con <b>${total}</b> asignación(es) del archivo.</p>
    <p class="ayuda">Quien ya estaba asignado al mismo rol conserva su confirmación ✅/❌.</p>
    ${noNombres.size ? `<div class="card" style="border-color:var(--peligro);font-size:14px">⚠️ No reconozco estos nombres (se ignoran): <b>${[...noNombres].map(esc).join(', ')}</b><br><small>Escríbelos como en la hoja <i>Integrantes</i>.</small></div>` : ''}
    ${noDias.length ? `<div class="card" style="border-color:var(--peligro);font-size:14px">⚠️ Filas sin día en la agenda (se ignoran): ${noDias.map(esc).join(', ')}</div>` : ''}
    ${data.length > plan.length ? `<p class="ayuda">${data.length - plan.length} día(s) del mes no están en el archivo y quedan igual.</p>` : ''}
    <button class="btn prim blk" id="bImp">Reemplazar asignaciones</button>
    <button class="btn blk" data-cerrar>Cancelar</button>`);
  $('#bImp', body).onclick = e => ocupado(e.currentTarget, async () => {
    const borrar = [], insertar = [], cambiar = [];
    plan.forEach(({ s, quiero }) => {
      const actuales = s.asignaciones || [];
      actuales.forEach(a => {
        const clave = a.perfil_id + '|' + a.rol;
        if (!quiero.has(clave)) borrar.push(a.id);
        else if (!st.faltaV4 && !!a.dirige !== quiero.get(clave)) cambiar.push({ id: a.id, dirige: quiero.get(clave) });
      });
      quiero.forEach((dirige, clave) => {
        const [perfil_id, rol] = clave.split('|');
        if (!actuales.some(a => a.perfil_id === perfil_id && a.rol === rol))
          insertar.push({ setlist_id: s.id, perfil_id, rol, ...(st.faltaV4 ? {} : { dirige }) });
      });
    });
    for (let i = 0; i < borrar.length; i += 100) {
      const { error } = await sb.from('asignaciones').delete().in('id', borrar.slice(i, i + 100));
      if (error) return fallo(error, 'Importar');
    }
    if (insertar.length) { const { error } = await sb.from('asignaciones').insert(insertar); if (error) return fallo(error, 'Importar'); }
    for (const c of cambiar) { const { error } = await sb.from('asignaciones').update({ dirige: c.dirige }).eq('id', c.id); if (error) return fallo(error, 'Importar'); }
    cerrarModal();
    toast(`Importado: ${insertar.length} nuevas, ${borrar.length} quitadas`);
    rutear();
  });
}

// ---------- historial del repertorio de un día ----------
async function modalHistorialRep(s) {
  const body = abrirModal('🕒 Historial del repertorio', '<div class="spinner"></div>');
  const { data, error } = await sb.from('historial_repertorio').select('*').eq('setlist_id', s.id).order('created_at', { ascending: false }).limit(40);
  if (!dlg.open) return;
  if (error) {
    const falta = /historial_repertorio|does not exist|schema cache/i.test(error.message || '');
    body.innerHTML = `<div class="vacio">${falta ? (esAdmin() ? 'Para activar el historial ejecuta <b>supabase/013_historial_repertorio.sql</b> en Supabase.' : 'El historial aún no está activado.') : 'No se pudo cargar el historial.'}</div>`;
    return;
  }
  const versiones = data || [];
  if (!versiones.length) { body.innerHTML = '<div class="vacio"><span class="grande">🕒</span>Todavía no hay cambios guardados para este día.<br><small>Desde ahora, cada cambio en las canciones queda aquí.</small></div>'; return; }
  // títulos de las canciones que aparecen en las versiones
  const ids = [...new Set(versiones.flatMap(v => (v.items || []).map(x => x.cancion_id)))];
  const { data: cs } = ids.length ? await sb.from('canciones').select('id, titulo, tono_original').in('id', ids) : { data: [] };
  const can = new Map((cs || []).map(c => [c.id, c]));
  const titulo = x => can.get(x.cancion_id)?.titulo || 'Canción borrada';
  const tono = x => x.tono || can.get(x.cancion_id)?.tono_original || '';
  const cambios = (nueva, vieja) => {
    if (!vieja) return [];
    const out = [];
    const porId = arr => new Map(arr.map(x => [x.cancion_id, x]));
    const a = porId(vieja), b = porId(nueva);
    nueva.forEach(x => { if (!a.has(x.cancion_id)) out.push(`➕ ${titulo(x)}${tono(x) ? ' en ' + tonoTxt(tono(x)) : ''}`); });
    vieja.forEach(x => { if (!b.has(x.cancion_id)) out.push(`➖ ${titulo(x)}`); });
    nueva.forEach(x => {
      const o = a.get(x.cancion_id);
      if (!o) return;
      if (tono(o) !== tono(x)) out.push(`🎼 ${titulo(x)}: ${tonoTxt(tono(o)) || '—'} → ${tonoTxt(tono(x)) || '—'}`);
      if ((o.cantante_id || '') !== (x.cantante_id || '')) out.push(`🎤 ${titulo(x)}: ${o.cantante_id ? nombreCorto(o.cantante_id) : 'sin cantante'} → ${x.cantante_id ? nombreCorto(x.cantante_id) : 'sin cantante'}`);
      if ((o.notas || '') !== (x.notas || '')) out.push(`📝 Nota de ${titulo(x)}`);
    });
    const comunesA = vieja.filter(x => b.has(x.cancion_id)).map(x => x.cancion_id).join();
    const comunesB = nueva.filter(x => a.has(x.cancion_id)).map(x => x.cancion_id).join();
    if (comunesA !== comunesB) out.push('↕️ Cambió el orden');
    return out;
  };
  const cuando = iso => { const d = new Date(iso); return `${claveDia(d) === claveDia(new Date()) ? 'Hoy' : fmtCorta(d)} · ${fmtHora(d)}`; };
  body.innerHTML = `
    <p class="ayuda" style="margin-top:0">Cada cambio en las canciones de <b>${esc(s.titulo)}</b> queda guardado. ${esAdmin() ? 'Toca <b>Restaurar</b> para volver a una versión anterior (la actual también queda guardada).' : 'Un admin puede restaurar una versión anterior.'}</p>
    <div class="hist-lista">${versiones.map((v, i) => {
      const items = [...(v.items || [])].sort((x, y) => x.orden - y.orden);
      const lista = cambios(items, versiones[i + 1] ? [...(versiones[i + 1].items || [])].sort((x, y) => x.orden - y.orden) : null);
      const restaurada = v.restaurado_de && versiones.find(x => x.id === v.restaurado_de);
      return `<div class="card hist-v${i === 0 ? ' actual' : ''}">
        <div class="hist-cab">
          <b>${v.inicial ? '📌 Versión inicial' : v.restaurado_de ? `↩️ ${esc(nombreCorto(v.autor_id) || 'Alguien')} restauró${restaurada ? ' la de ' + esc(cuando(restaurada.updated_at)) : ' una versión'}` : `✏️ ${esc(v.autor_id ? nombreCorto(v.autor_id) : 'Sistema')}`}</b>
          <span>${i === 0 ? '<span class="tag ok">Actual</span> ' : ''}<small>${esc(cuando(v.updated_at))}</small></span>
        </div>
        ${lista.length ? `<ul class="hist-cambios">${lista.slice(0, 6).map(t => `<li>${esc(t)}</li>`).join('')}${lista.length > 6 ? `<li>…y ${lista.length - 6} cambio${lista.length - 6 > 1 ? 's' : ''} más</li>` : ''}</ul>` : ''}
        <details class="hist-det"><summary>${items.length} canción${items.length === 1 ? '' : 'es'}</summary>
          <ol>${items.map(x => `<li>${esc(titulo(x))} <span class="tono-pill">${esc(tonoTxt(tono(x)))}</span>${x.cantante_id ? ` <small>🎤 ${esc(nombreCorto(x.cantante_id))}</small>` : ''}</li>`).join('') || '<li><small>Sin canciones</small></li>'}</ol>
        </details>
        ${esAdmin() && i > 0 ? `<button class="btn sm" data-restaurar="${v.id}">↩️ Restaurar esta versión</button>` : ''}
      </div>`;
    }).join('')}</div>`;
  body.onclick = async e => {
    const b = e.target.closest('[data-restaurar]');
    if (!b || !confirm('¿Volver el repertorio de este día a esa versión?\nLa versión actual queda guardada en el historial por si la necesitas.')) return;
    await ocupado(b, async () => {
      const { error: e2 } = await sb.rpc('restaurar_repertorio', { p_version: b.dataset.restaurar });
      if (e2) return fallo(e2, 'Restaurar');
      cerrarModal(); toast('Repertorio restaurado ↩️'); rutear();
    });
  };
}

// ---------- vista: un día ----------
async function vistaDia(ctx) {
  cargando('Día', { atras: '#/agenda' });
  const [rs, ri, rv] = await Promise.all([
    conCache('dia:' + ctx.id, sb.from('setlists').select(st.faltaV2 ? '*' : selDia()).eq('id', ctx.id).maybeSingle()),
    conCache('items:' + ctx.id, sb.from('setlist_items').select(selItems()).eq('setlist_id', ctx.id).order('orden')),
    st.faltaV2 ? Promise.resolve({ data: null }) : sb.from('en_vivo').select('*').eq('setlist_id', ctx.id).maybeSingle(),
    cargarCambios(),
  ]);
  const [rval, rpet] = await Promise.all([
    conCache('validado:' + ctx.id, sb.from('repertorio_validado').select('perfil_id').eq('setlist_id', ctx.id)),
    conCache('peticiones:' + ctx.id, sb.from('peticiones_cancion').select('*').eq('setlist_id', ctx.id).order('created_at')),
  ]);
  if (!ctx.vigente()) return;
  if (rs.error || ri.error) return fallo(rs.error || ri.error, 'Día');
  const s = rs.data;
  if (!s) { app.innerHTML = encabezado('Día', { atras: '#/agenda' }) + '<div class="vacio">Este día ya no existe.</div>'; return; }
  s.asignaciones ??= [];
  // Los backup van al final (el índice de cada pieza sigue siendo su posición en esta lista)
  const items = ri.data.filter(i => i.cancion);
  if (!st.faltaV24) items.sort((a, b) => (!!a.backup - !!b.backup) || a.orden - b.orden);
  const iniBackup = st.faltaV24 ? -1 : items.findIndex(x => x.backup);
  const vivo = rv.data?.activo ? rv.data : null;
  const t = tipoDe(s);
  st.faltaV26 = !!rval.error && !esErrorRed(rval.error);
  const validado = new Set((rval.data || []).map(v => v.perfil_id));
  const peticiones = rpet.data || [];
  const cambioMias = !st.faltaV26 && !rval.error && puedeCambiarMias({ mios: misRoles(s), dia: claveDia(new Date(s.fecha)), hoy: claveDia(new Date()) });
  const esMia = it => cambioMias && it.cantante_id === st.uid;
  const mios = misRoles(s);
  const estadoMio = mios.every(a => a.estado === mios[0]?.estado) ? mios[0]?.estado : '';
  const personas = est => new Set(s.asignaciones.filter(a => a.estado === est).map(a => a.perfil_id)).size;
  const nSinResp = personas('pendiente'), nPorConf = personas('por_confirmar'), nNo = personas('rechazado');
  const aRecordar = new Set(s.asignaciones.filter(a => SIN_CONFIRMAR.includes(a.estado) && a.perfil_id !== st.uid).map(a => a.perfil_id)).size;
  const resumenConf = esAdmin() && s.asignaciones.length && !st.faltaV2 ? `<div class="card resumen-conf">
      <div class="info">${nSinResp || nPorConf
        ? `${nSinResp ? `⏳ <b>${nSinResp}</b> sin responder` : ''}${nSinResp && nPorConf ? ' · ' : ''}${nPorConf ? `🤔 <b>${nPorConf}</b> por confirmar` : ''}`
        : '✅ Todo el equipo respondió'}${nNo ? `<br>❌ <b>${nNo}</b> no ${nNo > 1 ? 'pueden' : 'puede'} · toca 🔄 para buscar reemplazo` : ''}</div>
      ${aRecordar && !st.faltaV7 ? `<button class="btn sm" data-acc="recordar">🔔 Recordar (${aRecordar})</button>` : ''}
    </div>` : '';

  const grupo = (titulo, roles) => {
    const as = s.asignaciones.filter(a => roles.includes(a.rol)).sort(ordenAsig);
    return `<div class="seccion-t">${titulo}</div>` + (as.length
      ? `<div class="card equipo-dia">${as.map(a => `<div class="eq-fila ${a.estado}">
          <span class="eq-rol">${esc(etiquetaRol(a))}</span><b>${esc(nombreDe(a.perfil_id))}</b>${st.ofertas.some(o => o.estado === 'aceptada' && o.setlist.id === s.id && o.perfil_id === a.perfil_id && o.rol === a.rol) ? '<span title="Se ofreció a servir">🙋</span>' : ''}${esAdmin() && st.cambios.some(c => c.asignacion_id === a.id && ['suplente', 'admin'].includes(c.estado)) ? '<span title="Pidió reasignar">🔄</span>' : ''}<span title="${TXT_ESTADO[a.estado] || a.estado}">${ICON_ESTADO[a.estado] || ''}</span>${esAdmin() && SIN_CONFIRMAR.includes(a.estado) && a.perfil_id !== st.uid && !st.faltaV7 ? `<button class="eq-rec" data-acc="recordar-uno" data-perfil="${a.perfil_id}" title="Enviar recordatorio" aria-label="Enviar recordatorio">🔔</button>` : ''}${esAdmin() && a.estado === 'rechazado' ? `<button class="eq-rec" data-acc="reemplazar" data-asig="${a.id}" title="Buscar reemplazo" aria-label="Buscar reemplazo">🔄</button>` : ''}</div>`).join('')}</div>`
      : '<p class="ayuda">Sin asignar.</p>');
  };

  const derecha = esAdmin() ? `<button class="btn-ico" data-acc="editar" aria-label="Editar">✏️</button>` : '';
  app.innerHTML = encabezado(s.titulo, { atras: '#/agenda', sub: `${t.emoji} ${t.nombre}`, derecha }) + `
    ${st.faltaV2 ? avisoV2() : ''}
    <div class="card" style="border-left:3px solid ${esc(t.color)}">
      <div style="font-weight:700;text-transform:capitalize">📅 ${esc(fmtFechaLarga(s.fecha))} · ${esc(fmtHora(s.fecha))}</div>
      ${s.ensayo_fecha ? `<div style="margin-top:4px">🎹 Ensayo: <span style="text-transform:capitalize">${esc(fmtFechaLarga(s.ensayo_fecha))}</span> · ${esc(fmtHora(s.ensayo_fecha))}</div>` : ''}
      ${s.lugar ? `<div style="margin-top:4px;color:var(--texto-2)">📍 ${esc(s.lugar)}</div>` : ''}
      ${s.notas ? `<p class="post-texto" style="margin-top:10px">${esc(s.notas)}</p>` : ''}
    </div>
    ${mios.length ? `<div class="card confirmar">
      <div><b>🙋 Te toca:</b> ${mios.map(a => esc(etiquetaRol(a))).join(', ')}</div>
      ${notaCambio(mios)}<div class="fila mis-conf" style="margin:10px 0 0">${botonesEstado('conf-mio', mios.map(a => a.id), estadoMio)}</div></div>` : ''}
    ${tarjetaCambios(s.id)}
    ${tarjetaOfrecerse(s)}
    ${vivo ? `<div class="card vivo-banner"><span class="punto-vivo"></span><div class="info"><b>En vivo ahora</b><small>Canción ${vivo.indice + 1} de ${items.length}</small></div>
        <button class="btn prim sm" data-acc="vivo-unirse">Unirme</button>
        ${esAdmin() ? '<button class="btn sm" data-acc="vivo-fin">Terminar</button>' : ''}</div>`
      : esAdmin() && items.length && !st.faltaV2 ? `<button class="btn blk" data-acc="vivo-iniciar" style="margin:0 0 12px">🔴 Iniciar en vivo</button>` : ''}
    ${resumenConf}
    ${st.faltaV2 ? '' : `${grupo('🎤 Cantores', ROLES_CANTO)}
      ${grupo('🎸 Instrumentistas', Object.keys(ROLES).filter(r => !ROLES_CANTO.includes(r)))}
      ${esAdmin() ? '<button class="btn sm" data-acc="asignar">👥 Asignar equipo</button>' : ''}`}
    <div class="seccion-t" style="display:flex;justify-content:space-between;align-items:center">
      <span>🎵 Repertorio (${items.length})</span>
      <span class="fila" style="gap:6px;margin:0">
        ${esAdmin() && items.length > 1 && hayRitmo(items) ? '<button class="btn sm" data-acc="ord-ritmo" style="margin:0">⚡→🕊️ Ordenar por ritmo</button>' : ''}
        <button class="btn sm" data-acc="historial-rep" style="margin:0" title="Ver cambios y restaurar">🕒 Historial</button>
      </span>
    </div>
    ${esAdmin() && items.length > 1 ? '<p class="ayuda" style="margin:-4px 0 8px">Arrastra ⠿ para cambiar el orden.</p>' : ''}
    ${st.faltaV26 ? '' : tarjetaValidar(s, items, validado, cambioMias) + tarjetaPeticiones(peticiones)}
    <div class="lista" id="listaRep">
      ${items.map((it, i) => `${i === iniBackup ? '<div class="seccion-t">🔁 Backup</div>' : ''}
      <div class="item set-item ${vivo && vivo.indice === i ? 'en-vivo' : ''}" data-acc="abrir" data-i="${i}" data-id="${it.id}">
        ${esAdmin() && items.length > 1 ? '<span class="arrastre" data-acc="drag" aria-label="Arrastrar para ordenar">⠿</span>' : ''}
        <span class="num">${i + 1}</span>
        <div class="info"><b>${ICON_RITMO[ritmoDe(it)] ? ICON_RITMO[ritmoDe(it)] + ' ' : ''}${esc(it.cancion.titulo)}</b><small>${it.cantante_id ? '🎤 ' + esc(nombreDe(it.cantante_id)) : 'Sin cantante asignado'}${it.notas ? ' · ' + esc(it.notas) : ''}</small></div>
        <span class="tono-pill">${esc(tonoTxt(it.tono || it.cancion.tono_original))}</span>
        ${esAdmin() ? `<div class="acc-item">
          <button data-acc="item" data-i="${i}" aria-label="Editar">✏️</button>
          <button data-acc="quitar" data-i="${i}" aria-label="Quitar del día">🗑️</button>
        </div>` : esMia(it) ? `<button class="btn sm" data-acc="cambiar-mia" data-i="${i}">Cambiar</button>` : ''}
      </div>`).join('') || `<div class="vacio"><span class="grande">🎶</span>Todavía no hay canciones asignadas.</div>`}
    </div>
    ${esAdmin() ? `<button class="btn prim blk" data-acc="agregar">+ Agregar canción</button>` : ''}
    <div class="fila" style="margin-top:12px">
      ${esAdmin() && !st.faltaV2 ? '<button class="btn" data-acc="publicar">📣 Publicar en el muro</button>' : ''}
      <button class="btn" data-acc="compartir">📤 WhatsApp</button>
    </div>
    ${htmlChat()}
    ${esAdmin() ? `<button class="btn peligro blk" data-acc="borrar" style="margin-top:28px">Eliminar día</button>` : ''}`;
  // Actividades ligadas a este día (bloques del programa)
  sb.from('actividades').select('id, titulo, bloques:actividad_bloques(id, titulo)').eq('setlist_id', s.id).then(({ data }) => {
    if (!ctx.vigente() || !data?.length) return;
    app.querySelector('header.top')?.insertAdjacentHTML('afterend', data.map(a =>
      `<a class="card item act-link" href="#/actividad/${a.id}"><div class="info"><b>📋 ${esc(a.titulo)}</b><small>${a.bloques.length} ${a.bloques.length === 1 ? 'bloque' : 'bloques'} · toca para ver y comentar</small></div><span aria-hidden="true">›</span></a>`).join(''));
    // En qué bloque va cada canción
    const nombreBloque = new Map(data.flatMap(a => a.bloques.map(b => [b.id, b.titulo])));
    items.forEach(it => {
      if (!it.bloque_id || !nombreBloque.has(it.bloque_id)) return;
      app.querySelector(`.set-item[data-id="${it.id}"] .info small`)?.insertAdjacentHTML('beforeend', ` · <span class="tag-bloque">📋 ${esc(nombreBloque.get(it.bloque_id))}</span>`);
    });
  });

  // Si alguien inicia/termina el en vivo, refrescar
  if (!st.faltaV2) {
    const canal = sb.channel('dia-' + s.id)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'en_vivo', filter: `setlist_id=eq.${s.id}` }, p => {
        // Si es el mismo estado que ya se ve (por ejemplo, tras ordenar), no hace falta recargar
        if (ctx.vigente() && !(vivo && p.new?.activo && p.new.indice === vivo.indice)) rutear();
      })
      .subscribe();
    st.limpiar.push(() => sb.removeChannel(canal));
  }

  if (!st.faltaV2 && !st.faltaV4) iniciarChat(s, ctx);

  // Cambia el orden en pantalla al momento y lo guarda por detrás, sin volver a cargar el día
  const listaRep = $('#listaRep');
  const aplicarOrden = ids => {
    const cantando = vivo && items[vivo.indice]?.id;
    items.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
    const filas = new Map([...listaRep.querySelectorAll('.set-item')].map(f => [f.dataset.id, f]));
    const tituloBackup = listaRep.querySelector('.seccion-t');
    items.forEach((it, k) => {
      it.orden = k;
      const f = filas.get(it.id);
      if (k === iniBackup) listaRep.append(tituloBackup);
      listaRep.append(f);
      f.querySelector('.num').textContent = k + 1;
      [f, ...f.querySelectorAll('[data-i]')].forEach(x => (x.dataset.i = k));
    });
    if (vivo) vivo.indice = Math.max(0, items.findIndex(x => x.id === cantando));
  };
  let guardandoOrden = false, ordenPendiente = null;
  const cambiarOrden = async ids => {
    const indiceAntes = vivo?.indice;
    aplicarOrden(ids);
    ordenPendiente = ids;
    if (guardandoOrden) return;            // el que está guardando toma también este último orden
    guardandoOrden = true;
    let error = null;
    while (ordenPendiente && !error) { const x = ordenPendiente; ordenPendiente = null; error = await guardarOrdenDia(s.id, x); }
    guardandoOrden = false;
    if (error) {
      ordenPendiente = null;
      fallo(error, 'Orden');
      if (ctx.vigente()) rutear();         // vuelve a lo que está guardado
      return;
    }
    // Si hay un en vivo activo, que siga en la misma canción aunque cambie su posición
    if (vivo && vivo.indice !== indiceAntes) await sb.from('en_vivo').update({ indice: vivo.indice }).eq('setlist_id', s.id);
    toast('Orden guardado');
  };
  if (esAdmin() && items.length > 1) activarArrastre(listaRep, cambiarOrden);

  const irCancion = (i, vivoParam = false) => {
    const it = items[i];
    location.hash = `#/cancion/${it.cancion_id}?set=${s.id}&i=${i}${it.tono ? '&tono=' + encodeURIComponent(it.tono) : ''}${vivoParam ? '&vivo=1' : ''}`;
  };

  app.onclick = async e => {
    const el = e.target.closest('[data-acc]');
    if (!el) return;
    const acc = el.dataset.acc, i = +el.dataset.i, it = items[i];
    try {
      if (acc === 'drag') return;
      if (await accCambio(el)) return;
      if (acc === 'historial-rep') return modalHistorialRep(s);
      if (acc === 'cambiar-mia') return modalCambiarMia(s, items, it);
      if (acc === 'pet-nueva') return modalPedirCancion(s, items.filter(esMia));
      if (acc === 'pet-revisar') return modalResolverPeticion(peticiones.find(p => p.id === el.dataset.id));
      if (acc === 'pet-cancelar') {
        if (!confirm('¿Retirar la petición?')) return;
        const { error } = await sb.rpc('cancelar_peticion', { p_id: el.dataset.id });
        if (error) throw error;
        toast('Petición retirada'); return rutear();
      }
      if (acc === 'validar-rep') {
        return await ocupado(el, async () => {
          const { error } = await sb.rpc('validar_repertorio', { p_setlist: s.id });
          if (error) throw error;
          toast('Repertorio validado ✅'); rutear();
        });
      }
      if (acc === 'abrir') irCancion(i, !!vivo);
      else if (acc === 'quitar') {
        if (!confirm(`¿Quitar "${it.cancion.titulo}" del repertorio de este día?\n(La canción sigue en el módulo Canciones.)`)) return;
        const { error } = await sb.from('setlist_items').delete().eq('id', it.id);
        if (error) throw error;
        toast('Quitada del repertorio'); rutear();
      }
      else if (acc === 'ord-ritmo') {
        const ids = idsPorRitmo(items, x => ORDEN_RITMO[ritmoDe(x)]);
        if (ids.join() === items.map(x => x.id).join()) toast('Ya estaba ordenado');
        else await cambiarOrden(ids);
      }
      else if (acc === 'item') modalItem(s, items, it);
      else if (acc === 'agregar') modalItem(s, items, null);
      else if (acc === 'editar') modalDia(s);
      else if (acc === 'asignar') modalAsignar(s);
      else if (acc === 'compartir') compartirDia(s, items);
      else if (acc === 'publicar') modalPublicarDia(s);
      else if (acc === 'conf-mio') {
        const { error } = await sb.from('asignaciones').update({ estado: el.dataset.estado }).in('id', el.dataset.ids.split(','));
        if (error) { if (avisoV9(error)) return; throw error; }
        toast(TOAST_ESTADO[el.dataset.estado]); actualizarBadgeMis(); rutear();
      }
      else if (acc === 'reemplazar') modalReemplazo(s, s.asignaciones.find(a => a.id === el.dataset.asig));
      else if (acc === 'recordar' || acc === 'recordar-uno') {
        const uno = acc === 'recordar-uno' ? el.dataset.perfil : null;
        const quien = uno ? nombreDe(uno) : `${aRecordar} persona${aRecordar === 1 ? '' : 's'} sin confirmar`;
        if (!confirm(`¿Enviar recordatorio a ${quien}?\nLes llega una notificación y queda escrito en el chat del día.`)) return;
        el.disabled = true;
        const { data, error } = await sb.rpc('recordar_pendientes', { p_setlist: s.id, p_perfil: uno });
        el.disabled = false;
        if (error) { if (avisoV9(error)) return; throw error; }
        toast(data ? `Recordatorio enviado 🔔 (${data})` : 'No hay nadie pendiente');
        rutear();
      }
      else if (acc === 'vivo-iniciar') {
        const { error } = await sb.from('en_vivo').upsert({
          setlist_id: s.id, indice: 0, cancion_id: items[0].cancion_id, tono: items[0].tono, activo: true, actualizado_por: st.uid,
        }, { onConflict: 'setlist_id' });
        if (error) throw error;
        st.seguirVivo = true; irCancion(0, true);
      }
      else if (acc === 'vivo-unirse') { st.seguirVivo = true; irCancion(Math.min(vivo.indice, items.length - 1), true); }
      else if (acc === 'vivo-fin') {
        const { error } = await sb.from('en_vivo').update({ activo: false }).eq('setlist_id', s.id);
        if (error) throw error;
        toast('En vivo terminado'); rutear();
      }
      else if (acc === 'borrar') {
        if (!confirm(`¿Eliminar "${s.titulo}" con su equipo y repertorio?`)) return;
        const { error } = await sb.from('setlists').delete().eq('id', s.id);
        if (error) throw error;
        toast('Eliminado'); location.hash = '#/agenda';
      }
    } catch (err) { fallo(err, 'Día'); }
  };
}


// =====================================================================
// MIS DÍAS: lo que le toca a cada integrante, con todo listo para preparar
// =====================================================================
async function actualizarBadgeMis() {
  try {
    const pend = await misPendientes();
    const n = new Set(pend.filter(a => a.estado === 'pendiente' && !cambioActivo(a.id)).map(a => a.setlist.id)).size
      + st.cambios.filter(paraMiSuplencia).length;
    const b = $('#badgeMis');
    if (b) { b.hidden = !n; b.textContent = n > 9 ? '9+' : n; }
  } catch {}
}

const linkPreparar = (s, it, i) => `#/cancion/${it.cancion_id}?set=${s.id}&i=${i}${it.tono ? '&tono=' + encodeURIComponent(it.tono) : ''}&volver=mis`;
const rolMio = a => `${ICON_INSTR[a.rol] || '🎵'} ${ROLES[a.rol] || a.rol}${a.dirige ? ' · 👑 Dirige' : ''}`;
function cuantoFalta(iso) {
  const d = Math.round((new Date(new Date(iso).toDateString()) - new Date(new Date().toDateString())) / 86400e3);
  return d === 0 ? 'Hoy' : d === 1 ? 'Mañana' : d < 0 ? '' : `En ${d} días`;
}

async function vistaMis(ctx) {
  cargando('Mis días');
  if (st.faltaV2) { app.innerHTML = encabezado('Mis días') + avisoV2(); return; }
  const desde = isoSinMs(new Date(Date.now() - 45 * 86400e3));
  const [r] = await Promise.all([conCache('mis-dias', sb.from('asignaciones')
    .select(`${SEL_ASIG()}, setlist:setlists!inner(${selDia()}, setlist_items(${selItems()}))`)
    .eq('perfil_id', st.uid).gte('setlist.fecha', desde)), cargarCambios()]);
  if (!ctx.vigente()) return;
  if (r.error) return fallo(r.error, 'Mis días');

  // un día puede tener varias asignaciones mías (p. ej. Voz y Guitarra)
  const dias = new Map();
  for (const a of r.data || []) {
    if (!a.setlist) continue;
    const d = dias.get(a.setlist.id) || { s: a.setlist, mios: [] };
    d.mios.push(a); dias.set(a.setlist.id, d);
  }
  const lista = [...dias.values()];
  lista.forEach(d => { d.items = (d.s.setlist_items || []).filter(i => i.cancion).sort((a, b) => a.orden - b.orden); d.s.asignaciones ??= []; });
  const corte = Date.now() - 12 * 3600e3;
  const proximos = lista.filter(d => new Date(d.s.fecha) >= corte).sort((a, b) => a.s.fecha.localeCompare(b.s.fecha));
  const pasados = lista.filter(d => new Date(d.s.fecha) < corte).sort((a, b) => b.s.fecha.localeCompare(a.s.fecha));

  // lo que hay preparado para MI instrumento en cada canción
  const miInstr = st.perfil.instrumento;
  const ids = [...new Set(proximos.flatMap(d => d.items.map(i => i.cancion_id)))];
  let notasMias = new Set(), partMias = new Set(), bpm = new Map();
  if (ids.length) {
    const [rn, rp, rb] = await Promise.all([
      conCache('mis-notas', sb.from('notas_cancion').select('cancion_id, instrumento, contenido').in('cancion_id', ids).in('instrumento', ['general', miInstr])),
      conCache('mis-part', sb.from('partituras').select('cancion_id').in('cancion_id', ids).eq('instrumento', miInstr)),
      conCache('mis-bpm', sb.from('canciones').select('id, bpm').in('id', ids)),
    ]);
    if (!ctx.vigente()) return;
    notasMias = new Set((rn.data || []).filter(n => n.contenido?.trim()).map(n => n.cancion_id));
    partMias = new Set((rp.data || []).map(p => p.cancion_id));
    if (!rb.error) bpm = new Map((rb.data || []).filter(c => c.bpm).map(c => [c.id, c.bpm]));
  }

  // Días donde me falta validar mis canciones
  const hoyK = claveDia(new Date());
  const porValidar = new Set(proximos.filter(d => d.items.some(i => i.cantante_id === st.uid)
    && puedeCambiarMias({ mios: d.mios, dia: claveDia(new Date(d.s.fecha)), hoy: hoyK })).map(d => d.s.id));
  if (porValidar.size) {
    const rv = await conCache('mis-validados', sb.from('repertorio_validado').select('setlist_id').eq('perfil_id', st.uid));
    if (!ctx.vigente()) return;
    if (rv.error) porValidar.clear(); else rv.data.forEach(v => porValidar.delete(v.setlist_id));
  }

  const porResponder = proximos.filter(d => d.mios.some(a => a.estado === 'pendiente' && !cambioActivo(a.id))).length;
  const tarjeta = d => {
    const { s, mios, items } = d;
    const t = tipoDe(s);
    const estado = mios.every(a => a.estado === mios[0].estado) ? mios[0].estado : '';
    // ya confirmó (o avisó antes que no podía): se oculta la barra y queda un resumen con "Cambiar"
    const respondido = (estado === 'confirmado' || estado === 'rechazado') && !mios.some(a => cambioActivo(a.id));
    const falta = cuantoFalta(s.fecha);
    const companeros = s.asignaciones.filter(a => a.perfil_id !== st.uid && a.estado !== 'rechazado').sort(ordenAsig);
    const misCanciones = items.filter(i => i.cantante_id === st.uid).length;
    return `<article class="card mis-dia${falta === 'Hoy' ? ' hoy' : ''}" style="border-left:3px solid ${esc(t.color)}">
      <div class="mis-cab">
        <div class="fecha-box"><small>${new Date(s.fecha).toLocaleDateString('es-PA', { month: 'short' }).replace('.', '')}</small><b>${new Date(s.fecha).getDate()}</b></div>
        <div class="info"><b>${esc(t.emoji)} ${esc(s.titulo)}</b>
          <small style="text-transform:capitalize">${esc(fmtFechaLarga(s.fecha))} · ${esc(fmtHora(s.fecha))}</small>
          ${s.ensayo_fecha ? `<small>🎹 Ensayo: ${esc(fmtCorta(s.ensayo_fecha))} · ${esc(fmtHora(s.ensayo_fecha))}</small>` : ''}
          ${s.lugar ? `<small>📍 ${esc(s.lugar)}</small>` : ''}</div>
        ${falta ? `<span class="tag ${falta === 'Hoy' || falta === 'Mañana' ? 'warn' : ''}">${falta}</span>` : ''}
      </div>
      <div class="mis-rol">Te toca: ${mios.map(a => `<b>${esc(rolMio(a))}</b>`).join(' + ')}${misCanciones ? ` · cantas ${misCanciones} ${misCanciones > 1 ? 'canciones' : 'canción'}` : ''}</div>
      ${respondido ? `<div class="mis-conf-ok ${estado}">${estado === 'confirmado' ? '✅ Confirmaste' : '❌ Avisaste que no puedes'}
          <button class="btn-link" data-acc="cambiar-conf">Cambiar</button></div>` : ''}
      ${notaCambio(mios)}<div class="fila mis-conf"${respondido ? ' hidden' : ''}>${botonesEstado('conf-mis', mios.map(a => a.id), estado)}</div>
      ${s.notas ? `<p class="post-texto mis-nota">${esc(s.notas)}</p>` : ''}
      <div class="mis-rep">
        <div class="mis-rep-t">🎵 Repertorio${items.length ? ` (${items.length})` : ''}</div>
        ${items.length ? items.map((it, i) => `<a class="mis-can${it.cantante_id === st.uid ? ' mia' : ''}" href="${linkPreparar(s, it, i)}">
            <span class="num">${i + 1}</span>
            <span class="info"><b>${ICON_RITMO[ritmoDe(it)] ? ICON_RITMO[ritmoDe(it)] + ' ' : ''}${esc(it.cancion.titulo)}</b>
              <small>${it.cantante_id === st.uid ? '🎤 La cantas tú' : it.cantante_id ? '🎤 ' + esc(nombreCorto(it.cantante_id)) : ''}${it.notas ? `${it.cantante_id ? ' · ' : ''}${esc(it.notas)}` : ''}</small></span>
            <span class="mis-ind">${notasMias.has(it.cancion_id) ? '<span title="Hay nota para ti">📝</span>' : ''}${partMias.has(it.cancion_id) ? '<span title="Hay partitura de tu instrumento">📄</span>' : ''}${bpm.get(it.cancion_id) ? `<span class="mis-bpm">${bpm.get(it.cancion_id)}</span>` : ''}</span>
            <span class="tono-pill">${esc(tonoTxt(it.tono || it.cancion.tono_original))}</span>
          </a>`).join('') : '<p class="ayuda">Todavía no hay canciones para este día.</p>'}
      </div>
      ${porValidar.has(s.id) ? `<a class="btn blk" href="#/dia/${s.id}">🎵 Validar o cambiar mis canciones</a>` : ''}
      <div class="fila">
        ${items.length ? `<a class="btn prim" href="${linkPreparar(s, items[0], 0)}">▶ Preparar</a>` : ''}
        <a class="btn" href="#/dia/${s.id}">Ver día y chat</a>
        ${items.length ? `<button class="btn" data-acc="offline" data-id="${s.id}">⬇ Sin internet</button>` : ''}
      </div>
      ${companeros.length ? `<details class="mis-equipo"><summary>Sirven contigo (${new Set(companeros.map(a => a.perfil_id)).size})</summary>
        <div>${companeros.map(a => `<span class="mis-comp ${a.estado}">${ICON_INSTR[a.rol] || '🎵'} ${esc(nombreCorto(a.perfil_id))}${a.dirige ? ' 👑' : ''} <small>${ICON_ESTADO[a.estado] || ''}</small></span>`).join('')}</div>
      </details>` : ''}
    </article>`;
  };

  app.innerHTML = encabezado('Mis días', { sub: proximos.length ? `${proximos.length} próximo${proximos.length > 1 ? 's' : ''}` : '',
    derecha: '<button class="btn-ico" data-acc="calendario" aria-label="Agregar a mi calendario" title="Agregar a mi calendario">📅</button>' }) + `
    ${porResponder ? `<div class="card aviso-mis">⏳ Tienes <b>${porResponder}</b> día${porResponder > 1 ? 's' : ''} por responder. Confirma o reasigna.</div>` : ''}
    ${tarjetaCambios()}
    ${proximos.map(tarjeta).join('') || `<div class="vacio"><span class="grande">🙌</span>No tienes días asignados próximamente.<br><a href="#/agenda">Ver la agenda</a></div>`}
    ${pasados.length ? `<details class="mis-pasados"><summary>Días anteriores (${pasados.length})</summary>
      <div class="lista">${pasados.map(d => filaDia(d.s)).join('')}</div></details>` : ''}`;

  app.onclick = async e => {
    const el = e.target.closest('[data-acc]');
    if (!el) return;
    try {
      if (await accCambio(el)) return;
      if (el.dataset.acc === 'conf-mis') {
        const { error } = await sb.from('asignaciones').update({ estado: el.dataset.estado }).in('id', el.dataset.ids.split(','));
        if (error) { if (avisoV9(error)) return; throw error; }
        toast(TOAST_ESTADO[el.dataset.estado]); actualizarBadgeMis(); rutear();
      } else if (el.dataset.acc === 'cambiar-conf') {
        const card = el.closest('.mis-dia');
        card.querySelector('.mis-conf').hidden = false;
        el.closest('.mis-conf-ok').hidden = true;
      } else if (el.dataset.acc === 'calendario') {
        modalCalendario();
      } else if (el.dataset.acc === 'offline') {
        const d = dias.get(el.dataset.id);
        await ocupado(el, () => guardarDiaOffline(d.s, d.items));
      }
    } catch (err) { fallo(err, 'Mis días'); }
  };
}


// ---------------------------------------------------------------------
// REASIGNAR: quien sirve elige suplente → el suplente acepta → un admin aprueba (025)
// ---------------------------------------------------------------------
// >>> SUPLENTES (funciones puras)
/** Quiénes pueden tomar un puesto: con ese instrumento o que ya sirvieron en él, libres ese día. Primero los que menos sirven. */
function candidatosSuplente({ perfiles, rol, enElDia, sirvieron, noDisp, veces }) {
  return perfiles
    .filter(p => !enElDia.has(p.id) && !noDisp.has(p.id) && (p.instrumento === rol || p.tambien?.includes(rol) || sirvieron.has(p.id)))
    .map(p => ({ ...p, veces: veces.get(p.id) || 0 }))
    .sort((a, b) => a.veces - b.veces || a.nombre.localeCompare(b.nombre));
}
/** Qué días se eliminan de un mes: por defecto solo los que no han pasado. */
function diasAEliminar(dias, { ahora, conPasados }) {
  return dias.filter(d => conPasados || new Date(d.fecha).getTime() >= ahora);
}
/** Primero quienes tienen un día para intercambiar; dentro de cada grupo se respeta el orden (los que menos sirven). */
function conIntercambio(cands, opciones) {
  const dias = id => opciones.filter(o => o.perfil_id === id);
  return cands.map(p => ({ ...p, dias: dias(p.id) })).sort((a, b) => !!b.dias.length - !!a.dias.length);
}
/** ¿Puede esta voz cambiar sus canciones? Hasta el día anterior al servicio (claves 'aaaa-mm-dd'). */
function puedeCambiarMias({ mios, dia, hoy }) {
  return mios.some(a => a.rol === 'voz' && a.estado !== 'rechazado') && hoy < dia;
}
/** Enlace de YouTube en su forma corta, aunque venga con texto alrededor. Null si no hay uno. */
function enlaceYoutube(txt) {
  const m = /(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:[^\s#]*&)?v=|shorts\/|embed\/|live\/))([\w-]{11})(?![\w-])/.exec(txt || '');
  return m ? `https://youtu.be/${m[1]}` : null;
}
/** Puestos libres de un día que esta persona toca. Vacío si ya sirve ese día. Quien marcó que no puede no ocupa puesto. */
function puestosParaOfrecerse({ perfil, asignaciones, roles }) {
  const activas = asignaciones.filter(a => a.estado !== 'rechazado');
  if (!perfil || activas.some(a => a.perfil_id === perfil.id)) return [];
  return roles.filter(r => r !== 'otro' && (perfil.instrumento === r || perfil.tambien?.includes(r)) && !activas.some(a => a.rol === r));
}
// <<< SUPLENTES
const ACC_CAMBIO = ['reasignar', 'cambio-cancelar', 'cambio-acepto', 'cambio-no', 'cambio-revisar', 'ofrecerse', 'oferta-retirar', 'oferta-si', 'oferta-no'];
const paraMiSuplencia = c => c.estado === 'suplente' && c.suplente_id === st.uid;

async function cargarCambios() {
  if (st.faltaV2 || !st.uid) return;
  const { data, error } = await conCache('cambios', sb.rpc('mis_cambios'));
  if (error) { if (error.code === 'PGRST202') st.faltaV25 = true; st.cambios = []; return; }
  st.faltaV25 = false;
  st.cambios = data || [];
  const o = await conCache('ofertas', sb.rpc('mis_ofertas'));
  st.faltaV29 = !!o.error;
  st.ofertas = o.data || [];
  if (!esAdmin()) return;
  // Canciones nuevas por aprobar (026). Si falta el script, no se muestra nada.
  const r = await conCache('peticiones', sb.from('peticiones_cancion').select('id, titulo, autor_id, setlist:setlists!inner(id, titulo, fecha)')
    .eq('estado', 'pendiente').gte('setlist.fecha', isoSinMs(new Date(Date.now() - 12 * 3600e3))).order('created_at'));
  st.peticiones = r.data || [];
}

/** Tarjetas "te piden suplir" y "cambios por aprobar". Con setlistId, solo las de ese día (y las que esperan al suplente). */
function tarjetaCambios(setlistId = null) {
  const cs = st.cambios.filter(c => !setlistId || c.setlist.id === setlistId);
  const dia = c => `<small>${esc(tipoDe(c.setlist).emoji)} ${esc(c.setlist.titulo)} · ${fmtCorta(c.setlist.fecha)} · ${fmtHora(c.setlist.fecha)}</small>`;
  const puesto = c => `${esc(ROLES[c.rol] || c.rol)}${c.dirige ? ' · 👑 Dirige' : ''}`;
  const vuelta = (c, txt) => (c.vuelta ? `<small>↔️ A cambio, ${esc(txt)}: ${fmtCorta(c.vuelta.setlist.fecha)} · ${puesto(c.vuelta)}</small>` : '');
  const mias = cs.filter(paraMiSuplencia);
  const porAprobar = esAdmin() ? cs.filter(c => c.estado === 'admin') : [];
  const esperando = esAdmin() && setlistId ? cs.filter(c => c.estado === 'suplente' && !paraMiSuplencia(c) && c.solicitante_id !== st.uid) : [];
  // En el día salen con su botón Revisar (tarjetaPeticiones); aquí, un enlace a ese día
  const nuevas = esAdmin() && !setlistId ? st.peticiones || [] : [];
  const ofrecen = esAdmin() ? st.ofertas.filter(o => o.estado === 'pendiente' && (!setlistId || o.setlist.id === setlistId)) : [];
  return (ofrecen.length ? `<div class="card confirmar"><div class="cambio-t">🙋 Quieren servir</div>${ofrecen.map(o => `
      <div class="cambio-fila"><div class="info"><b>${esc(nombreDe(o.perfil_id))} · ${esc(ROLES[o.rol] || o.rol)}</b>${dia(o)}<small>Puesto libre. No cambia sus días asignados.</small></div>
        <div class="fila"><button class="btn sm prim" data-acc="oferta-si" data-id="${o.id}">Aceptar</button>
        <button class="btn sm" data-acc="oferta-no" data-id="${o.id}">Ahora no</button></div></div>`).join('')}</div>` : '')
    + (nuevas.length ? `<div class="card confirmar"><div class="cambio-t">🎵 Canciones nuevas por aprobar</div>${nuevas.map(p => `
      <div class="cambio-fila"><div class="info"><b>${esc(p.titulo)}</b><small>La pide ${esc(nombreDe(p.autor_id))} · ${esc(p.setlist.titulo)} · ${fmtCorta(p.setlist.fecha)}</small></div>
        <div class="fila"><a class="btn sm prim" href="#/dia/${p.setlist.id}">Revisar</a></div></div>`).join('')}</div>` : '')
    + (mias.length ? `<div class="card confirmar"><div class="cambio-t">🙏 Te piden suplir</div>${mias.map(c => `
      <div class="cambio-fila"><div class="info"><b>${esc(nombreDe(c.solicitante_id))} → tú · ${puesto(c)}</b>${dia(c)}${vuelta(c, `${nombreDe(c.solicitante_id)} toma tu día`)}</div>
        <div class="fila"><button class="btn sm prim" data-acc="cambio-acepto" data-id="${c.id}">Acepto</button>
        <button class="btn sm" data-acc="cambio-no" data-id="${c.id}">No acepto</button></div></div>`).join('')}</div>` : '')
    + (porAprobar.length || esperando.length ? `<div class="card confirmar"><div class="cambio-t">🔄 Cambios por aprobar</div>${porAprobar.map(c => `
      <div class="cambio-fila"><div class="info"><b>${esc(nombreDe(c.solicitante_id))} → ${c.suplente_id ? esc(nombreDe(c.suplente_id)) : 'sin suplente'} · ${puesto(c)}</b>${dia(c)}${vuelta(c, `${nombreDe(c.solicitante_id)} toma`)}
        <small>Motivo: ${esc(c.motivo)}</small></div>
        <div class="fila"><button class="btn sm prim" data-acc="cambio-revisar" data-id="${c.id}">Revisar</button></div></div>`).join('')}${esperando.map(c => `
      <div class="cambio-fila"><div class="info"><b>${esc(nombreDe(c.solicitante_id))} → ${esc(nombreDe(c.suplente_id))} · ${puesto(c)}</b><small>Falta que ${esc(nombreDe(c.suplente_id))} acepte · Motivo: ${esc(c.motivo)}</small></div></div>`).join('')}</div>` : '');
}

/** "Quiero servir": puestos libres que toco en un día que no me toca (029). */
function tarjetaOfrecerse(s) {
  if (st.faltaV2 || st.faltaV25 || st.faltaV29 || s.tipo === 'ensayo' || new Date(s.fecha) < new Date()) return '';
  const mias = st.ofertas.filter(o => o.setlist.id === s.id && o.perfil_id === st.uid);
  const espera = mias.find(o => o.estado === 'pendiente');
  if (espera) return `<div class="card confirmar"><div class="cambio-t">🙋 Te ofreciste: ${esc(ROLES[espera.rol] || espera.rol)}</div>
      <p class="ayuda" style="margin:4px 0 10px">Falta que un administrador lo acepte. Te llega un aviso.</p>
      <button class="btn sm" data-acc="oferta-retirar" data-id="${espera.id}">Ya no puedo</button></div>`;
  const roles = puestosParaOfrecerse({ perfil: st.perfil, asignaciones: s.asignaciones, roles: Object.keys(ROLES) })
    .filter(r => !mias.some(o => o.rol === r && o.estado === 'rechazada'));
  if (!roles.length) return '';
  return `<div class="card confirmar"><div class="cambio-t">🙋 ¿Quieres servir este día?</div>${roles.map(r => `
      <div class="cambio-fila"><div class="info"><b>${ICON_INSTR[r] || '🎵'} ${esc(ROLES[r])}: puesto libre</b></div>
        <div class="fila"><button class="btn sm prim" data-acc="ofrecerse" data-set="${s.id}" data-rol="${r}">Quiero servir</button></div></div>`).join('')}</div>`;
}

/** Llama una función de 025 y refresca. Devuelve true si salió bien. */
async function rpcCambio(fn, args, ok) {
  const { error } = await sb.rpc(fn, args);
  if (error) {
    if (error.code === 'PGRST202') toast(esAdmin() ? 'Ejecuta supabase/025_reasignar_suplente.sql en Supabase' : 'Esta opción aún no está activada', true);
    else fallo(error, 'Cambio');
    return false;
  }
  cerrarModal(); toast(ok);
  await actualizarBadgeMis(); rutear();
  return true;
}

/** Botones de reasignar en cualquier vista. Devuelve true si el botón era de aquí. */
async function accCambio(el) {
  const { acc, id } = el.dataset;
  if (!ACC_CAMBIO.includes(acc)) return false;
  if (acc === 'ofrecerse') {
    await ocupado(el, () => rpcCambio('ofrecerse', { p_setlist: el.dataset.set, p_rol: el.dataset.rol }, '¡Gracias! Falta que un administrador lo acepte'));
    return true;
  }
  if (acc === 'oferta-retirar') { await ocupado(el, () => rpcCambio('retirar_oferta', { p_oferta: id }, 'Listo, ya no apareces como voluntario')); return true; }
  if (acc === 'oferta-si') { await ocupado(el, () => rpcCambio('resolver_oferta', { p_oferta: id, p_aceptar: true }, 'Agregado al equipo ✅')); return true; }
  if (acc === 'oferta-no') {
    if (confirm('¿Responder que esta vez no hará falta? Se le avisa y se le agradece.')) await ocupado(el, () => rpcCambio('resolver_oferta', { p_oferta: id, p_aceptar: false }, 'Listo, le avisamos'));
    return true;
  }
  const c = st.cambios.find(x => x.id === id);
  if (acc === 'reasignar') await modalReasignar(el.dataset.ids.split(','));
  else if (acc === 'cambio-revisar') { if (c) await modalResolverCambio(c); }
  else if (acc === 'cambio-cancelar') {
    if (confirm('¿Cancelar la solicitud? El puesto sigue siendo tuyo.')) await ocupado(el, () => rpcCambio('cancelar_cambio', { p_cambio: id }, 'Solicitud cancelada'));
  } else if (acc === 'cambio-acepto') {
    await ocupado(el, () => rpcCambio('responder_suplencia', { p_cambio: id, p_acepta: true }, '¡Gracias! Falta que un administrador lo apruebe'));
  } else if (confirm('¿Seguro que no aceptas? Se le avisa para que elija a otra persona.')) {
    await ocupado(el, () => rpcCambio('responder_suplencia', { p_cambio: id, p_acepta: false }, 'Listo, le avisamos'));
  }
  return true;
}

/** Candidatos para un puesto de un día, con cuántos días sirven ese mes. */
async function buscarSuplentes(setlistId, fecha, rol) {
  const f = new Date(fecha), k = claveDia(f);
  const ini = isoSinMs(new Date(f.getFullYear(), f.getMonth(), 1)), fin = isoSinMs(new Date(f.getFullYear(), f.getMonth() + 1, 1));
  const antes = isoSinMs(new Date(f.getFullYear(), f.getMonth() - 6, 1));
  const sel = 'perfil_id, setlist_id, setlist:setlists!inner(fecha)';
  const [ind, dia, mes, hist] = await Promise.all([
    cargarIndisp(k, k),
    sb.from('asignaciones').select('perfil_id').eq('setlist_id', setlistId),
    sb.from('asignaciones').select(sel).neq('estado', 'rechazado').gte('setlist.fecha', ini).lt('setlist.fecha', fin),
    sb.from('asignaciones').select(sel).eq('rol', rol).neq('estado', 'rechazado').gte('setlist.fecha', antes),
  ]);
  const er = dia.error || mes.error || hist.error;
  if (er) throw er;
  const dias = new Map();
  mes.data.forEach(x => dias.set(x.perfil_id, (dias.get(x.perfil_id) || new Set()).add(x.setlist_id)));
  return candidatosSuplente({
    perfiles: aprobados(), rol,
    enElDia: new Set(dia.data.map(x => x.perfil_id)),
    sirvieron: new Set(hist.data.map(x => x.perfil_id)),
    noDisp: new Set(ind.map(i => i.perfil_id)),
    veces: new Map([...dias].map(([id, d]) => [id, d.size])),
  });
}
const txtVeces = p => (p.veces ? `Sirve ${p.veces} ${p.veces === 1 ? 'día' : 'días'} este mes` : 'No sirve este mes');
const listaSuplentes = (cands, vacio) => (cands.length ? `<div class="cambio-cands" role="radiogroup" aria-label="Suplente">${cands.map(p => `
    <label class="cambio-cand"><input type="radio" name="suplente" value="${p.id}">
      <span class="info"><b>${esc(p.nombre)}</b><small>${txtVeces(p)}${p.dias ? (p.dias.length ? ` · ${p.dias.length} para intercambiar` : ' · sin intercambio') : ''}</small></span></label>`).join('')}</div>` : `<p class="ayuda">${vacio}</p>`);

/** Pedir el cambio: puesto (si tengo varios), suplente y motivo. */
async function modalReasignar(ids) {
  if (st.faltaV25) return toast(esAdmin() ? 'Ejecuta supabase/025_reasignar_suplente.sql en Supabase' : 'Esta opción aún no está activada', true);
  const body = abrirModal('🔄 Reasignar', '<div class="spinner"></div>');
  const { data, error } = await sb.from('asignaciones').select(`${SEL_ASIG()}, setlist:setlists(id, titulo, fecha)`).in('id', ids);
  if (error || !data?.length) { cerrarModal(); return fallo(error || new Error('Ese puesto ya no es tuyo'), 'Reasignar'); }
  const caja = document.createElement('div');
  body.querySelector('.spinner').replaceWith(caja);
  let motivo = '';
  const pintar = async a => {
    caja.innerHTML = '<div class="spinner"></div>';
    let cands;
    let hayV27 = true;
    try {
      const [c, o] = await Promise.all([buscarSuplentes(a.setlist.id, a.setlist.fecha, a.rol), sb.rpc('opciones_cambio', { p_asignacion: a.id })]);
      hayV27 = o.error?.code !== 'PGRST202';
      if (o.error && hayV27) throw o.error;
      cands = hayV27 ? conIntercambio(c, o.data || []) : c;
    } catch (e) { cerrarModal(); return fallo(e, 'Reasignar'); }
    caja.innerHTML = `<form id="fReasig">
      <p class="ayuda" style="margin-top:0">${esc(a.setlist.titulo)} · ${esc(fmtFechaLarga(a.setlist.fecha))} · <b>${esc(rolMio(a))}</b></p>
      ${data.length > 1 ? `<label>¿Qué puesto?</label><select name="puesto">${data.map(x => `<option value="${x.id}" ${x.id === a.id ? 'selected' : ''}>${esc(ROLES[x.rol] || x.rol)}</option>`).join('')}</select>` : ''}
      <label>${hayV27 ? '¿Con quién cambias?' : '¿Quién te suple?'}</label>
      ${listaSuplentes(cands, 'No hay nadie disponible para este puesto ese día.')}
      <label class="cambio-cand"><input type="radio" name="suplente" value="" ${cands.length ? '' : 'checked'}>
        <span class="info"><b>No encuentro suplente</b><small>Un administrador elige a la persona</small></span></label>
      <div id="cVuelta"></div>
      <label for="cMotivo">Motivo</label>
      <textarea id="cMotivo" name="motivo" maxlength="300" required placeholder="Cuéntanos por qué no puedes servir ese día">${esc(motivo)}</textarea>
      <p class="ayuda">Solo lo ven los administradores. Hasta que se apruebe, el puesto sigue siendo tuyo.</p>
      <button class="btn prim blk">Enviar solicitud</button></form>`;
    const f = $('#fReasig', caja);
    // Reasignar es un intercambio: se toma uno de los días de esa persona
    const pintarVuelta = () => {
      const id = f.querySelector('[name=suplente]:checked')?.value, p = cands.find(x => x.id === id);
      $('#cVuelta', f).innerHTML = !hayV27 || !p ? '' : p.dias.length
        ? `<label>¿Qué día de ${esc(p.nombre)} tomas tú?</label><div role="radiogroup" aria-label="Día que tomas">${p.dias.map(d => `
          <label class="cambio-cand"><input type="radio" name="vuelta" value="${d.id}" ${p.dias.length === 1 ? 'checked' : ''}>
            <span class="info"><b class="cambio-dia">${esc(fmtFechaLarga(d.fecha))}</b><small>${esc(d.titulo)} · ${esc(rolMio(d))}</small></span></label>`).join('')}</div>`
        : `<p class="ayuda">${esc(p.nombre)} no tiene un día que puedas tomar. Te suple sin intercambio.</p>`;
    };
    f.querySelectorAll('[name=suplente]').forEach(x => (x.onchange = pintarVuelta));
    if (f.puesto) f.puesto.onchange = () => { motivo = f.motivo.value; pintar(data.find(x => x.id === f.puesto.value)); };
    f.onsubmit = async e => {
      e.preventDefault();
      const el = f.querySelector('[name=suplente]:checked');
      if (!el) return toast('Elige quién te suple', true);
      const vuelta = f.querySelector('[name=vuelta]:checked')?.value;
      if (f.querySelector('[name=vuelta]') && !vuelta) return toast('Elige qué día tomas tú', true);
      if (f.motivo.value.trim().length < 3) return toast('Escribe el motivo', true);
      await ocupado(f.querySelector('.btn.prim'), () => rpcCambio('pedir_cambio',
        { p_asignacion: a.id, p_suplente: el.value || null, p_motivo: f.motivo.value.trim(), ...(vuelta ? { p_vuelta: vuelta } : {}) },
        el.value ? `Le preguntamos a ${nombreDe(el.value)} 🔄` : 'Enviado a los administradores 🔄'));
    };
  };
  await pintar(data[0]);
}

/** El administrador revisa: aprueba o no, con comentario opcional. Sin suplente, elige a la persona. */
async function modalResolverCambio(c) {
  const body = abrirModal('🔄 Revisar cambio', '<div class="spinner"></div>');
  let cands = [];
  if (!c.suplente_id) {
    try { cands = await buscarSuplentes(c.setlist.id, c.setlist.fecha, c.rol); } catch (e) { cerrarModal(); return fallo(e, 'Cambio'); }
  }
  const caja = document.createElement('form');
  body.querySelector('.spinner').replaceWith(caja);
  caja.innerHTML = `
    <p class="ayuda" style="margin-top:0">${esc(c.setlist.titulo)} · ${esc(fmtFechaLarga(c.setlist.fecha))} · <b>${esc(rolMio(c))}</b></p>
    <p style="margin:10px 0"><b>${esc(nombreDe(c.solicitante_id))}</b> → <b>${c.suplente_id ? `${esc(nombreDe(c.suplente_id))}</b> (ya aceptó)` : 'sin suplente</b>'}</p>
    ${c.vuelta ? `<p class="ayuda">↔️ A cambio, ${esc(nombreDe(c.solicitante_id))} toma: <b>${esc(fmtFechaLarga(c.vuelta.setlist.fecha))}</b> · ${esc(rolMio(c.vuelta))}. Al aprobar se cambian los dos días, con sus canciones.</p>` : ''}
    <div class="cambio-motivo"><small>Motivo</small>${esc(c.motivo)}</div>
    ${c.suplente_id ? '' : `<label>¿Quién toma el puesto?</label>${listaSuplentes(cands, 'No hay nadie disponible para este puesto ese día. Puedes cambiar el equipo a mano desde el día.')}`}
    <label for="cCom">Comentario (opcional)</label>
    <textarea id="cCom" name="comentario" maxlength="300" placeholder="Le llega a ${esc(nombreDe(c.solicitante_id))}"></textarea>
    <div class="fila" style="margin-top:12px"><button type="button" class="btn peligro" data-v="0">No aprobar</button>
      <button type="button" class="btn prim" data-v="1" ${!c.suplente_id && !cands.length ? 'disabled' : ''}>Aprobar</button></div>`;
  caja.onsubmit = e => e.preventDefault();
  caja.querySelectorAll('[data-v]').forEach(b => (b.onclick = async () => {
    const si = b.dataset.v === '1';
    const elegido = caja.querySelector('[name=suplente]:checked')?.value || null;
    if (si && !c.suplente_id && !elegido) return toast('Elige quién toma el puesto', true);
    await ocupado(b, () => rpcCambio('resolver_cambio',
      { p_cambio: c.id, p_aprobar: si, p_comentario: caja.comentario.value.trim() || null, p_suplente: si ? elegido : null },
      si ? 'Cambio aprobado ✅' : 'No aprobado. Le avisamos.'));
  }));
}

/** Eliminar la planificación de un mes: todo, o solo equipo y canciones. No se puede deshacer. */
async function modalEliminarMes(mes) {
  const body = abrirModal('🗑️ Eliminar mes', '<div class="spinner"></div>');
  const [ini, fin] = rangoMes(mes);
  const { data, error } = await sb.from('setlists').select('id, titulo, fecha, asignaciones(id), setlist_items(id)')
    .gte('fecha', isoSinMs(ini)).lt('fecha', isoSinMs(fin)).order('fecha');
  if (error) { cerrarModal(); return fallo(error, 'Eliminar mes'); }
  const caja = document.createElement('form');
  body.querySelector('.spinner').replaceWith(caja);
  const ahora = Date.now();
  const pasados = data.length - diasAEliminar(data, { ahora, conPasados: false }).length;
  const nom = nombreMes(mes);
  const clave = nom.split(' ')[0].toLowerCase();
  caja.innerHTML = `
    <label class="cambio-cand"><input type="radio" name="que" value="todo" checked><span class="info"><b>Todo el mes</b><small>Los días con su equipo, canciones y chat</small></span></label>
    <label class="cambio-cand"><input type="radio" name="que" value="vaciar"><span class="info"><b>Solo equipo y canciones</b><small>Los días quedan vacíos para volver a generar</small></span></label>
    ${pasados ? `<label class="check"><input type="checkbox" name="pasados"> Incluir ${pasados === 1 ? '1 día que ya pasó' : `${pasados} días que ya pasaron`}</label>
      <p class="ayuda">Los días pasados sirven para proponer los próximos meses.</p>` : ''}
    <div class="cambio-motivo" id="emRes" aria-live="polite"></div>
    <label for="emConf">Escribe <b>${esc(clave)}</b> para confirmar</label>
    <input id="emConf" name="conf" autocomplete="off" autocapitalize="off">
    <button class="btn peligro blk" disabled>Eliminar</button>`;
  const btn = caja.querySelector('button');
  const elegidos = () => diasAEliminar(data, { ahora, conPasados: !!caja.pasados?.checked });
  const pintar = () => {
    const ds = elegidos(), n = k => ds.reduce((t, d) => t + d[k].length, 0), v = caja.que.value === 'vaciar';
    $('#emRes', caja).innerHTML = ds.length
      ? `<small>${esc(nom)}</small>${v ? `Se vacían` : `Se eliminan`} <b>${ds.length}</b> ${ds.length === 1 ? 'día' : 'días'}: <b>${n('asignaciones')}</b> puestos del equipo y <b>${n('setlist_items')}</b> canciones del repertorio. No se puede deshacer y no se avisa al equipo.`
      : 'No hay días por eliminar.';
    btn.textContent = v ? 'Vaciar los días' : 'Eliminar el mes';
    btn.disabled = !ds.length || caja.conf.value.trim().toLowerCase() !== clave;
  };
  caja.oninput = pintar; pintar();
  caja.onsubmit = async e => {
    e.preventDefault();
    if (btn.disabled) return;
    const ids = elegidos().map(d => d.id), v = caja.que.value === 'vaciar';
    await ocupado(btn, async () => {
      const rs = v
        ? [await sb.from('asignaciones').delete().in('setlist_id', ids), await sb.from('setlist_items').delete().in('setlist_id', ids)]
        : [await sb.from('setlists').delete().in('id', ids)];
      const er = rs.find(r => r.error);
      if (er) return fallo(er.error, 'Eliminar mes');
      borrarBorrador(mes);
      cerrarModal(); toast(v ? 'Días vacíos, listos para generar' : 'Mes eliminado'); actualizarBadgeMis(); rutear();
    });
  };
}

/** Sugerencias para reemplazar a quien no puede: mismo instrumento, disponible y con menos participación. */
async function modalReemplazo(s, a) {
  if (!a) return;
  const body = abrirModal(`Reemplazo · ${ROLES[a.rol] || a.rol}`, '<div class="spinner"></div>');
  const f = new Date(s.fecha), k = claveDia(f);
  const ini = isoSinMs(new Date(f.getFullYear(), f.getMonth(), 1)), fin = isoSinMs(new Date(f.getFullYear(), f.getMonth() + 1, 1));
  const [ind, rm] = await Promise.all([
    cargarIndisp(k, k),
    sb.from('asignaciones').select('perfil_id, setlist:setlists!inner(fecha)').neq('estado', 'rechazado').gte('setlist.fecha', ini).lt('setlist.fecha', fin),
  ]);
  const veces = new Map();
  (rm.data || []).forEach(x => veces.set(x.perfil_id, (veces.get(x.perfil_id) || 0) + 1));
  const noDisp = new Map(ind.map(i => [i.perfil_id, i.motivo || 'No disponible']));
  const ya = new Set(s.asignaciones.map(x => x.perfil_id));
  // Quien se ofreció para este puesto sale primero (029)
  const oferta = pid => st.ofertas.find(o => o.estado === 'pendiente' && o.setlist.id === s.id && o.rol === a.rol && o.perfil_id === pid);
  const cands = aprobados().filter(p => !ya.has(p.id))
    .sort((x, y) => !!oferta(y.id) - !!oferta(x.id) || noDisp.has(x.id) - noDisp.has(y.id) || (veces.get(x.id) || 0) - (veces.get(y.id) || 0) || x.nombre.localeCompare(y.nombre));
  const mismo = cands.filter(p => tocaRol(p, a.rol)), otros = cands.filter(p => !tocaRol(p, a.rol));
  const fila = p => `<div class="item reemp">
      <span class="avatar sm">${esc(iniciales(p.nombre))}</span>
      <div class="info"><b>${esc(p.nombre)}</b>
        ${oferta(p.id) ? '<small>🙋 Se ofreció para este día</small>' : ''}<small>${esc(INSTRUMENTOS[p.instrumento] || 'Sin instrumento')} · ${veces.get(p.id) || 0} vez${(veces.get(p.id) || 0) === 1 ? '' : 'es'} este mes${noDisp.has(p.id) ? ` · 🚫 ${esc(noDisp.get(p.id))}` : ''}</small></div>
      <button class="btn sm ${noDisp.has(p.id) ? '' : 'prim'}" data-reemp="${p.id}">Asignar</button>
    </div>`;
  body.innerHTML = `
    <p class="ayuda" style="margin-top:0"><b>${esc(nombreDe(a.perfil_id))}</b> no puede el ${esc(fmtFechaLarga(s.fecha))}${a.dirige ? ' (dirigía)' : ''}. Primero quienes están disponibles y han servido menos este mes.</p>
    <div class="seccion-t">${ICON_INSTR[a.rol] || '🎵'} ${esc(ROLES[a.rol] || a.rol)}</div>
    <div class="lista">${mismo.map(fila).join('') || '<p class="ayuda">Nadie más tiene este instrumento en su perfil.</p>'}</div>
    ${otros.length ? `<details class="mis-pasados"><summary>Otros integrantes (${otros.length})</summary><div class="lista">${otros.map(fila).join('')}</div></details>` : ''}`;
  body.onclick = async e => {
    const b = e.target.closest('[data-reemp]');
    if (!b) return;
    const p = st.perfiles.get(b.dataset.reemp);
    if (noDisp.has(p.id) && !confirm(`${p.nombre} marcó que no está disponible ese día. ¿Asignar igual?`)) return;
    if (oferta(p.id)) return void await ocupado(b, () => rpcCambio('resolver_oferta', { p_oferta: oferta(p.id).id, p_aceptar: true }, `${p.nombre} queda en el equipo ✅`));
    await ocupado(b, async () => {
      const fila = { setlist_id: s.id, perfil_id: p.id, rol: a.rol, estado: 'pendiente' };
      if (!st.faltaV4) fila.dirige = !!a.dirige;
      const { error } = await sb.from('asignaciones').insert(fila);
      if (error) return fallo(error, 'Reemplazo');
      cerrarModal(); toast(`Asignado a ${p.nombre}. Le llega el aviso para confirmar.`); rutear();
    });
  };
}

/** Link para suscribirse a "Mis días" desde el calendario del celular. */
async function modalCalendario() {
  const body = abrirModal('📅 Mis días en tu calendario', '<div class="spinner"></div>');
  const pintar = async (nuevo = false) => {
    const { data: token, error } = await sb.rpc('mi_token_calendario', { p_nuevo: nuevo });
    if (error) {
      body.innerHTML = `<p class="ayuda">${/mi_token_calendario|PGRST202/.test(error.message + error.code)
        ? (esAdmin() ? 'Falta ejecutar <b>supabase/010_reemplazos_calendario.sql</b> y publicar la función <b>calendario</b> en Supabase.' : 'El calendario aún no está activado. Avísale a un administrador.')
        : esc(error.message)}</p>`;
      return;
    }
    const https = `${SUPABASE_URL}/functions/v1/calendario?t=${token}`;
    const webcal = https.replace(/^https:/, 'webcal:');
    body.innerHTML = `
      <p class="ayuda" style="margin-top:0">${tieneAlabanza() && discRol() ? 'Tus días de servicio, ensayos y mentorías aparecen' : discRol() && !tieneAlabanza() ? 'Tus mentorías aparecen' : 'Tus días de servicio y ensayos aparecen'} en el calendario del celular y se actualizan solos (el calendario revisa cada pocas horas). Los que faltan confirmar salen con ⏳.</p>
      <div class="lista">
        <a class="btn blk prim" href="${esc(webcal)}">📱 iPhone, iPad o Mac</a>
        <a class="btn blk" href="https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal)}" target="_blank" rel="noopener">Google Calendar (Android)</a>
        <button class="btn blk" data-cal="copiar">📋 Copiar link (Outlook u otros)</button>
      </div>
      <p class="ayuda">En Android: abre el botón de Google en el navegador con tu cuenta de Google; después aparece en la app Calendario. Si no lo ves, activa el calendario «Mis días» en la lista de calendarios.</p>
      <p class="ayuda">Este link es personal: no lo compartas. Si se filtró, <button class="btn sm" data-cal="nuevo">🔄 Cambiar link</button> (el anterior deja de funcionar).</p>`;
    body.onclick = async e => {
      const b = e.target.closest('[data-cal]');
      if (!b) return;
      if (b.dataset.cal === 'copiar') {
        try { await navigator.clipboard.writeText(https); toast('Link copiado'); } catch { prompt('Copia este link:', https); }
      } else if (b.dataset.cal === 'nuevo' && confirm('¿Cambiar el link? Tendrás que suscribirte de nuevo en tu calendario.')) {
        body.innerHTML = '<div class="spinner"></div>'; await pintar(true); toast('Link nuevo listo');
      }
    };
  };
  pintar();
}

/** Deja un día listo para abrir sin internet: sus canciones, notas, tonos y partituras. */
async function guardarDiaOffline(s, items) {
  if (!navigator.onLine) return toast('Necesitas internet para guardar', true);
  const ids = [...new Set(items.map(i => i.cancion_id))];
  await Promise.all([
    conCache('dia:' + s.id, sb.from('setlists').select(selDia()).eq('id', s.id).maybeSingle()),
    conCache('items:' + s.id, sb.from('setlist_items').select(selItems()).eq('setlist_id', s.id).order('orden')),
  ]);
  let archivos = [];
  for (const id of ids) {
    const [, , , rp] = await Promise.all([
      conCache('cancion:' + id, sb.from('canciones').select('*').eq('id', id).maybeSingle()),
      conCache('notas:' + id, sb.from('notas_cancion').select('*').eq('cancion_id', id)),
      conCache('tonos:' + id, sb.from('tonos_cantante').select('*').eq('cancion_id', id)),
      conCache('partituras:' + id, sb.from('partituras').select('*').eq('cancion_id', id).order('created_at')),
    ]);
    archivos.push(...(rp.data || []).filter(p => p.tipo !== 'link' && p.instrumento === st.perfil.instrumento));
  }
  try {
    const cache = await caches.open('alabanza-archivos');
    for (const p of archivos) { if (!(await cache.match(p.url))) { const r = await fetch(p.url); if (r.ok) await cache.put(p.url, r); } }
  } catch {}
  toast(`Listo: ${ids.length} canciones${archivos.length ? ` y ${archivos.length} partitura${archivos.length > 1 ? 's' : ''}` : ''} disponibles sin internet`);
}

// ---------- chat por evento ----------
function htmlChat() {
  if (st.faltaV2) return '';
  if (st.faltaV4) return esAdmin()
    ? '<div class="card" style="border-color:var(--peligro);margin-top:16px">⚠️ Para activar el chat ejecuta <b>supabase/004_voz_dirige_chat.sql</b> en Supabase → SQL Editor.</div>' : '';
  return `<div class="seccion-t">💬 Chat del día</div>
    <div class="card chat">
      <div class="chat-tabs" id="chatTabs"></div>
      <div class="chat-nuevo-priv" id="chatNuevo" hidden></div>
      <div class="chat-lista" id="chatLista"><div class="chat-vacio">Cargando…</div></div>
      <p class="chat-solo-ver" id="chatSoloVer" hidden></p>
      <form class="chat-form" id="fChat">
        <div class="men-sug" id="menSug" hidden></div>
        <button type="button" class="btn-ico men-at" data-at aria-label="Mencionar a alguien">@</button>
        <textarea name="texto" maxlength="1000" rows="1" placeholder="Escribe… usa @ para mencionar" aria-label="Mensaje"></textarea>
        <div class="chat-grabando" id="chatGrab" hidden>
          <span class="grab-punto"></span><span class="grab-t" id="grabT">0:00</span><span class="grab-txt">Grabando…</span>
          <button type="button" class="btn sm" data-grab-cancelar>Cancelar</button>
        </div>
        <button type="button" class="btn-ico chat-mic" data-mic aria-label="Grabar nota de voz">🎤</button>
        <button class="btn prim" type="submit">Enviar</button>
      </form>
    </div>`;
}

async function iniciarChat(s, ctx) {
  const lista = $('#chatLista'), form = $('#fChat');
  if (!lista || !form) return;
  let msgs = [];
  // Conversaciones: 'g' = chat general del día; privado = "idA|idB" (ordenados)
  const tabs = $('#chatTabs'), nuevoPriv = $('#chatNuevo'), soloVer = $('#chatSoloVer');
  const par = (a, b) => [a, b].sort().join('|');
  const convDe = m => (m.para_id ? par(m.autor_id, m.para_id) : 'g');
  const otroDe = k => k.split('|').find(id => id !== st.uid);
  const esMia = k => k === 'g' || k.split('|').includes(st.uid);
  let activa = 'g';
  const abiertas = new Set();          // privados abiertos sin mensajes todavía
  const sinLeer = new Set();
  const etiqueta = k => k === 'g' ? '💬 General'
    : esMia(k) ? `🔒 ${esc(nombreCorto(otroDe(k)))}`
    : `👁 ${k.split('|').map(id => esc(nombreCorto(id))).join(' · ')}`;
  const pintarTabs = () => {
    const ultima = new Map();
    msgs.forEach(m => ultima.set(convDe(m), m.created_at));
    const privs = [...new Set([...ultima.keys(), ...abiertas])].filter(k => k !== 'g')
      .sort((a, b) => esMia(b) - esMia(a) || String(ultima.get(b) || '9').localeCompare(String(ultima.get(a) || '9')));
    tabs.innerHTML = ['g', ...privs].map(k => `<button type="button" class="chat-tab${k === activa ? ' activo' : ''}${k !== 'g' ? ' priv' : ''}" data-conv="${k}">${etiqueta(k)}${sinLeer.has(k) ? '<i class="punto"></i>' : ''}</button>`).join('')
      + '<button type="button" class="chat-tab mas" data-priv-nuevo aria-label="Nuevo mensaje privado">＋ Privado</button>';
    const mia = esMia(activa);
    form.hidden = !mia;
    soloVer.hidden = mia;
    if (!mia) soloVer.textContent = `Conversación privada entre ${activa.split('|').map(nombreDe).join(' y ')}. Como admin solo puedes leerla.`;
    form.querySelector('[data-at]').hidden = activa !== 'g';
    form.texto.placeholder = activa === 'g' ? 'Escribe… usa @ para mencionar' : `Mensaje privado para ${nombreCorto(otroDe(activa))}`;
  };
  const cambiarA = k => { activa = k; sinLeer.delete(k); nuevoPriv.hidden = true; pintarTabs(); pintar(); };
  const fmtMsg = iso => {
    const d = new Date(iso);
    return claveDia(d) === claveDia(new Date()) ? fmtHora(d) : `${fmtCorta(d)} ${fmtHora(d)}`;
  };
  const pintar = (bajar = true) => {
    const ver = msgs.filter(m => convDe(m) === activa);
    lista.innerHTML = ver.length ? ver.map(m => `
      <div class="chat-msg ${m.autor_id === st.uid ? 'mio' : ''}${m._nuevo ? ' nuevo' : ''}${m.autor_id !== st.uid && mencionaA(m.texto, s) ? ' me-nombra' : ''}" data-id="${m.id}">
        ${m.autor_id === st.uid ? '' : `<b>${esc(nombreDe(m.autor_id))}</b>`}
        ${m.audio_url
          ? `<div class="nota-voz"><audio controls preload="metadata" src="${esc(m.audio_url)}"></audio></div><p class="nota-pie">🎤 ${m.audio_seg ? esc(fmtDur(m.audio_seg)) : 'Nota de voz'}<small>${esc(fmtMsg(m.created_at))}</small>`
          : `<p>${textoConMenciones(m.texto, s)}<small>${esc(fmtMsg(m.created_at))}</small>`}${m.autor_id === st.uid || esAdmin()
          ? `<button class="x" data-msg="${m.id}" aria-label="Borrar mensaje">✕</button>` : ''}</p>
      </div>`).join('') : `<div class="chat-vacio">${activa === 'g' ? 'Sin mensajes. ¡Escribe el primero!' : `🔒 Solo ${esc(nombreCorto(otroDe(activa)))} y tú ven estos mensajes (y los admins).`}</div>`;
    if (bajar) lista.scrollTop = lista.scrollHeight;
    msgs.forEach(m => delete m._nuevo);
  };
  const r = await conCache('chat:' + s.id, sb.from('mensajes_evento').select('*').eq('setlist_id', s.id).order('created_at').limit(300));
  if (!ctx.vigente()) return;
  if (r.error) { lista.innerHTML = '<div class="chat-vacio">No se pudo cargar el chat.</div>'; return; }
  msgs = r.data || [];
  const irA = ctx.q.get('men');
  const msgIr = irA && msgs.find(m => m.id === irA);
  if (msgIr) activa = convDe(msgIr);
  pintarTabs();
  pintar();
  const objetivo = irA && lista.querySelector(`[data-id="${CSS.escape(irA)}"]`);
  if (objetivo) {
    lista.scrollTop = objetivo.offsetTop - 40;
    objetivo.classList.add('destello');
    setTimeout(() => window.scrollTo({ top: lista.getBoundingClientRect().top + scrollY - 140, behavior: 'smooth' }), 150);
  }
  marcarLeidas(s.id);

  const canal = sb.channel('chat-' + s.id)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'mensajes_evento', filter: `setlist_id=eq.${s.id}` }, ({ new: m }) => {
      if (!ctx.vigente() || msgs.some(x => x.id === m.id)) return;
      const abajo = lista.scrollHeight - lista.scrollTop - lista.clientHeight < 60;
      m._nuevo = true; msgs.push(m);
      if (convDe(m) !== activa) { if (m.autor_id !== st.uid) sinLeer.add(convDe(m)); delete m._nuevo; pintarTabs(); return; }
      pintarTabs(); pintar(abajo || m.autor_id === st.uid);
    })
    .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'mensajes_evento' }, ({ old }) => {
      if (!ctx.vigente() || !msgs.some(x => x.id === old.id)) return;
      msgs = msgs.filter(x => x.id !== old.id); pintar(false);
    })
    .subscribe();
  st.limpiar.push(() => sb.removeChannel(canal));

  // pestañas y "＋ Privado": elegir a alguien del equipo del día
  tabs.onclick = e => {
    const t = e.target.closest('[data-conv]');
    if (t) return cambiarA(t.dataset.conv);
    if (!e.target.closest('[data-priv-nuevo]')) return;
    if (!nuevoPriv.hidden) { nuevoPriv.hidden = true; return; }
    const ids = [...new Set((s.asignaciones || []).filter(a => a.perfil_id !== st.uid && a.estado !== 'rechazado').map(a => a.perfil_id))];
    const rolDe = id => (s.asignaciones || []).filter(a => a.perfil_id === id).map(a => `${ICON_INSTR[a.rol] || '🎵'} ${ROLES[a.rol] || a.rol}`).join(' + ');
    nuevoPriv.innerHTML = `<div class="ayuda" style="margin:0 0 6px">Mensaje privado con alguien que sirve este día:</div>
      ${ids.map(id => `<button type="button" class="chat-persona" data-con="${id}"><span class="avatar sm">${esc(iniciales(nombreDe(id)))}</span><span><b>${esc(nombreDe(id))}</b><small>${esc(rolDe(id))}</small></span></button>`).join('')
        || '<p class="ayuda" style="margin:0">Todavía no hay más personas asignadas a este día.</p>'}`;
    nuevoPriv.hidden = false;
  };
  nuevoPriv.onclick = e => {
    const b = e.target.closest('[data-con]');
    if (!b) return;
    const k = par(st.uid, b.dataset.con);
    abiertas.add(k); cambiarA(k); form.texto.focus();
  };

  lista.onclick = async e => {
    const b = e.target.closest('[data-msg]');
    if (!b || !confirm('¿Borrar este mensaje?')) return;
    const borrado = msgs.find(x => x.id === b.dataset.msg);
    const { error } = await sb.from('mensajes_evento').delete().eq('id', b.dataset.msg);
    if (error) return fallo(error, 'Chat');
    if (borrado?.audio_ruta) sb.storage.from('notas-voz').remove([borrado.audio_ruta]);
    msgs = msgs.filter(x => x.id !== b.dataset.msg); pintar(false);
  };
  const ta = form.texto;
  ta.oninput = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 120) + 'px'; };
  // ----- menciones: @ abre la lista de personas y grupos -----
  const sug = $('#menSug');
  const menMapa = new Map();   // "@Nombre" visible -> token "@[Nombre](id)"
  let opciones = [], sel = 0, ini = -1;
  const delDia = new Set((s.asignaciones || []).map(a => a.perfil_id));
  const limpioN = n => String(n || '').replace(/[[\]()@]/g, '').trim();
  const candidatos = q => {
    const nq = normalizar(q);
    const grupos = Object.entries(GRUPOS_MEN).map(([k, v]) => ({ vis: k, sub: v, token: `@[${k}](grupo)`, ico: '👥' }));
    const gente = aprobados().filter(p => p.id !== st.uid && limpioN(p.nombre))
      .sort((a, b) => delDia.has(b.id) - delDia.has(a.id) || a.nombre.localeCompare(b.nombre))
      .map(p => ({ vis: limpioN(p.nombre), sub: delDia.has(p.id) ? 'Sirve este día' : INSTRUMENTOS[p.instrumento] || '', token: `@[${limpioN(p.nombre)}](${p.id})`, ico: iniciales(p.nombre) }));
    return [...grupos, ...gente].filter(c => !nq || normalizar(c.vis).includes(nq)).slice(0, 7);
  };
  const cerrarSug = () => { sug.hidden = true; ini = -1; };
  const pintarSug = () => {
    sug.innerHTML = opciones.map((o, i) => `<button type="button" class="men-op ${i === sel ? 'activo' : ''}" data-op="${i}">
      <span class="avatar sm">${esc(o.ico)}</span><span><b>@${esc(o.vis)}</b><small>${esc(o.sub)}</small></span></button>`).join('');
    sug.hidden = !opciones.length;
  };
  const detectar = () => {
    const pos = ta.selectionStart, m = /(^|\s)@([^\s@]{0,24})$/.exec(ta.value.slice(0, pos));
    if (!m) return cerrarSug();
    ini = pos - m[2].length - 1;
    opciones = candidatos(m[2]); sel = 0; pintarSug();
  };
  const elegir = i => {
    const o = opciones[i];
    if (!o || ini < 0) return;
    const vis = '@' + o.vis + ' ';
    ta.value = ta.value.slice(0, ini) + vis + ta.value.slice(ta.selectionStart);
    menMapa.set('@' + o.vis, o.token);
    const c = ini + vis.length;
    cerrarSug(); ta.focus(); ta.setSelectionRange(c, c); ajustarAlto();
  };
  const conTokens = t => [...menMapa.keys()].sort((a, b) => b.length - a.length).reduce((acc, k) => acc.split(k).join(menMapa.get(k)), t);
  const ajustarAlto = ta.oninput;
  ta.oninput = () => { ajustarAlto(); detectar(); };
  ta.onblur = () => setTimeout(cerrarSug, 150);
  sug.onpointerdown = e => e.preventDefault();
  sug.onclick = e => { const b = e.target.closest('[data-op]'); if (b) elegir(+b.dataset.op); };
  form.querySelector('[data-at]').onclick = () => {
    const p = ta.selectionStart ?? ta.value.length;
    const pre = p && !/\s/.test(ta.value[p - 1]) ? ' @' : '@';
    ta.value = ta.value.slice(0, p) + pre + ta.value.slice(p);
    ta.focus(); const c = p + pre.length; ta.setSelectionRange(c, c); detectar();
  };
  ta.onkeydown = e => {
    if (!sug.hidden && opciones.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + opciones.length) % opciones.length; return pintarSug(); }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); return elegir(sel); }
      if (e.key === 'Escape') { e.preventDefault(); return cerrarSug(); }
    }
    if (e.key === 'Enter' && !e.shiftKey && !('ontouchstart' in window)) { e.preventDefault(); form.requestSubmit(); }
  };
  form.onsubmit = async e => {
    e.preventDefault();
    // con la grabación activa, el botón "Enviar" manda la nota de voz
    if (form.classList.contains('grabando')) return parar(true);
    const texto = conTokens(ta.value.trim());
    if (!texto) return;
    const btn = form.querySelector('[type=submit]');
    btn.disabled = true;
    const fila = { setlist_id: s.id, texto, autor_id: st.uid };
    if (activa !== 'g') fila.para_id = otroDe(activa);
    const { data, error } = await sb.from('mensajes_evento').insert(fila).select().single();
    btn.disabled = false;
    if (error) {
      if (fila.para_id && (error.code === 'PGRST204' || /para_id/.test(error.message || ''))) {
        return toast(esAdmin() ? 'Ejecuta supabase/011_chat_privado.sql en Supabase' : 'Los mensajes privados aún no están activados', true);
      }
      return fallo(error, 'Chat');
    }
    ta.value = ''; menMapa.clear(); ta.oninput();
    if (!msgs.some(x => x.id === data.id)) { msgs.push(data); pintarTabs(); pintar(); }
  };

  // ----- notas de voz: 🎤 empieza a grabar, "Enviar" la manda, "Cancelar" la descarta -----
  const mic = form.querySelector('[data-mic]'), grab = $('#chatGrab'), grabT = $('#grabT');
  const MAX_SEG = 180;
  let rec = null, flujo = null, trozos = [], inicio = 0, reloj = null, enviarAlParar = false;
  const tipoAudio = () => {
    if (typeof MediaRecorder === 'undefined') return null;
    return ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'].find(t => MediaRecorder.isTypeSupported?.(t)) || '';
  };
  if (tipoAudio() === null || !navigator.mediaDevices?.getUserMedia) mic.hidden = true;
  const modoGrabando = on => {
    grab.hidden = !on; ta.hidden = on; mic.hidden = on;
    form.querySelector('[data-at]').hidden = on || activa !== 'g';
    form.classList.toggle('grabando', on);
  };
  const soltar = () => {
    clearInterval(reloj); reloj = null;
    flujo?.getTracks().forEach(t => t.stop()); flujo = null;
    modoGrabando(false);
  };
  const parar = enviar => { enviarAlParar = enviar; if (rec && rec.state !== 'inactive') rec.stop(); else soltar(); };
  st.limpiar.push(() => { enviarAlParar = false; if (rec && rec.state !== 'inactive') rec.stop(); soltar(); });
  mic.onclick = async () => {
    if (rec && rec.state === 'recording') return;
    try {
      flujo = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (err) {
      return toast(err?.name === 'NotAllowedError' ? 'Permite el micrófono para grabar notas de voz' : 'No se pudo usar el micrófono', true);
    }
    const tipo = tipoAudio();
    try { rec = tipo ? new MediaRecorder(flujo, { mimeType: tipo }) : new MediaRecorder(flujo); }
    catch { soltar(); return toast('Este teléfono no permite grabar audio aquí', true); }
    trozos = []; enviarAlParar = false;
    rec.ondataavailable = ev => { if (ev.data?.size) trozos.push(ev.data); };
    rec.onstop = () => {
      const seg = Math.max(1, Math.round((Date.now() - inicio) / 1000));
      const blob = new Blob(trozos, { type: (rec.mimeType || tipo || 'audio/webm').split(';')[0] });
      soltar();
      if (enviarAlParar && blob.size > 800) enviarNota(blob, seg);
    };
    rec.start(1000);
    inicio = Date.now();
    grabT.textContent = '0:00';
    reloj = setInterval(() => {
      const seg = Math.floor((Date.now() - inicio) / 1000);
      grabT.textContent = fmtDur(seg);
      if (seg >= MAX_SEG) { toast('Máximo 3 minutos por nota'); parar(true); }
    }, 250);
    modoGrabando(true);
  };
  grab.querySelector('[data-grab-cancelar]').onclick = () => parar(false);
  async function enviarNota(blob, seg) {
    const btn = form.querySelector('[type=submit]');
    btn.disabled = true; mic.disabled = true;
    const tipo = blob.type || 'audio/webm';
    const ext = /mp4|m4a|aac/.test(tipo) ? 'm4a' : /ogg/.test(tipo) ? 'ogg' : /mpeg/.test(tipo) ? 'mp3' : 'webm';
    const ruta = `${st.uid}/${s.id}/${(crypto.randomUUID?.() || Date.now() + '-' + Math.random().toString(36).slice(2))}.${ext}`;
    toast('Enviando nota de voz…');
    try {
      const { error: eUp } = await sb.storage.from('notas-voz').upload(ruta, blob, { contentType: tipo });
      if (eUp) {
        if (/bucket|not found/i.test(eUp.message || '')) return toast(esAdmin() ? 'Ejecuta supabase/014_notas_voz.sql en Supabase' : 'Las notas de voz aún no están activadas', true);
        return fallo(eUp, 'Nota de voz');
      }
      const fila = { setlist_id: s.id, autor_id: st.uid, texto: '🎤 Nota de voz', audio_ruta: ruta, audio_seg: Math.min(seg, 600),
        audio_url: sb.storage.from('notas-voz').getPublicUrl(ruta).data.publicUrl };
      if (activa !== 'g') fila.para_id = otroDe(activa);
      const { data, error } = await sb.from('mensajes_evento').insert(fila).select().single();
      if (error) {
        sb.storage.from('notas-voz').remove([ruta]);
        if (error.code === 'PGRST204' || /audio_/.test(error.message || '')) return toast(esAdmin() ? 'Ejecuta supabase/014_notas_voz.sql en Supabase' : 'Las notas de voz aún no están activadas', true);
        return fallo(error, 'Chat');
      }
      if (ctx.vigente() && !msgs.some(x => x.id === data.id)) { msgs.push(data); pintarTabs(); pintar(); }
    } finally { btn.disabled = false; mic.disabled = false; }
  }
}

function modalPublicarDia(s) {
  const body = abrirModal('Publicar en el muro', `
    <form id="fPub">
      <p class="ayuda" style="margin-top:0">Se publica el resumen de <b>${esc(s.titulo)}</b>: fecha, ensayo, equipo y canciones. Si después cambias algo, la publicación se actualiza sola.</p>
      <label>Mensaje (opcional)</label>
      <textarea name="contenido" maxlength="1000" placeholder="Ej: ¡Bendiciones equipo! Repasen las canciones 🙌"></textarea>
      <label class="check"><input type="checkbox" name="fijada" checked> 📌 Fijar arriba del muro</label>
      <button class="btn prim blk" type="submit">Publicar</button>
    </form>`);
  const form = $('#fPub', body);
  form.onsubmit = e => {
    e.preventDefault();
    ocupado(form.querySelector('[type=submit]'), async () => {
      const f = Object.fromEntries(new FormData(form));
      const { error } = await sb.from('publicaciones').insert({
        tipo: 'programa', titulo: s.titulo, contenido: f.contenido.trim() || null, setlist_id: s.id, fijada: !!f.fijada, autor_id: st.uid,
      });
      if (error) return fallo(error, 'Publicar');
      cerrarModal(); toast('Publicado en el muro'); location.hash = '#/muro';
    });
  };
}

// ---------------------------------------------------------------------
// Las voces validan y cambian SUS canciones, y piden canciones nuevas (026)
// ---------------------------------------------------------------------
/** Quién ya validó y, para la voz del día, su botón. */
function tarjetaValidar(s, items, validado, puedo) {
  const voces = [...new Set((s.asignaciones || []).filter(a => a.rol === 'voz' && a.estado !== 'rechazado').map(a => a.perfil_id))]
    .filter(id => items.some(i => i.cantante_id === id));
  if (!voces.length) return '';
  const yo = puedo && voces.includes(st.uid);
  return `<div class="card validar-rep"><div class="validar-quien">${voces.map(id =>
    `<span>${validado.has(id) ? '✅' : '⏳'} ${esc(nombreCorto(id))}<small>${validado.has(id) ? 'validó' : 'por validar'}</small></span>`).join('')}</div>
    ${yo ? `<p class="ayuda">${validado.has(st.uid) ? 'Ya validaste tus canciones. Todavía puedes cambiarlas hasta el día anterior.' : 'Revisa las canciones que cantas tú. Puedes cambiarlas hasta el día anterior.'}</p>
    <div class="fila">${validado.has(st.uid) ? '' : '<button class="btn prim" data-acc="validar-rep">✅ Está bien así</button>'}
      <button class="btn" data-acc="pet-nueva">➕ Pedir canción nueva</button></div>` : ''}</div>`;
}

/** Peticiones: las mías (pendiente o no aprobada) y, para los administradores, las que faltan por revisar. */
function tarjetaPeticiones(ps) {
  const ultima = new Map(ps.filter(p => p.autor_id === st.uid).map(p => [p.item_id, p]));
  const mias = [...ultima.values()].filter(p => ['pendiente', 'rechazada'].includes(p.estado));
  const porRevisar = esAdmin() ? ps.filter(p => p.estado === 'pendiente') : [];
  const linea = (p, extra, botones) => `<div class="cambio-fila"><div class="info"><b>${esc(p.titulo)}${p.artista ? ` · ${esc(p.artista)}` : ''}</b>${extra}</div>
    <div class="fila"><a class="btn sm" href="${esc(p.youtube)}" target="_blank" rel="noopener">▶ YouTube</a>${botones}</div></div>`;
  return (porRevisar.length ? `<div class="card confirmar"><div class="cambio-t">🎵 Canciones nuevas por aprobar</div>${porRevisar.map(p =>
      linea(p, `<small>La pide ${esc(nombreDe(p.autor_id))}${p.nota ? ` · ${esc(p.nota)}` : ''}</small>`, `<button class="btn sm prim" data-acc="pet-revisar" data-id="${p.id}">Revisar</button>`)).join('')}</div>` : '')
    + (mias.length && !esAdmin() ? `<div class="card confirmar"><div class="cambio-t">🎵 Canciones que pediste</div>${mias.map(p => (p.estado === 'pendiente'
      ? linea(p, '<small>⏳ Un administrador la está revisando</small>', `<button class="btn sm" data-acc="pet-cancelar" data-id="${p.id}">Retirar</button>`)
      : linea(p, `<small>No se aprobó${p.comentario ? `: “${esc(p.comentario)}”` : '.'}</small>`, ''))).join('')}</div>` : '');
}

/** Una voz cambia una canción suya: otra canción, tono o nota. Vale de una vez. */
async function modalCambiarMia(s, items, it) {
  const [hist, rc, rt] = await Promise.all([
    cargarHistorial(),
    sb.from('canciones').select(st.faltaV6 ? 'id, titulo, artista, tono_original, letra' : 'id, titulo, artista, tono_original, ritmo, letra').order('titulo'),
    sb.from('tonos_cantante').select('cancion_id, tono').eq('cantante_id', st.uid),
  ]);
  if (rc.error || rt.error) return fallo(rc.error || rt.error, 'Canciones');
  const mio = new Map(rt.data.map(t => [t.cancion_id, t.tono]));
  const body = abrirModal('Cambiar mi canción', `<form id="fMia">
      <label>Canción</label><div id="bcMia">${htmlBuscadorCanciones()}</div><div id="usoMia"></div>
      <button type="button" class="btn sm" id="bPedir">➕ ¿No está? Pedir canción nueva</button>
      <label>Tono</label><select name="tono">${opcionesTono(it.tono || '', TODOS_LOS_TONOS, 'Original')}</select>
      <p class="ayuda" id="ayudaMia"></p>
      <label>Nota (opcional)</label><input name="notas" maxlength="200" value="${esc(it.notas)}" placeholder="Ej: solo coro, versión corta">
      <label class="check"><input type="checkbox" name="recordar" checked> Guardar este tono como mío</label>
      <button class="btn prim blk" type="submit">Guardar</button></form>`);
  const form = $('#fMia', body);
  const enDia = new Set(items.filter(x => x.id !== it.id).map(x => x.cancion_id));
  let antes = it.cancion_id;
  const elegir = () => {
    const c = rc.data.find(x => x.id === form.cancion_id.value);
    if (c && c.id !== antes) { form.tono.value = mio.get(c.id) || c.tono_original || ''; antes = c.id; }
    $('#ayudaMia', body).textContent = c ? `Original: ${tonoTxt(c.tono_original)}${mio.get(c.id) ? ` · Tú la cantas en ${tonoTxt(mio.get(c.id))}` : ''}` : '';
    const h = c && hist.get(c.id);
    $('#usoMia', body).innerHTML = h && c.id !== it.cancion_id && frescura(h) === 'reciente' ? `<div class="uso-box reciente">🕒 Se cantó hace poco: ${esc(txtUltima(h.ultima_vez).toLowerCase())}</div>` : '';
  };
  iniciarBuscadorCanciones($('#bcMia', body), rc.data, {
    valor: it.cancion_id,
    etiqueta: c => [enDia.has(c.id) ? '✔️ ya está en este día' : '', hist.has(c.id) ? txtUltima(hist.get(c.id).ultima_vez).toLowerCase() : ''].filter(Boolean).join(' · '),
    alElegir: elegir,
  });
  elegir();
  $('#bPedir', body).onclick = () => { cerrarModal(); modalPedirCancion(s, [it]); };
  form.onsubmit = e => {
    e.preventDefault();
    ocupado(form.querySelector('[type=submit]'), async () => {
      const cancion_id = form.cancion_id.value, tono = form.tono.value;
      if (!cancion_id) return toast('Busca y elige una canción', true);
      if (enDia.has(cancion_id)) return toast('Esa canción ya está en este día', true);
      const { error } = await sb.rpc('voz_cambiar_item', { p_item: it.id, p: { cancion_id, tono, notas: form.notas.value.trim() } });
      if (error) return fallo(error, 'Repertorio');
      if (form.recordar.checked && tono) {
        const { error: e2 } = await sb.from('tonos_cantante').upsert({ cancion_id, cantante_id: st.uid, tono }, { onConflict: 'cancion_id,cantante_id' });
        if (e2) fallo(e2, 'Tono');
      }
      cerrarModal(); toast('Canción cambiada'); rutear();
    });
  };
}

/** Pedir una canción que no está en la app, con su enlace de YouTube, en lugar de una mía. */
function modalPedirCancion(s, mias) {
  if (!mias.length) return toast('No tienes canciones que cambiar este día', true);
  const body = abrirModal('➕ Pedir canción nueva', `<form id="fPet">
      <p class="ayuda" style="margin-top:0">Un administrador la revisa. Si la aprueba, reemplaza la que elijas; mientras tanto sigue la actual.</p>
      ${mias.length > 1 ? `<label for="pItem">¿Cuál reemplaza?</label><select id="pItem" name="item">${mias.map(i => `<option value="${i.id}">${esc(i.cancion.titulo)}</option>`).join('')}</select>`
        : `<p class="ayuda">Reemplaza: <b>${esc(mias[0].cancion.titulo)}</b></p>`}
      <label for="pTit">Título</label><input id="pTit" name="titulo" required minlength="2" maxlength="150">
      <label for="pArt">Artista (opcional)</label><input id="pArt" name="artista" maxlength="120">
      <label for="pYt">Enlace de YouTube</label><input id="pYt" name="youtube" required inputmode="url" placeholder="https://youtu.be/…">
      <label for="pNota">Comentario (opcional)</label><textarea id="pNota" name="nota" maxlength="300" placeholder="Ej: tono, versión o por qué la propones"></textarea>
      <button class="btn prim blk" type="submit">Enviar a los administradores</button></form>`);
  const f = $('#fPet', body);
  f.onsubmit = e => {
    e.preventDefault();
    const yt = enlaceYoutube(f.youtube.value);
    if (!yt) { f.youtube.focus(); return toast('Pega un enlace de YouTube, por ejemplo https://youtu.be/…', true); }
    ocupado(f.querySelector('[type=submit]'), async () => {
      const { error } = await sb.rpc('pedir_cancion', { p_item: f.item?.value || mias[0].id, p_titulo: f.titulo.value.trim(),
        p_artista: f.artista.value.trim() || null, p_youtube: yt, p_nota: f.nota.value.trim() || null });
      if (error) return fallo(error, 'Petición');
      cerrarModal(); toast('Enviada a los administradores 🎵'); rutear();
    });
  };
}

/** El administrador ve el video y aprueba o no. Si ya hay una con ese título, puede usarla. */
async function modalResolverPeticion(p) {
  if (!p) return;
  const { data, error } = await sb.from('canciones').select('id, titulo, artista');
  if (error) return fallo(error, 'Canciones');
  const norm = t => (t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const iguales = data.filter(c => norm(c.titulo) === norm(p.titulo));
  const body = abrirModal('🎵 Revisar canción nueva', `<form id="fRPet">
      <p style="margin:0 0 4px"><b>${esc(p.titulo)}</b>${p.artista ? ` · ${esc(p.artista)}` : ''}</p>
      <p class="ayuda">La pide ${esc(nombreDe(p.autor_id))}${p.nota ? `: “${esc(p.nota)}”` : ''}</p>
      ${embedVideo(p.youtube)}
      ${iguales.length ? `<label>Ya hay una con ese título</label>${iguales.map((c, i) => `<label class="cambio-cand"><input type="radio" name="usar" value="${c.id}" ${i ? '' : 'checked'}>
        <span class="info"><b>Usar “${esc(c.titulo)}”</b><small>${esc(c.artista || 'Sin artista')}</small></span></label>`).join('')}
        <label class="cambio-cand"><input type="radio" name="usar" value=""><span class="info"><b>Crear otra</b><small>Es una canción distinta</small></span></label>`
        : '<p class="ayuda">Al aprobar se crea en Canciones con este video. Después agrégale la letra y los acordes.</p>'}
      <label for="rCom">Comentario (opcional)</label><textarea id="rCom" name="comentario" maxlength="300" placeholder="Le llega a ${esc(nombreDe(p.autor_id))}"></textarea>
      <div class="fila" style="margin-top:12px"><button type="button" class="btn peligro" data-v="0">No aprobar</button>
        <button type="button" class="btn prim" data-v="1">Aprobar</button></div></form>`);
  const f = $('#fRPet', body);
  f.onsubmit = e => e.preventDefault();
  f.querySelectorAll('[data-v]').forEach(b => (b.onclick = () => ocupado(b, async () => {
    const si = b.dataset.v === '1';
    const { error: er } = await sb.rpc('resolver_peticion', { p_id: p.id, p_aprobar: si, p_comentario: f.comentario.value.trim() || null,
      p_cancion: si ? f.querySelector('[name=usar]:checked')?.value || null : null });
    if (er) return fallo(er, 'Petición');
    cerrarModal(); toast(si ? 'Canción aprobada ✅' : 'No aprobada. Le avisamos.'); rutear();
  })));
}

async function modalItem(s, items, it) {
  const hist = await cargarHistorial();
  const [rc, rt] = await Promise.all([
    sb.from('canciones').select(st.faltaV6 ? 'id, titulo, artista, tono_original, letra' : 'id, titulo, artista, tono_original, ritmo, letra').order('titulo'),
    sb.from('tonos_cantante').select('cancion_id, cantante_id, tono'),
  ]);
  if (rc.error || rt.error) return fallo(rc.error || rt.error, 'Canciones');
  const canciones = rc.data;
  if (!canciones.length) return toast('Primero crea canciones en la pestaña Canciones', true);
  // Bloques de las actividades de este día (si las hay)
  const { data: acts } = await sb.from('actividades').select('titulo, bloques:actividad_bloques(id, titulo, hora, orden)').eq('setlist_id', s.id);
  const bloquesDia = (acts || []).flatMap(a => [...a.bloques].sort((x, y) => x.orden - y.orden).map(b => ({ ...b, act: a.titulo })));
  const tonoGuardado = (cid, pid) => rt.data.find(t => t.cancion_id === cid && t.cantante_id === pid)?.tono;
  // Cantantes del día primero
  const delDia = new Set((s.asignaciones || []).filter(a => ROLES_CANTO.includes(a.rol)).map(a => a.perfil_id));
  const lista = cantantes().sort((a, b) => delDia.has(b.id) - delDia.has(a.id));
  const body = abrirModal(it ? 'Editar canción del repertorio' : 'Agregar canción', `
    <form id="fItem">
      <label>Canción</label>
      <div id="bcItem">${htmlBuscadorCanciones()}</div>
      <div id="usoCancion"></div>
      <div class="fila">
        <div><label>Cantante</label><select name="cantante_id"><option value="">Sin asignar</option>${lista.map(p =>
          `<option value="${p.id}" ${p.id === it?.cantante_id ? 'selected' : ''}>${delDia.has(p.id) ? '★ ' : ''}${esc(p.nombre)}</option>`).join('')}</select></div>
        <div><label>Tono</label><select name="tono">${opcionesTono(it?.tono || '', TODOS_LOS_TONOS, 'Original')}</select></div>
      </div>
      <p class="ayuda" id="ayudaTono"></p>
      ${st.faltaV6 ? '' : `<label>Ritmo en este día</label><select name="ritmo"><option value="">Según la canción</option>${Object.entries(RITMOS).map(([k, v]) =>
        `<option value="${k}" ${it?.ritmo === k ? 'selected' : ''}>${v}</option>`).join('')}</select>`}
      <label>Nota (opcional)</label><input name="notas" maxlength="200" value="${esc(it?.notas)}" placeholder="Ej: solo coro, versión corta">
      ${bloquesDia.length ? `<label>Bloque de la actividad</label><select name="bloque_id"><option value="">Sin bloque</option>${bloquesDia.map(b =>
        `<option value="${b.id}" ${b.id === it?.bloque_id ? 'selected' : ''}>${b.hora ? esc(b.hora) + ' · ' : ''}${esc(b.titulo)}${acts.length > 1 ? ` (${esc(b.act)})` : ''}</option>`).join('')}</select>` : ''}
      <label class="check"><input type="checkbox" name="recordar" checked> Guardar este tono para el cantante</label>
      ${st.faltaV24 ? '' : `<label class="check"><input type="checkbox" name="backup" ${it?.backup ? 'checked' : ''}> Backup (canción de reserva, va al final)</label>`}
      <button class="btn prim blk" type="submit">${it ? 'Guardar' : 'Agregar'}</button>
      ${it ? `<button class="btn peligro blk" type="button" id="bQuitar">Quitar del repertorio</button>` : ''}
    </form>`);
  const form = $('#fItem', body);
  const sugerir = () => {
    const c = canciones.find(x => x.id === form.cancion_id.value);
    const guardado = tonoGuardado(form.cancion_id.value, form.cantante_id.value);
    if (guardado) form.tono.value = guardado;
    else if (c?.tono_original && !it) form.tono.value = c.tono_original;
    $('#ayudaTono', body).textContent = c
      ? `Original: ${tonoTxt(c.tono_original)}${guardado ? ` · ${nombreDe(form.cantante_id.value)} la canta en ${tonoTxt(guardado)}` : ''}`
      : '';
    const uso = $('#usoCancion', body);
    if (uso) {
      const h = hist.get(form.cancion_id.value);
      uso.innerHTML = !c || !hist.size ? '' : h
        ? `<div class="uso-box ${frescura(h)}">🕒 <b>${esc(txtUltima(h.ultima_vez))}</b> · ${h.veces_90d} ${h.veces_90d === 1 ? 'vez' : 'veces'} en 3 meses · ${h.veces_total} en total${frescura(h) === 'reciente' ? '<br><small>Se cantó hace poco</small>' : ''}</div>`
        : '<div class="uso-box nueva">✨ Primera vez en el repertorio</div>';
    }
    const optR = form.ritmo?.querySelector('option[value=""]');
    if (optR) optR.textContent = `Según la canción${c?.ritmo ? ` (${RITMOS[c.ritmo]})` : ' (sin definir)'}`;
  };
  const yaEnDia = new Set(items.filter(x => x.id !== it?.id).map(x => x.cancion_id));
  iniciarBuscadorCanciones($('#bcItem', body), canciones, {
    valor: it?.cancion_id || '',
    etiqueta: c => [yaEnDia.has(c.id) ? '✔️ ya está en este día' : '', hist.size ? (hist.has(c.id) ? txtUltima(hist.get(c.id).ultima_vez).toLowerCase() : 'nueva') : ''].filter(Boolean).join(' · '),
    alElegir: sugerir,
  });
  form.cantante_id.onchange = sugerir;
  if (!it) {
    // Por defecto, el cantante que dirige ese día (o la única voz asignada)
    const voces = (s.asignaciones || []).filter(a => a.rol === 'voz' && a.estado !== 'rechazado');
    const pre = voces.find(a => a.dirige) || (voces.length === 1 ? voces[0] : null);
    if (pre && form.cantante_id.querySelector(`option[value="${pre.perfil_id}"]`)) form.cantante_id.value = pre.perfil_id;
    sugerir();
  }

  form.onsubmit = e => {
    e.preventDefault();
    ocupado(form.querySelector('[type=submit]'), async () => {
      const f = Object.fromEntries(new FormData(form));
      if (!f.cancion_id) return toast('Busca y elige una canción', true);
      const can = canciones.find(x => x.id === f.cancion_id);
      const datos = { cancion_id: f.cancion_id, cantante_id: f.cantante_id || null, tono: f.tono || null, notas: f.notas.trim() || null,
        ...(st.faltaV6 ? {} : { ritmo: f.ritmo && f.ritmo !== can?.ritmo ? f.ritmo : null }),
        ...(bloquesDia.length ? { bloque_id: f.bloque_id || null } : {}),
        ...(st.faltaV24 ? {} : { backup: !!f.backup }) };
      const { data: guardado, error } = it
        ? await sb.from('setlist_items').update(datos).eq('id', it.id).select('id')
        : await sb.from('setlist_items').insert({ ...datos, setlist_id: s.id, orden: items.length ? Math.max(...items.map(x => x.orden)) + 1 : 0 }).select('id');
      if (error && /bloque_id/.test(error.message || '')) return toast('Falta activar las canciones en bloques: ejecuta supabase/021_programa_actividades.sql en Supabase', true);
      if (error) return fallo(error, 'Repertorio');
      // Los backup van siempre al final: si es nueva o cambió de grupo, renumerar el orden
      if (!st.faltaV24 && (!it || !!it.backup !== datos.backup)) {
        const id = it?.id || guardado?.[0]?.id;
        const resto = items.filter(x => x.id !== id);
        const normales = resto.filter(x => !x.backup), reserva = resto.filter(x => x.backup);
        const yo = { id, backup: datos.backup };
        const final = datos.backup ? [...normales, ...reserva, yo] : [...normales, yo, ...reserva];
        const rs = id ? await Promise.all(final.map((x, k) => ({ x, k })).filter(({ x, k }) => x.id === id ? (!it || it.orden !== k) : x.orden !== k)
          .map(({ x, k }) => sb.from('setlist_items').update({ orden: k }).eq('id', x.id))) : [];
        const er = rs.find(r => r.error);
        if (er) fallo(er.error, 'Orden');
      }
      if (f.recordar && datos.cantante_id && datos.tono) {
        const { error: e2 } = await sb.from('tonos_cantante')
          .upsert({ cancion_id: datos.cancion_id, cantante_id: datos.cantante_id, tono: datos.tono }, { onConflict: 'cancion_id,cantante_id' });
        if (e2) fallo(e2, 'Tono');
      }
      cerrarModal(); toast(it ? 'Actualizado' : 'Canción agregada'); rutear();
    });
  };
  const bq = $('#bQuitar', body);
  if (bq) bq.onclick = async () => {
    if (!confirm('¿Quitar esta canción del repertorio del día? (Sigue en el módulo Canciones.)')) return;
    const { error } = await sb.from('setlist_items').delete().eq('id', it.id);
    if (error) return fallo(error, 'Repertorio');
    cerrarModal(); toast('Quitada del repertorio'); rutear();
  };
}

async function compartirDia(s, items) {
  const t = tipoDe(s);
  const asig = (s.asignaciones || []).filter(a => a.estado !== 'rechazado');
  const porRol = roles => gruposRol(asig, roles).map(([et, as]) => `• ${et}: ${as.map(a => nombreDe(a.perfil_id)).join(', ')}`);
  const canto = porRol(ROLES_CANTO), instr = porRol(Object.keys(ROLES).filter(r => !ROLES_CANTO.includes(r)));
  const txt = [
    `${t.emoji} *${s.titulo}*`,
    `📅 ${fmtFechaLarga(s.fecha)} · ${fmtHora(s.fecha)}`,
    s.ensayo_fecha ? `🎹 Ensayo: ${fmtFechaLarga(s.ensayo_fecha)} · ${fmtHora(s.ensayo_fecha)}` : null,
    s.lugar ? `📍 ${s.lugar}` : null,
    canto.length ? `\n🎤 *Cantores*\n${canto.join('\n')}` : null,
    instr.length ? `\n🎸 *Instrumentistas*\n${instr.join('\n')}` : null,
    items.length ? `\n🎵 *Canciones*\n${items.map((it, i) => {
      const ic = ICON_RITMO[ritmoDe(it)] ? ICON_RITMO[ritmoDe(it)] + ' ' : '';
      return `${i + 1}. ${ic}${it.cancion.titulo} — ${tonoTxt(it.tono || it.cancion.tono_original)}${it.cantante_id ? ` (${nombreDe(it.cantante_id)})` : ''}`;
    }).join('\n')}` : null,
    s.notas ? `\n📝 ${s.notas}` : null,
    `\n${baseUrl()}#/dia/${s.id}`,
  ].filter(x => x !== null).join('\n');
  if (navigator.share) {
    try { await navigator.share({ text: txt }); } catch {}
  } else {
    window.open('https://wa.me/?text=' + encodeURIComponent(txt), '_blank', 'noopener');
  }
}

// =====================================================================
// EQUIPO
// =====================================================================
// =====================================================================
// ACTIVIDADES (bloques con comentarios)
// =====================================================================
const faltaActividades = error => error && (error.code === '42P01' || error.code === 'PGRST205' || /actividad|bloque/i.test(error.message || ''));
const avisoActividades = () => `<div class="card"><b>⚠️ Falta activar Actividades</b><p class="ayuda" style="margin-bottom:0">${esAdmin()
  ? 'Ejecuta <b>supabase/020_actividades_medleys.sql</b> en Supabase → SQL Editor y vuelve a abrir esta pestaña.'
  : 'Un administrador debe activarlas. Avísale.'}</p></div>`;
const fechaAct = a => a.fecha || (a.setlist?.fecha ? claveDia(new Date(a.setlist.fecha)) : null);
const fmtFechaAct = k => new Date(k + 'T12:00').toLocaleDateString('es-PA', { weekday: 'short', day: 'numeric', month: 'short' }).replace(/\./g, '');

async function vistaActividades(ctx) {
  cargando('Actividades');
  const { data, error } = await sb.from('actividades')
    .select('*, setlist:setlists(id, titulo, fecha), bloques:actividad_bloques(id)')
    .order('fecha', { ascending: true, nullsFirst: false });
  if (!ctx.vigente()) return;
  if (faltaActividades(error)) { app.innerHTML = encabezado('Actividades') + avisoActividades(); return; }
  if (error) return fallo(error, 'Actividades');
  const hoy = claveDia(new Date());
  const lista = data.map(a => ({ ...a, f: fechaAct(a) })).sort((x, y) => (x.f || '9999').localeCompare(y.f || '9999'));
  const prox = lista.filter(a => !a.f || a.f >= hoy), pasadas = lista.filter(a => a.f && a.f < hoy).reverse();
  const fila = a => `<a class="item" href="#/actividad/${a.id}">
      ${a.f ? `<div class="fecha-box"><small>${esc(new Date(a.f + 'T12:00').toLocaleDateString('es-PA', { month: 'short' }).replace('.', ''))}</small><b>${new Date(a.f + 'T12:00').getDate()}</b></div>` : '<div class="fecha-box"><small>sin</small><b>📋</b></div>'}
      <div class="info"><b>${esc(a.titulo)}</b><small>${a.bloques.length} ${a.bloques.length === 1 ? 'bloque' : 'bloques'}${a.setlist ? ' · 📅 ' + esc(a.setlist.titulo) : ''}</small></div>
      <span aria-hidden="true">›</span></a>`;
  app.innerHTML = encabezado('Actividades', { sub: 'Bloques por actividad, con comentarios' }) + `
    ${prox.length ? `<div class="lista">${prox.map(fila).join('')}</div>` : `<div class="vacio"><span class="grande">📋</span>No hay actividades próximas.${esAdmin() ? '<br>Toca <b>+</b> para crear la primera: un servicio especial, un retiro o un ensayo general, dividido en bloques.' : ''}</div>`}
    ${pasadas.length ? `<details class="card"><summary>Actividades pasadas (${pasadas.length})</summary><div class="lista" style="margin-top:8px">${pasadas.map(fila).join('')}</div></details>` : ''}
    ${esAdmin() ? '<button class="fab" data-acc="nueva" aria-label="Nueva actividad">+</button>' : ''}`;
  app.onclick = e => { if (e.target.closest('[data-acc=nueva]')) modalActividad(null); };
}

// ---------- programa de una actividad ----------
const COLORES_BLOQUE = ['#5B8DEF', '#9B7BEA', '#3BB58A', '#E0B458', '#E56B6B', '#4FB6D8'];
const ROMANOS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
/** "7:00 p. m." · "19:30" · "8:12" → minutos desde las 0:00 (sin a. m./p. m. se toma tal cual). */
function minutosDe(txt) {
  const m = /(\d{1,2})(?:[:.](\d{2}))?\s*(a\.?\s*m\.?|p\.?\s*m\.?)?/i.exec(String(txt || ''));
  if (!m) return null;
  let h = +m[1];
  const mi = +(m[2] || 0);
  if (h > 23 || mi > 59) return null;
  const ap = (m[3] || '').toLowerCase();
  if (ap.startsWith('p') && h < 12) h += 12;
  if (ap.startsWith('a') && h === 12) h = 0;
  return h * 60 + mi;
}
const hhmm = min => `${((Math.floor(min / 60) % 24 + 11) % 12) + 1}:${String(min % 60).padStart(2, '0')}`;
/** Barra de tiempo a escala con los bloques que tienen hora de inicio y de fin. */
function htmlLineaTiempo(bloques) {
  const tramos = [];
  let prev = null;
  bloques.forEach((b, i) => {
    let ini = minutosDe(b.hora), fin = minutosDe(b.hora_fin);
    if (ini == null || fin == null) return;
    while (prev != null && ini < prev - 30) ini += 720;   // "8:12" después de "7:00 p. m."
    while (fin <= ini) fin += 720;
    tramos.push({ b, i, ini, fin });
    prev = fin;
  });
  if (!tramos.length) return '';
  const t0 = tramos[0].ini, t1 = Math.max(...tramos.map(t => t.fin)), tot = t1 - t0;
  if (tot <= 0 || tot > 24 * 60) return '';
  const pos = v => (100 * (v - t0) / tot).toFixed(2), ancho = t => (100 * (t.fin - t.ini) / tot).toFixed(2);
  const horas = [];
  for (let h = Math.ceil(t0 / 60) * 60; h < t1; h += 60) if (h - t0 > 25 && t1 - h > 25) horas.push(h);
  return `<div class="linea-t" aria-hidden="true">
    <div class="lt-nombres">${tramos.map(t => `<span style="left:${pos(t.ini)}%;width:${ancho(t)}%">${esc(t.b.etiqueta || t.b.titulo)}</span>`).join('')}</div>
    <div class="lt-barra">${tramos.map(t => `<i style="left:${pos(t.ini)}%;width:${ancho(t)}%;background:${COLORES_BLOQUE[t.i % COLORES_BLOQUE.length]}"></i>`).join('')}</div>
    <div class="lt-horas">${[t0, ...horas, t1].map((h, k, arr) => `<span class="${k === 0 ? 'ini' : k === arr.length - 1 ? 'fin' : ''}" style="left:${pos(h)}%">${hhmm(h)}</span>`).join('')}</div>
  </div>`;
}
const fmtFechaActLarga = k => new Date(k + 'T12:00').toLocaleDateString('es-PA', { weekday: 'long', day: 'numeric', month: 'long' });
const faltaPrograma = error => error && /bloque_momentos|lema|hora_inicio|hora_cierre|hora_limite|etiqueta|hora_fin|citas|bloque_id/.test(error.message || '');
const avisoPrograma = 'Falta activar el programa por bloques: ejecuta supabase/021_programa_actividades.sql en Supabase';

async function vistaActividad(ctx) {
  cargando('Programa', { atras: '#/actividades' });
  const id = ctx.id;
  let a, bloques, puede, itemsDia = null, falta021 = false;
  const cargar = async () => {
    const selBloques = m => `*, comentarios:bloque_comentarios(id, autor_id, texto, created_at)${m ? ', momentos:bloque_momentos(*)' : ''}`;
    const [ra, rb0] = await Promise.all([
      sb.from('actividades').select('*, setlist:setlists(id, titulo, fecha)').eq('id', id).maybeSingle(),
      sb.from('actividad_bloques').select(selBloques(true)).eq('actividad_id', id).order('orden').order('created_at'),
    ]);
    let rb = rb0;
    falta021 = false;
    if (rb.error && /bloque_momentos/.test(rb.error.message || '')) {   // falta el script 021: seguir sin momentos
      falta021 = true;
      rb = await sb.from('actividad_bloques').select(selBloques(false)).eq('actividad_id', id).order('orden').order('created_at');
    }
    if (faltaActividades(ra.error) || faltaActividades(rb.error)) return 'falta';
    if (ra.error || rb.error) throw ra.error || rb.error;
    a = ra.data; bloques = rb.data || [];
    bloques.forEach(b => {
      b.comentarios.sort((x, y) => x.created_at.localeCompare(y.created_at));
      b.momentos = (b.momentos || []).sort((x, y) => x.orden - y.orden || x.created_at.localeCompare(y.created_at));
    });
    // Canciones del día ligado (van dentro de su bloque)
    itemsDia = null;
    if (a?.setlist_id) {
      const ri = await sb.from('setlist_items').select('id, cancion_id, tono, cantante_id, orden, bloque_id, cancion:canciones(id, titulo, artista, tono_original)')
        .eq('setlist_id', a.setlist_id).order('orden');
      if (ri.error && /bloque_id/.test(ri.error.message || '')) falta021 = true;
      else if (ri.error) throw ri.error;
      else itemsDia = (ri.data || []).filter(i => i.cancion);
    }
    puede = esAdmin() || !a?.setlist_id;
    if (a?.setlist_id && !puede) {
      const { count } = await sb.from('asignaciones').select('id', { count: 'exact', head: true }).eq('setlist_id', a.setlist_id).eq('perfil_id', st.uid);
      puede = count > 0;
    }
    return 'ok';
  };
  const htmlCanciones = b => {
    if (!a.setlist_id || !itemsDia) return '';
    const mias = itemsDia.map((it, i) => ({ it, i })).filter(({ it }) => it.bloque_id === b.id);
    if (!mias.length && !esAdmin()) return '';
    return `<div class="bloque-cans">
      ${mias.map(({ it, i }) => `<a class="bloque-can" href="#/cancion/${it.cancion_id}?set=${a.setlist_id}&i=${i}${it.tono ? '&tono=' + encodeURIComponent(it.tono) : ''}">
        <span class="bc-t">🎵 ${it.cancion.artista === 'Medley' ? '🔗 ' : ''}${esc(it.cancion.titulo)}${it.cantante_id ? `<small>🎤 ${esc(nombreCorto(it.cantante_id))}</small>` : ''}</span>
        <span class="tono-pill">${esc(tonoTxt(it.tono || it.cancion.tono_original))}</span></a>`).join('')}
    </div>`;
  };
  const htmlMomento = (m, k, lista) => `<div class="mom${m.destacado ? ' dest' : ''}" data-m="${m.id}">
      <span class="mom-h">${esc(m.hora || '')}</span>
      <div class="mom-c"><b>${esc(m.titulo)}</b>${m.detalle ? `<small>${esc(m.detalle)}</small>` : ''}</div>
      ${m.minutos != null ? `<span class="mom-min">${m.minutos} min</span>` : ''}
      ${esAdmin() ? `<span class="mom-acc">
        <button class="btn-ico" data-acc="subir-mom" ${k === 0 ? 'disabled' : ''} aria-label="Subir momento">↑</button>
        <button class="btn-ico" data-acc="bajar-mom" ${k === lista.length - 1 ? 'disabled' : ''} aria-label="Bajar momento">↓</button>
        <button class="btn-ico" data-acc="editar-mom" aria-label="Editar momento">✏️</button></span>` : ''}
    </div>`;
  const htmlBloque = (b, i) => {
    const rango = b.hora && b.hora_fin ? `${b.hora} – ${b.hora_fin}` : (b.hora || '');
    return `<section class="card bloque" data-b="${b.id}" style="--c:${COLORES_BLOQUE[i % COLORES_BLOQUE.length]}">
      <div class="bloque-top">
        <span class="bloque-num" aria-hidden="true">${ROMANOS[i] || i + 1}</span>
        <div class="bloque-tt"><small>Bloque ${i + 1}${b.etiqueta ? ' · ' + esc(b.etiqueta) : ''}</small><h3>${esc(b.titulo)}</h3></div>
        ${rango ? `<span class="bloque-rango">${esc(rango)}</span>` : ''}
      </div>
      ${esAdmin() ? `<div class="bloque-acc">
        <button class="btn-ico" data-acc="subir" ${i === 0 ? 'disabled' : ''} aria-label="Subir bloque">↑</button>
        <button class="btn-ico" data-acc="bajar" ${i === bloques.length - 1 ? 'disabled' : ''} aria-label="Bajar bloque">↓</button>
        <button class="btn-ico" data-acc="editar-bloque" aria-label="Editar bloque">✏️</button></div>` : ''}
      ${b.citas ? `<div class="bloque-citas">📖 ${esc(b.citas)}</div>` : ''}
      ${b.responsable_id ? `<p class="bloque-resp">👤 ${esc(nombreDe(b.responsable_id))}</p>` : ''}
      ${b.descripcion ? `<p class="bloque-desc">${esc(b.descripcion)}</p>` : ''}
      ${b.momentos.length ? `<div class="moms">${b.momentos.map(htmlMomento).join('')}</div>` : ''}
      ${htmlCanciones(b)}
      ${esAdmin() && !falta021 ? `<div class="fila bloque-add">
        <button class="btn sm" data-acc="nuevo-mom">＋ Momento</button>
        ${a.setlist_id && itemsDia ? `<button class="btn sm" data-acc="canciones-bloque">🎵 Canciones del día</button>` : ''}</div>` : ''}
      <details class="bloque-coms"${b.comentarios.length ? ' open' : ''}>
        <summary>💬 Comentarios${b.comentarios.length ? ` (${b.comentarios.length})` : ''}</summary>
        ${b.comentarios.map(cm => `<div class="bcom">
          <span class="avatar sm">${esc(iniciales(nombreDe(cm.autor_id)))}</span>
          <div class="bcom-c"><b>${esc(nombreCorto(cm.autor_id))}</b> <small>${esc(haceCuanto(cm.created_at))}</small><p>${esc(cm.texto)}</p></div>
          ${cm.autor_id === st.uid || esAdmin() ? `<button class="btn-ico" data-acc="borrar-com" data-id="${cm.id}" aria-label="Borrar comentario">🗑️</button>` : ''}
        </div>`).join('')}
        ${puede ? `<form class="bcom-form" data-b="${b.id}"><input name="t" maxlength="2000" autocomplete="off" placeholder="${b.comentarios.length ? 'Responder…' : 'Escribe un comentario…'}" aria-label="Comentario en ${esc(b.titulo)}"><button class="btn sm prim">Enviar</button></form>`
          : (b.comentarios.length ? '' : '<p class="ayuda" style="margin:0">Sin comentarios.</p>')}
      </details>
    </section>`;
  };
  const pintar = () => {
    const f = fechaAct(a);
    const derecha = esAdmin() ? '<button class="btn-ico" data-acc="editar" aria-label="Editar actividad">✏️</button>' : '';
    const horas = [[a.hora_inicio, 'Inicio'], [a.hora_cierre, 'Cierre'], [a.hora_limite, 'A más tardar']].filter(x => x[0]);
    app.innerHTML = encabezado('Programa', { atras: '#/actividades', derecha }) + `
      <div class="act-hero">
        ${f ? `<p class="act-eyebrow">${esc(fmtFechaActLarga(f))}</p>` : ''}
        <h2 class="act-tit">${esc(a.titulo)}</h2>
        ${a.lema ? `<p class="act-lema">“${esc(a.lema)}”</p>` : ''}
        ${horas.length ? `<div class="act-horas">${horas.map(([t, l]) => `<div><b>${esc(t)}</b><small>${l}</small></div>`).join('')}</div>` : ''}
      </div>
      ${htmlLineaTiempo(bloques)}
      ${a.setlist ? `<a class="card item act-link" href="#/dia/${a.setlist.id}"><div class="info"><b>📅 ${esc(a.setlist.titulo)}</b><small>${esc(fmtFechaLarga(a.setlist.fecha))} · ${esc(fmtHora(a.setlist.fecha))}</small></div><span aria-hidden="true">›</span></a>` : ''}
      ${a.descripcion ? `<div class="card bloque-desc">${esc(a.descripcion)}</div>` : ''}
      ${esAdmin() && falta021 ? `<div class="card"><p class="ayuda" style="margin:0">⚠️ ${avisoPrograma} para agregar momentos, lema, horarios, citas y canciones en los bloques.</p></div>` : ''}
      ${!puede && a.setlist ? '<p class="ayuda">Puedes leer todo. Comentan quienes sirven ese día.</p>' : ''}
      <div class="bloques">${bloques.length ? bloques.map(htmlBloque).join('') : `<div class="vacio"><span class="grande">🧩</span>Esta actividad aún no tiene bloques.${esAdmin() ? '<br>Agrega el primero: por ejemplo "Alabanza y adoración", "Redención" o "Ministración".' : ''}</div>`}</div>
      ${esAdmin() ? '<button class="btn prim blk" data-acc="nuevo-bloque" style="margin-top:6px">＋ Agregar bloque</button>' : ''}
      ${bloques.length ? '<p class="ayuda act-pie">Horario aproximado.</p>' : ''}`;
  };
  const recargar = async () => {
    const y = window.scrollY;
    if (await cargar() !== 'ok' || !ctx.vigente()) return;
    if (!a) { app.innerHTML = encabezado('Programa', { atras: '#/actividades' }) + '<div class="vacio">Esta actividad ya no existe.</div>'; return; }
    pintar(); window.scrollTo(0, y);
  };
  try {
    const r = await cargar();
    if (!ctx.vigente()) return;
    if (r === 'falta') { app.innerHTML = encabezado('Programa', { atras: '#/actividades' }) + avisoActividades(); return; }
  } catch (e) { return fallo(e, 'Actividad'); }
  if (!a) { app.innerHTML = encabezado('Programa', { atras: '#/actividades' }) + '<div class="vacio">Esta actividad ya no existe.</div>'; return; }
  pintar();

  const reordenar = async (tabla, lista, i, j) => {
    if (j < 0 || j >= lista.length) return;
    [lista[i], lista[j]] = [lista[j], lista[i]];
    const cambios = lista.map((x, k) => ({ x, k })).filter(({ x, k }) => x.orden !== k);
    const res = await Promise.all(cambios.map(({ x, k }) => sb.from(tabla).update({ orden: k }).eq('id', x.id)));
    const err = res.find(r => r.error)?.error;
    if (err) throw err;
    await recargar();
  };
  app.onclick = async e => {
    const b = e.target.closest('[data-acc]');
    if (!b) return;
    const acc = b.dataset.acc;
    const bloque = bloques.find(x => x.id === b.closest('[data-b]')?.dataset.b);
    const mom = bloque?.momentos.find(x => x.id === b.closest('[data-m]')?.dataset.m);
    try {
      if (acc === 'editar') modalActividad(a);
      else if (acc === 'nuevo-bloque') modalBloque(a, null, (bloques.at(-1)?.orden ?? -1) + 1, recargar);
      else if (acc === 'editar-bloque' && bloque) modalBloque(a, bloque, bloque.orden, recargar);
      else if (acc === 'canciones-bloque' && bloque) modalCancionesBloque(a, bloque, bloques, itemsDia || [], recargar);
      else if (acc === 'nuevo-mom' && bloque) modalMomento(bloque, null, (bloque.momentos.at(-1)?.orden ?? -1) + 1, recargar);
      else if (acc === 'editar-mom' && mom) modalMomento(bloque, mom, mom.orden, recargar);
      else if ((acc === 'subir-mom' || acc === 'bajar-mom') && mom) {
        const i = bloque.momentos.indexOf(mom);
        await reordenar('bloque_momentos', bloque.momentos, i, acc === 'subir-mom' ? i - 1 : i + 1);
      } else if ((acc === 'subir' || acc === 'bajar') && bloque) {
        const i = bloques.indexOf(bloque);
        await reordenar('actividad_bloques', bloques, i, acc === 'subir' ? i - 1 : i + 1);
      } else if (acc === 'borrar-com') {
        if (!confirm('¿Borrar este comentario?')) return;
        const { error } = await sb.from('bloque_comentarios').delete().eq('id', b.dataset.id);
        if (error) throw error;
        await recargar();
      }
    } catch (err) { fallo(err, 'Actividad'); }
  };
  app.onsubmit = async e => {
    const form = e.target.closest('.bcom-form');
    if (!form) return;
    e.preventDefault();
    const texto = form.t.value.trim();
    if (!texto) return;
    const btn = form.querySelector('button');
    await ocupado(btn, async () => {
      const { error } = await sb.from('bloque_comentarios').insert({ bloque_id: form.dataset.b, autor_id: st.uid, texto });
      if (error) return fallo(error, /row-level|policy/i.test(error.message || '') ? 'Solo quienes sirven ese día pueden comentar' : 'Comentario');
      await recargar();
    });
  };
}

function modalMomento(b, m, orden, alGuardar) {
  const x = m || {};
  const body = abrirModal(m ? 'Editar momento' : `Nuevo momento · ${b.titulo}`, `
    <form id="fMom">
      <div class="fila">
        <div style="flex:0 0 34%"><label>Hora</label><input name="hora" maxlength="20" value="${esc(x.hora || '')}" placeholder="7:02"></div>
        <div><label>Qué pasa</label><input name="titulo" required maxlength="150" value="${esc(x.titulo || '')}" placeholder="Ej.: Entrada de la banda · Pastor J. M."></div>
      </div>
      <label>Detalle</label><input name="detalle" maxlength="1000" value="${esc(x.detalle || '')}" placeholder="Ej.: Medley urbano, 2 canciones, de memoria">
      <div class="fila">
        <div style="flex:0 0 34%"><label>Minutos</label><input name="minutos" type="number" min="0" max="600" inputmode="numeric" value="${esc(x.minutos ?? '')}"></div>
        <div><label class="check" style="margin-top:30px"><input type="checkbox" name="destacado" ${x.destacado ? 'checked' : ''}> ⭐ Destacar (intercesión, enseñanza…)</label></div>
      </div>
      <div class="fila" style="margin-top:12px"><button type="button" class="btn" data-cerrar>Cancelar</button><button class="btn prim" type="submit">${m ? 'Guardar' : 'Agregar momento'}</button></div>
      ${m ? '<button type="button" class="btn peligro blk" data-borrar style="margin-top:18px">Eliminar momento</button>' : ''}
    </form>`);
  const form = $('#fMom', body);
  form.querySelector('[data-borrar]')?.addEventListener('click', async () => {
    if (!confirm(`¿Eliminar "${m.titulo}"?`)) return;
    const { error } = await sb.from('bloque_momentos').delete().eq('id', m.id);
    if (error) return fallo(error, 'Momento');
    cerrarModal(); toast('Momento eliminado'); alGuardar();
  });
  form.onsubmit = async e => {
    e.preventDefault();
    await ocupado(form.querySelector('[type=submit]'), async () => {
      const min = form.minutos.value === '' ? null : parseInt(form.minutos.value, 10);
      const datos = { hora: form.hora.value.trim() || null, titulo: form.titulo.value.trim(), detalle: form.detalle.value.trim() || null,
        minutos: Number.isFinite(min) ? min : null, destacado: form.destacado.checked };
      const { error } = m ? await sb.from('bloque_momentos').update(datos).eq('id', m.id)
        : await sb.from('bloque_momentos').insert({ ...datos, bloque_id: b.id, orden });
      if (faltaPrograma(error)) return toast(avisoPrograma, true);
      if (error) return fallo(error, 'Momento');
      cerrarModal(); toast(m ? 'Momento guardado' : 'Momento agregado'); alGuardar();
    });
  };
}

async function modalActividad(a) {
  const desde = new Date(Date.now() - 30 * 864e5).toISOString();
  const { data: dias } = await sb.from('setlists').select('id, titulo, fecha').gte('fecha', desde).order('fecha').limit(120);
  const x = a || {};
  const body = abrirModal(a ? 'Editar actividad' : 'Nueva actividad', `
    <form id="fAct">
      <label>Nombre</label><input name="titulo" required maxlength="150" value="${esc(x.titulo)}" placeholder="Ej.: Noche de alabanza, Retiro, Ensayo general">
      <label>Día de la agenda (opcional)</label>
      <select name="setlist_id"><option value="">Sin día · comenta todo el equipo</option>${(dias || []).map(d =>
        `<option value="${d.id}" ${d.id === x.setlist_id ? 'selected' : ''}>${esc(fmtCorta(d.fecha))} · ${esc(d.titulo)}</option>`).join('')}</select>
      <p class="ayuda" style="margin:4px 0 0">Si eliges un día, comentan quienes sirven ese día y los bloques salen en el link de solo lectura.</p>
      <label>Fecha</label><input name="fecha" type="date" value="${esc(x.fecha || '')}">
      <label>Lema (opcional)</label><input name="lema" maxlength="150" value="${esc(x.lema || '')}" placeholder="Ej.: Una adoración sin principio ni fin">
      <div class="fila">
        <div><label>Inicio</label><input name="hora_inicio" maxlength="20" value="${esc(x.hora_inicio || '')}" placeholder="7:00 p. m."></div>
        <div><label>Cierre</label><input name="hora_cierre" maxlength="20" value="${esc(x.hora_cierre || '')}" placeholder="10:00 p. m."></div>
        <div><label>A más tardar</label><input name="hora_limite" maxlength="20" value="${esc(x.hora_limite || '')}" placeholder="10:30 p. m."></div>
      </div>
      <label>Descripción</label><textarea name="descripcion" maxlength="2000" rows="3" placeholder="Objetivo, lugar, indicaciones generales…">${esc(x.descripcion || '')}</textarea>
      <div class="fila" style="margin-top:12px"><button type="button" class="btn" data-cerrar>Cancelar</button><button class="btn prim" type="submit">${a ? 'Guardar' : 'Crear actividad'}</button></div>
      ${a ? '<button type="button" class="btn peligro blk" data-borrar style="margin-top:18px">Eliminar actividad</button>' : ''}
    </form>`);
  const form = $('#fAct', body);
  form.setlist_id.onchange = () => {
    const d = (dias || []).find(z => z.id === form.setlist_id.value);
    if (d && !form.fecha.value) form.fecha.value = claveDia(new Date(d.fecha));
  };
  form.querySelector('[data-borrar]')?.addEventListener('click', async () => {
    if (!confirm(`¿Eliminar "${a.titulo}" con todos sus bloques y comentarios?`)) return;
    const { error } = await sb.from('actividades').delete().eq('id', a.id);
    if (error) return fallo(error, 'Actividad');
    cerrarModal(); toast('Actividad eliminada'); location.hash = '#/actividades';
  });
  form.onsubmit = async e => {
    e.preventDefault();
    await ocupado(form.querySelector('[type=submit]'), async () => {
      const d = (dias || []).find(z => z.id === form.setlist_id.value);
      const datos = {
        titulo: form.titulo.value.trim(),
        setlist_id: form.setlist_id.value || null,
        fecha: form.fecha.value || (d ? claveDia(new Date(d.fecha)) : null),
        descripcion: form.descripcion.value.trim() || null,
      };
      const extra = { lema: form.lema.value.trim() || null, hora_inicio: form.hora_inicio.value.trim() || null,
        hora_cierre: form.hora_cierre.value.trim() || null, hora_limite: form.hora_limite.value.trim() || null };
      // Solo se envían si hay algo (así funciona aunque falte el script 021)
      if (Object.values(extra).some(Boolean) || (a && (a.lema || a.hora_inicio || a.hora_cierre || a.hora_limite))) Object.assign(datos, extra);
      const q = a ? sb.from('actividades').update(datos).eq('id', a.id).select('id').single()
        : sb.from('actividades').insert({ ...datos, creado_por: st.uid }).select('id').single();
      const { data, error } = await q;
      if (faltaPrograma(error)) return toast(avisoPrograma, true);
      if (faltaActividades(error) && /does not exist|schema cache/i.test(error.message || '')) return toast('Ejecuta supabase/020_actividades_medleys.sql en Supabase', true);
      if (error) return fallo(error, 'Actividad');
      cerrarModal(); toast(a ? 'Actividad guardada' : 'Actividad creada');
      if (a) rutear(); else location.hash = '#/actividad/' + data.id;
    });
  };
}

function modalCancionesBloque(a, b, bloques, items, alGuardar) {
  const nombreBloque = new Map(bloques.map(x => [x.id, x.titulo]));
  const body = abrirModal(`Canciones · ${b.titulo}`, `
    <form id="fCB">
      ${items.length ? `<p class="ayuda" style="margin-top:0">Marca las canciones del día que van en este bloque. Si una ya está en otro bloque, al marcarla se mueve aquí.</p>
      <div class="lista">${items.map(it => `<label class="item cb-fila">
        <input type="checkbox" name="it" value="${it.id}" ${it.bloque_id === b.id ? 'checked' : ''}>
        <div class="info"><b>${it.cancion.artista === 'Medley' ? '🔗 ' : ''}${esc(it.cancion.titulo)}</b><small>${[it.cantante_id ? '🎤 ' + nombreCorto(it.cantante_id) : '',
          it.bloque_id && it.bloque_id !== b.id && nombreBloque.has(it.bloque_id) ? '📋 en ' + nombreBloque.get(it.bloque_id) : ''].filter(Boolean).map(esc).join(' · ')}</small></div>
        <span class="tono-pill">${esc(tonoTxt(it.tono || it.cancion.tono_original))}</span></label>`).join('')}</div>`
      : '<div class="vacio">El día aún no tiene canciones.</div>'}
      <p class="ayuda">¿Falta una canción? <a href="#/dia/${a.setlist_id}">Agrégala en el día</a> y luego vuelve aquí.</p>
      <div class="fila" style="margin-top:12px"><button type="button" class="btn" data-cerrar>Cancelar</button>${items.length ? '<button class="btn prim" type="submit">Guardar</button>' : ''}</div>
    </form>`);
  const form = $('#fCB', body);
  form.querySelector('a')?.addEventListener('click', cerrarModal);
  form.onsubmit = async e => {
    e.preventDefault();
    const marcadas = new Set([...form.querySelectorAll('input[name=it]:checked')].map(x => x.value));
    const cambios = items.map(it => ({ it, nuevo: marcadas.has(it.id) ? b.id : (it.bloque_id === b.id ? null : it.bloque_id) }))
      .filter(({ it, nuevo }) => (it.bloque_id || null) !== nuevo);
    await ocupado(form.querySelector('[type=submit]'), async () => {
      const res = await Promise.all(cambios.map(({ it, nuevo }) => sb.from('setlist_items').update({ bloque_id: nuevo }).eq('id', it.id)));
      const err = res.find(r => r.error)?.error;
      if (err) return fallo(err, 'Canciones del bloque');
      cerrarModal(); toast(cambios.length ? 'Canciones del bloque guardadas' : 'Sin cambios'); alGuardar();
    });
  };
}

function modalBloque(a, b, orden, alGuardar) {
  const x = b || {};
  const body = abrirModal(b ? 'Editar bloque' : 'Nuevo bloque', `
    <form id="fBlq">
      <label>Nombre del bloque</label><input name="titulo" required maxlength="120" value="${esc(x.titulo || '')}" placeholder="Ej.: Alabanza y adoración en el cielo">
      <label>Etiqueta (opcional)</label><input name="etiqueta" maxlength="60" value="${esc(x.etiqueta || '')}" placeholder="Ej.: Urbano · Antes de la creación">
      <div class="fila">
        <div><label>Desde</label><input name="hora" maxlength="20" value="${esc(x.hora || '')}" placeholder="7:00"></div>
        <div><label>Hasta</label><input name="hora_fin" maxlength="20" value="${esc(x.hora_fin || '')}" placeholder="8:12"></div>
      </div>
      <label>Citas bíblicas (opcional)</label><input name="citas" maxlength="300" value="${esc(x.citas || '')}" placeholder="Ej.: Juan 1:1-3 · Salmos 90:2 · Apocalipsis 4:8-11">
      <label>Responsable</label>
      <select name="responsable_id"><option value="">Sin responsable</option>${aprobados().map(p =>
        `<option value="${p.id}" ${p.id === x.responsable_id ? 'selected' : ''}>${esc(p.nombre)}</option>`).join('')}</select>
      <label>Detalles</label><textarea name="descripcion" maxlength="2000" rows="3" placeholder="Indicaciones generales del bloque (los pasos van como momentos)">${esc(x.descripcion || '')}</textarea>
      <div class="fila" style="margin-top:12px"><button type="button" class="btn" data-cerrar>Cancelar</button><button class="btn prim" type="submit">${b ? 'Guardar' : 'Agregar bloque'}</button></div>
      ${b ? '<button type="button" class="btn peligro blk" data-borrar style="margin-top:18px">Eliminar bloque</button>' : ''}
    </form>`);
  const form = $('#fBlq', body);
  form.querySelector('[data-borrar]')?.addEventListener('click', async () => {
    if (!confirm(`¿Eliminar el bloque "${b.titulo}" y sus comentarios?`)) return;
    const { error } = await sb.from('actividad_bloques').delete().eq('id', b.id);
    if (error) return fallo(error, 'Bloque');
    cerrarModal(); toast('Bloque eliminado'); alGuardar();
  });
  form.onsubmit = async e => {
    e.preventDefault();
    await ocupado(form.querySelector('[type=submit]'), async () => {
      const datos = { titulo: form.titulo.value.trim(), hora: form.hora.value.trim() || null,
        responsable_id: form.responsable_id.value || null, descripcion: form.descripcion.value.trim() || null };
      const extra = { etiqueta: form.etiqueta.value.trim() || null, hora_fin: form.hora_fin.value.trim() || null, citas: form.citas.value.trim() || null };
      if (Object.values(extra).some(Boolean) || (b && (b.etiqueta || b.hora_fin || b.citas))) Object.assign(datos, extra);
      const { error } = b ? await sb.from('actividad_bloques').update(datos).eq('id', b.id)
        : await sb.from('actividad_bloques').insert({ ...datos, actividad_id: a.id, orden });
      if (faltaPrograma(error)) return toast(avisoPrograma, true);
      if (error) return fallo(error, 'Bloque');
      cerrarModal(); toast(b ? 'Bloque guardado' : 'Bloque agregado'); alGuardar();
    });
  };
}

async function vistaEquipo(ctx) {
  cargando('Equipo');
  await cargarPerfiles();
  if (!ctx.vigente()) return;
  const todos = [...st.perfiles.values()];
  const pend = todos.filter(p => p.estado === 'pendiente');
  const bloq = todos.filter(p => p.estado === 'bloqueado');
  const grupos = {};
  aprobados().forEach(p => (grupos[p.instrumento || 'otro'] ??= []).push(p));
  const filaMiembro = p => `
    <div class="item" style="cursor:default">
      <span class="avatar sm">${esc(iniciales(p.nombre))}</span>
      <div class="info"><b>${esc(p.nombre)} ${p.rol === 'admin' ? '<span class="tag fijada">Admin</span>' : ''}</b>
        <small>${esc(instrumentosTxt(p) || 'Sin instrumento')}${esAdmin() ? ' · ' + esc(p.email || '') : ''}</small></div>
      ${esAdmin() && p.id !== st.uid ? `<button class="btn-ico" data-acc="menu" data-id="${p.id}" aria-label="Opciones">⋯</button>` : ''}
    </div>`;
  app.innerHTML = encabezado('Equipo', { sub: `${aprobados().length} integrantes` }) + `
    ${esAdmin() && pend.length ? `<div class="seccion-t" style="margin-top:4px;color:var(--peligro)">Pendientes de aprobar (${pend.length})</div>
      <div class="lista">${pend.map(p => `
        <div class="item" style="cursor:default">
          <span class="avatar sm">${esc(iniciales(p.nombre))}</span>
          <div class="info"><b>${esc(p.nombre)}</b><small>${p.solicita?.length ? esc('Pidió: ' + p.solicita.map(m => m === 'alabanza' ? 'Alabanza' : 'Discipulado').join(' y ')) + ' · ' : ''}${esc(INSTRUMENTOS[p.instrumento] || '—')} · ${esc(p.email || '')}</small></div>
          <div class="miembro-acc">
            <button class="btn sm prim" data-acc="aprobar" data-id="${p.id}">Aprobar</button>
            <button class="btn sm" data-acc="bloquear" data-id="${p.id}">✕</button>
          </div>
        </div>`).join('')}</div>` : ''}
    ${Object.entries(INSTRUMENTOS).filter(([k]) => grupos[k]).map(([k, v]) => `
      <div class="seccion-t">${esc(v)} (${grupos[k].length})</div>
      <div class="lista">${grupos[k].map(filaMiembro).join('')}</div>`).join('')}
    ${esAdmin() && bloq.length ? `<div class="seccion-t">Desactivados</div><div class="lista">${bloq.map(p => `
      <div class="item" style="cursor:default"><div class="info"><b>${esc(p.nombre)}</b><small>${esc(p.email || '')}</small></div>
      <button class="btn sm" data-acc="aprobar" data-id="${p.id}">Reactivar</button></div>`).join('')}</div>` : ''}
    ${esAdmin() ? '<div class="seccion-t">🖥️ Link de solo lectura</div><div class="card" id="accesoPub"><p class="ayuda" style="margin:0">Cargando…</p></div>' : ''}`;
  if (esAdmin()) pintarAccesoPublico(ctx);

  const actualizar = async (id, cambios, msg) => {
    const { error } = await sb.from('profiles').update(cambios).eq('id', id);
    if (error) return fallo(error, 'Equipo');
    toast(msg); cerrarModal(); rutear();
  };
  app.onclick = e => {
    const el = e.target.closest('[data-acc]');
    if (!el) return;
    const p = st.perfiles.get(el.dataset.id);
    if (el.dataset.acc === 'aprobar') {
      // Con módulos: se elige a qué entra (Alabanza, Discipulado y con qué rol) antes de aprobar
      if (st.hayModulos && p.estado === 'pendiente') modalAccesos(p, () => rutear());
      else actualizar(p.id, { estado: 'aprobado' }, `${p.nombre} aprobado`);
    }
    else if (el.dataset.acc === 'bloquear') { if (confirm(`¿Rechazar/desactivar a ${p.nombre}?`)) actualizar(p.id, { estado: 'bloqueado' }, 'Desactivado'); }
    else if (el.dataset.acc === 'menu') {
      const body = abrirModal(p.nombre, `
        <p class="ayuda" style="margin-top:0">${esc(p.email || '')}</p>
        <label>Instrumento / rol en el equipo</label><select id="mInstr">${opcionesInstrumento(p.instrumento)}</select>
        ${casillasTambien(p)}
        <button class="btn blk" id="mGuardar">Guardar instrumento</button>
        <button class="btn blk" id="mTonos">🎤 Ver / editar sus tonos</button>
        ${st.hayModulos ? '<button class="btn blk" id="mAccesos">🔑 Accesos a ministerios</button>' : ''}
        <button class="btn blk" id="mAdmin">${p.rol === 'admin' ? 'Quitar administrador' : '⭐ Hacer administrador'}</button>
        <button class="btn peligro blk" id="mBloq">Desactivar acceso</button>`);
      $('#mTonos', body).onclick = () => modalTonosDe(p.id);
      $('#mAccesos', body) && ($('#mAccesos', body).onclick = () => modalAccesos(p, () => rutear()));
      $('#mGuardar', body).onclick = () => actualizar(p.id, { instrumento: $('#mInstr', body).value, ...leerTambien(body, $('#mInstr', body).value) }, 'Guardado');
      $('#mAdmin', body).onclick = () => actualizar(p.id, { rol: p.rol === 'admin' ? 'miembro' : 'admin' }, 'Rol actualizado');
      $('#mBloq', body).onclick = () => confirm(`¿Desactivar a ${p.nombre}?`) && actualizar(p.id, { estado: 'bloqueado' }, 'Desactivado');
    }
  };
}

// ---------- accesos por ministerio (Alabanza / Discipulado) ----------
const ROL_D = { discipulo: 'Discípulo', mentor: 'Mentor', pastor: 'Mentor (administra)' };
function modalAccesos(p, alGuardar = () => {}) {
  if (!p) return;
  const admin = esAdmin();
  const actual = st.modsDe.get(p.id) || {};
  const pendiente = p.estado !== 'aprobado' || !st.modsDe.get(p.id);
  const pidio = p.solicita || [];
  const ala0 = pendiente ? (pidio.includes('alabanza') || !pidio.length) : !!actual.alabanza;
  const disc0 = pendiente ? (pidio.includes('discipulado') ? 'discipulo' : '') : (actual.discipulado || '');
  const body = abrirModal(p.nombre, '<div class="spinner"></div>');
  sb.from('disc_discipulos').select('mentor_id').eq('discipulo_id', p.id).maybeSingle().then(({ data }) => {
    const mentores = [...st.perfiles.values()]
      .filter(x => x.id !== p.id && x.estado === 'aprobado' && ['mentor', 'pastor'].includes(st.modsDe.get(x.id)?.discipulado))
      .sort((a, b) => a.nombre.localeCompare(b.nombre));
    body.innerHTML = `<div class="modal-h"><h2>${esc(p.nombre)}</h2><button type="button" data-cerrar aria-label="Cerrar">×</button></div>
      <p class="ayuda" style="margin-top:0">${esc(p.email || '')}${pidio.length ? ' · Pidió: ' + esc(pidio.map(m => m === 'alabanza' ? 'Alabanza' : 'Discipulado').join(' y ')) : ''}</p>
      ${pendiente ? '<div class="msg ok" style="margin-top:4px">Pendiente de aprobación. Conversa con la persona y elige a qué entra.</div>' : ''}
      <label class="check" style="margin-top:16px"><input type="checkbox" id="aAla" ${ala0 ? 'checked' : ''} ${admin ? '' : 'disabled'}> 🎵 Alabanza</label>
      ${admin ? '' : '<p class="ayuda" style="margin-top:2px">Solo un administrador puede dar o quitar acceso a Alabanza.</p>'}
      <label for="aDisc">🌱 Discipulado</label>
      <select id="aDisc"><option value="">Sin acceso</option>${Object.entries(ROL_D).map(([k, v]) => `<option value="${k}" ${k === disc0 ? 'selected' : ''}>${v}</option>`).join('')}</select>
      <div id="aMentorBox" ${disc0 ? '' : 'hidden'}><label for="aMentor">Su mentor</label>
        <select id="aMentor"><option value="">Sin mentor por ahora</option>${mentores.map(x => `<option value="${x.id}" ${x.id === data?.mentor_id ? 'selected' : ''}>${esc(x.nombre)}</option>`).join('')}</select>
        ${mentores.length ? '' : '<p class="ayuda">Todavía no hay mentores. Dale a alguien el rol de Mentor y luego asígnalo aquí.</p>'}</div>
      <button class="btn prim blk" id="aGuardar">${pendiente ? 'Aprobar' : 'Guardar'}</button>
      ${pendiente && admin && p.estado === 'pendiente' ? '<button class="btn peligro blk" id="aRechazar">Rechazar solicitud</button>' : ''}`;
    body.querySelectorAll('[data-cerrar]').forEach(b => (b.onclick = cerrarModal));
    $('#aDisc', body).onchange = e => ($('#aMentorBox', body).hidden = !e.target.value);
    $('#aGuardar', body).onclick = e => ocupado(e.currentTarget, async () => {
      const ala = $('#aAla', body).checked, dr = $('#aDisc', body).value || null;
      if (!ala && !dr) {
        if (pendiente) return toast('Elige al menos un ministerio', true);
        if (!confirm(`${p.nombre} se quedará sin acceso a ningún ministerio. ¿Continuar?`)) return;
      }
      const { error } = await sb.rpc('guardar_accesos', { p_perfil: p.id, p_alabanza: ala, p_disc_rol: dr, p_mentor: dr ? ($('#aMentor', body).value || null) : null });
      if (error) return fallo(error, 'Accesos');
      await cargarModulos(); await cargarPerfiles();
      cerrarModal(); toast(pendiente ? `${p.nombre} aprobado` : 'Accesos guardados'); alGuardar();
    });
    const rr = $('#aRechazar', body);
    if (rr) rr.onclick = async () => {
      if (!confirm(`¿Rechazar la solicitud de ${p.nombre}?`)) return;
      const { error } = await sb.from('profiles').update({ estado: 'bloqueado' }).eq('id', p.id);
      if (error) return fallo(error, 'Rechazar');
      await cargarPerfiles(); cerrarModal(); toast('Solicitud rechazada'); alGuardar();
    };
  });
}

// ---------- link público de solo lectura (programa.html?k=…) ----------
async function pintarAccesoPublico(ctx) {
  const caja = $('#accesoPub');
  const { data, error } = await sb.from('acceso_publico').select('*').eq('id', 1).maybeSingle();
  if (!ctx.vigente() || !caja) return;
  if (error || !data) {
    caja.innerHTML = '<p class="ayuda" style="margin:0">⚠️ Para activarlo ejecuta <b>supabase/007_programa_publico.sql</b> en Supabase → SQL Editor.</p>';
    return;
  }
  const link = `${baseUrl().replace(/index\.html$/, "")}programa.html?k=${data.token}`;
  caja.innerHTML = `
    <p class="ayuda" style="margin-top:0">Para equipos que solo necesitan ver el programa (p. ej. Proper Center): días, quién canta y canciones con autor, video y letra sin acordes. No necesitan cuenta.</p>
    <p style="margin:6px 0">Estado: <b style="color:var(--${data.activo ? 'ok' : 'peligro'})">${data.activo ? '✅ Activo' : '⛔ Desactivado'}</b></p>
    ${data.activo ? `<input readonly value="${esc(link)}" onclick="this.select()" style="font-size:12px">
    <div class="fila" style="margin-top:8px">
      <button class="btn sm prim" data-pub="copiar">📋 Copiar link</button>
      <button class="btn sm" data-pub="compartir">📤 Compartir</button>
      <a class="btn sm" href="${esc(link)}" target="_blank" rel="noopener">👁️ Ver</a>
    </div>` : ''}
    <div class="fila" style="margin-top:8px">
      <button class="btn sm" data-pub="regenerar">🔄 Cambiar link</button>
      <button class="btn sm ${data.activo ? 'peligro' : ''}" data-pub="activo">${data.activo ? '⛔ Desactivar' : '✅ Activar'}</button>
    </div>
    <p class="ayuda" style="margin-bottom:0">"Cambiar link" invalida el anterior: úsalo si el link llegó a quien no debía.</p>`;
  caja.onclick = async e => {
    const b = e.target.closest('[data-pub]');
    if (!b) return;
    e.stopPropagation();
    const acc = b.dataset.pub;
    if (acc === 'copiar') {
      try { await navigator.clipboard.writeText(link); toast('Link copiado'); } catch { toast('No se pudo copiar', true); }
    } else if (acc === 'compartir') {
      const txt = `📅 Programa de Alabanza · Roca de Vida\nDías, quién canta y canciones (con video y letra):\n${link}`;
      if (navigator.share) { try { await navigator.share({ text: txt }); } catch {} }
      else window.open('https://wa.me/?text=' + encodeURIComponent(txt), '_blank', 'noopener');
    } else if (acc === 'regenerar') {
      if (!confirm('El link actual dejará de funcionar y tendrás que enviar el nuevo. ¿Continuar?')) return;
      const nuevo = [...crypto.getRandomValues(new Uint8Array(24))].map(x => x.toString(16).padStart(2, '0')).join('');
      const { error: er } = await sb.from('acceso_publico').update({ token: nuevo, updated_at: new Date().toISOString() }).eq('id', 1);
      if (er) return fallo(er, 'Link');
      toast('Link nuevo creado'); pintarAccesoPublico(ctx);
    } else if (acc === 'activo') {
      const { error: er } = await sb.from('acceso_publico').update({ activo: !data.activo, updated_at: new Date().toISOString() }).eq('id', 1);
      if (er) return fallo(er, 'Link');
      toast(data.activo ? 'Link desactivado' : 'Link activado'); pintarAccesoPublico(ctx);
    }
  };
}

// =====================================================================
// PERFIL
// =====================================================================
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); st.instalarEvt = e; });

async function descargarSinConexion(btn) {
  if (!navigator.onLine) return toast('Necesitas internet para descargar', true);
  const txt = btn.textContent;
  btn.disabled = true;
  const paso = t => (btn.textContent = t);
  try {
    paso('Descargando canciones…');
    const desde = isoSinMs(new Date(Date.now() - 12 * 3600e3));
    const [rc, rn, rt, rp, rs] = await Promise.all([
      sb.from('canciones').select('*').order('titulo'),
      sb.from('notas_cancion').select('*'),
      sb.from('tonos_cantante').select('*'),
      sb.from('partituras').select('*').order('created_at'),
      st.faltaV2 ? Promise.resolve({ data: [] }) : sb.from('setlists').select(selDia()).gte('fecha', desde).order('fecha').limit(40),
    ]);
    const err = [rc, rn, rt, rs].find(r => r.error)?.error;
    if (err) throw err;
    const parts = rp.error ? [] : rp.data;
    const k = c => `${st.uid}:${c}`;
    const por = (arr, campo) => arr.reduce((m, x) => ((m[x[campo]] ??= []).push(x), m), {});
    const notas = por(rn.data, 'cancion_id'), tonos = por(rt.data, 'cancion_id'), pp = por(parts, 'cancion_id');
    await idb.set(k('canciones'), rc.data.map(({ id, titulo, artista, tono_original }) => ({ id, titulo, artista, tono_original })));
    await idb.set(k('partituras-idx'), parts.map(({ cancion_id, instrumento }) => ({ cancion_id, instrumento })));
    for (const c of rc.data) {
      await idb.set(k('cancion:' + c.id), c);
      await idb.set(k('notas:' + c.id), notas[c.id] || []);
      await idb.set(k('tonos:' + c.id), tonos[c.id] || []);
      await idb.set(k('partituras:' + c.id), pp[c.id] || []);
    }
    paso('Descargando agenda…');
    await idb.set(k('proximos'), rs.data);
    const ids = rs.data.map(s => s.id);
    if (ids.length) {
      const { data: its, error } = await sb.from('setlist_items').select(selItems()).in('setlist_id', ids).order('orden');
      if (error) throw error;
      const pi = por(its, 'setlist_id');
      for (const s of rs.data) { await idb.set(k('dia:' + s.id), s); await idb.set(k('items:' + s.id), pi[s.id] || []); }
    }
    const archivos = parts.filter(p => p.tipo !== 'link');
    let ok = 0;
    const cache = await caches.open('alabanza-archivos');
    for (const [i, p] of archivos.entries()) {
      paso(`Descargando partituras ${i + 1}/${archivos.length}…`);
      try { if (!(await cache.match(p.url))) { const r = await fetch(p.url); if (r.ok) await cache.put(p.url, r); } ok++; } catch {}
    }
    try { localStorage.setItem('alabanza.descarga', new Date().toISOString()); } catch {}
    $('#ultDescarga') && ($('#ultDescarga').textContent = 'Última descarga: ahora');
    toast(`Listo: ${rc.data.length} canciones, ${rs.data.length} días y ${ok} partituras disponibles sin internet`);
  } catch (e) { fallo(e, 'Descarga'); }
  finally { btn.disabled = false; btn.textContent = txt; }
}

function vistaPerfil() {
  const p = st.perfil;
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const ala = tieneAlabanza();
  const misMods = [ala && st.hayModulos ? '🎵 Alabanza' : '', discRol() ? `🌱 Discipulado (${{ discipulo: 'discípulo', mentor: 'mentor', pastor: 'mentor que administra' }[discRol()]})` : ''].filter(Boolean).join(' · ');
  app.innerHTML = encabezado('Mi perfil', { atras: st.modulo === 'discipulado' ? '#/d/inicio' : '#/equipo' }) + `
    <form id="fPerfil" class="card">
      <label style="margin-top:0">Nombre</label><input name="nombre" required maxlength="60" value="${esc(p.nombre)}">
      ${ala ? `<label>Instrumento / rol</label><select name="instrumento">${opcionesInstrumento(p.instrumento)}</select>${casillasTambien(p)}` : ''}
      <p class="ayuda">${esc(p.email || '')} · ${p.rol === 'admin' ? 'Administrador' : 'Miembro'}${misMods ? '<br>' + esc(misMods) : ''}</p>
      <button class="btn prim blk">Guardar</button>
    </form>
    <div class="card">
      <b>🎨 Apariencia</b>
      <div class="seg" id="segTema">${[['auto', '📱 Automático'], ['claro', '☀️ Claro'], ['oscuro', '🌙 Oscuro']].map(([k, v]) =>
        `<button type="button" data-tema="${k}" class="${(ajustes.tema || 'auto') === k ? 'activo' : ''}">${v}</button>`).join('')}</div>
      ${ala ? `<label class="check"><input type="checkbox" id="chkLatino" ${ajustes.latino ? 'checked' : ''}> Mostrar acordes en cifrado latino (Do, Re, Mi…)</label>` : ''}
    </div>
    <a class="btn blk" href="#/novedades" style="margin-top:0;margin-bottom:12px">✨ Novedades y guías${(() => { const v = novVistas(); const n = novedadesMias().filter(x => !v.has(x.id)).length; return n ? ` <span class="nov-badge">${n}</span>` : ''; })()}</a>
    ${guiaMia().some(s => s.modulo !== 'todos') ? `<a class="btn blk" href="#/guia" style="margin-top:0;margin-bottom:12px">📖 Guía de la app: qué hace cada botón</a>` : ''}
    ${htmlCuentasPerfil()}
    ${ala ? `<div class="card" id="cardTonos"></div>
    <div id="cardNotif"></div>
    <div id="cardIndisp"></div>` : `<div id="cardNotif"></div><button class="btn blk" id="bCal" style="margin-top:0;margin-bottom:12px">📅 Mis mentorías en el calendario del celular</button>`}
    ${!standalone ? `<div class="card instalar">
      <p>📲 ${ios ? 'Para instalar en iPhone: abre en <b>Safari</b>, toca <b>Compartir</b> ⬆️ y luego <b>"Agregar a inicio"</b>.' : 'Instala la app en tu celular para abrirla como cualquier otra.'}</p>
      ${!ios ? `<button class="btn sm prim" id="bInstalar">Instalar</button>` : ''}
    </div>` : ''}
    ${ala ? `<div class="card">
      <b>📴 Usar sin internet</b>
      <p class="ayuda" style="margin:4px 0 10px">Descarga todas las canciones (letra, notas, tonos y partituras) y los próximos días de la agenda para verlos sin señal. Lo que abras con internet también se guarda solo.</p>
      <button class="btn prim blk" id="bOffline" style="margin-top:0">⬇️ Descargar para usar sin internet</button>
      <p class="ayuda" id="ultDescarga">${(() => { try { const t = localStorage.getItem('alabanza.descarga'); return t ? 'Última descarga: ' + haceCuanto(t) : ''; } catch { return ''; } })()}</p>
    </div>` : ''}
    <button class="btn blk" id="bClave">Cambiar contraseña</button>
    <button class="btn peligro blk" id="bSalir">Cerrar sesión</button>
    <p class="ayuda" style="text-align:center;margin-top:20px">${esc(st.modulo === 'discipulado' ? 'Arpas · Discipulado' : 'Arpas · Ministerio de alabanza')}</p>`;
  $('#fPerfil').onsubmit = e => {
    e.preventDefault();
    ocupado(e.target.querySelector('button'), async () => {
      const f = Object.fromEntries(new FormData(e.target));
      const cambios = { nombre: f.nombre.trim(), ...(f.instrumento !== undefined ? { instrumento: f.instrumento, ...leerTambien(e.target, f.instrumento) } : {}) };
      const { error } = await sb.from('profiles').update(cambios).eq('id', st.uid);
      if (error) return fallo(error, 'Perfil');
      st.perfil = { ...st.perfil, ...cambios };
      st.perfiles.set(st.uid, st.perfil);
      toast('Perfil actualizado'); rutear();
    });
  };
  if ($('#chkLatino')) $('#chkLatino').onchange = e => { ajustes.latino = e.target.checked; guardarAjustes(); toast('Listo'); };
  if ($('#bCal')) $('#bCal').onclick = () => modalCalendario();
  $('#segTema').onclick = e => {
    const b = e.target.closest('[data-tema]'); if (!b) return;
    ajustes.tema = b.dataset.tema; guardarAjustes(); aplicarTema();
    $('#segTema').querySelectorAll('button').forEach(x => x.classList.toggle('activo', x === b));
  };
  if (ala) pintarMisTonos();
  $('#bClave').onclick = modalNuevaClave;
  $('#bSalir').onclick = e => {
    const otras = cuentas.lista().filter(c => c.id !== st.uid).length;
    if (otras && !confirm('Se cerrará la sesión de esta cuenta y se quitará de este teléfono. Las demás cuentas siguen guardadas.')) return;
    cerrarSesion(e.currentTarget);
  };
  $('#chkProteger').onchange = e => { cuentas.proteger(st.uid, e.target.checked); toast(e.target.checked ? '🔒 Tu cuenta pedirá contraseña' : 'Tu cuenta ya no pedirá contraseña'); };
  $('#bAgregarCuenta').onclick = () => agregarCuenta();
  $('.cuentas-card').onclick = e => {
    const q = e.target.closest('[data-quitar]');
    if (q) { const c = cuentas.lista().find(x => x.id === q.dataset.quitar); if (confirm(`¿Quitar a ${c?.nombre || c?.email || 'esta cuenta'} de este teléfono? Para volver a usarla habrá que entrar con su contraseña.`)) { cuentas.olvidar(q.dataset.quitar); rutear(); } return; }
    const b = e.target.closest('[data-cuenta]'); if (b) cambiarCuenta(b.dataset.cuenta);
  };
  if (ala) {
    $('#bOffline').onclick = e => descargarSinConexion(e.currentTarget);
    pintarIndisp();
  }
  pintarNotif();
  const bi = $('#bInstalar');
  if (bi) bi.onclick = async () => {
    if (st.instalarEvt) { st.instalarEvt.prompt(); st.instalarEvt = null; }
    else toast('Usa el menú ⋮ del navegador → "Instalar app" o "Agregar a pantalla principal"');
  };
}


// =====================================================================
// TONOS POR CANTANTE (Mi perfil y Equipo)
// =====================================================================
async function cargarTonosDe(perfilId) {
  const { data, error } = await conCache('tonosDe:' + perfilId,
    sb.from('tonos_cantante').select('id, tono, notas, updated_at, cancion_id, cancion:canciones(id, titulo, artista, tono_original)').eq('cantante_id', perfilId));
  if (error) throw error;
  return (data || []).filter(t => t.cancion).sort((a, b) => a.cancion.titulo.localeCompare(b.cancion.titulo));
}

const filaTono = (t, extra = '') => `
  <div class="item" data-tono="${t.id}">
    <span class="tono-pill">${esc(tonoTxt(t.tono))}</span>
    <div class="info"><b>${esc(t.cancion.titulo)}</b><small>Original ${esc(tonoTxt(t.cancion.tono_original))}${t.notas ? ' · ' + esc(t.notas) : ''}</small></div>
    ${extra}
  </div>`;

async function pintarMisTonos() {
  const card = $('#cardTonos');
  if (!card) return;
  card.innerHTML = '<b>🎤 Mis tonos</b><p class="ayuda">Cargando…</p>';
  let tonos;
  try { tonos = await cargarTonosDe(st.uid); } catch (e) { card.innerHTML = '<b>🎤 Mis tonos</b><p class="ayuda">No se pudieron cargar.</p>'; return; }
  if (!$('#cardTonos')) return;
  if (!tonos.length && st.perfil.instrumento !== 'voz') { card.remove(); return; }
  card.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center"><b>🎤 Mis tonos (${tonos.length})</b>
      <button class="btn sm" id="bTonos" style="margin:0">✏️ Gestionar</button></div>
    <p class="ayuda" style="margin:4px 0 10px">Cuando te asignen una canción en un día, se usa tu tono guardado. Un administrador también puede ajustarlo.</p>
    <div class="lista">${tonos.map(filaTono).join('') || '<p class="ayuda">Aún no tienes tonos guardados.</p>'}</div>`;
  $('#bTonos').onclick = () => modalTonosDe(st.uid, pintarMisTonos);
  card.querySelectorAll('[data-tono]').forEach(el => (el.onclick = () => modalTonosDe(st.uid, pintarMisTonos, el.dataset.tono)));
}

/** Lista y edita los tonos de un cantante. Lo usa el propio cantante (Mi perfil) o un admin (Equipo). */
async function modalTonosDe(perfilId, alCambiar = () => {}, tonoSel = null) {
  const propio = perfilId === st.uid;
  if (!propio && !esAdmin()) return;
  let tonos, canciones;
  try {
    const [t, rc] = await Promise.all([cargarTonosDe(perfilId), conCache('canciones:min', sb.from('canciones').select('id, titulo, artista, tono_original').order('titulo'))]);
    if (rc.error) throw rc.error;
    tonos = t; canciones = rc.data || [];
  } catch (e) { return fallo(e, 'Tonos'); }
  const body = abrirModal(propio ? 'Mis tonos' : `Tonos de ${nombreDe(perfilId)}`, `
    <p class="ayuda" style="margin-top:0">Toca una canción para cambiar su tono. Se aplica también a los próximos días donde ${propio ? 'te toque' : 'le toque'} cantarla.</p>
    <div class="lista" id="lTonos">${tonos.map(t => filaTono(t, `<button class="btn-ico" data-borrar="${t.id}" aria-label="Eliminar">🗑️</button>`)).join('') || '<p class="ayuda">Aún no hay tonos guardados.</p>'}</div>
    <form id="fTonoDe" style="margin-top:12px">
      <label>Canción</label>
      <div id="bcTono">${htmlBuscadorCanciones()}</div>
      <div class="fila">
        <div><label>Tono</label><select name="tono" required>${opcionesTono('', TODOS_LOS_TONOS, 'Elige…')}</select></div>
        <div><label>Original</label><input id="tOrig" disabled value="—"></div>
      </div>
      <label>Nota (opcional)</label><input name="notas" maxlength="200" placeholder="Ej: con capo 2, baja en el puente">
      <button class="btn prim blk">Guardar tono</button>
    </form>`);
  const form = $('#fTonoDe', body);
  const precargar = () => {
    const c = canciones.find(x => x.id === form.cancion_id.value);
    const t = tonos.find(x => x.cancion_id === form.cancion_id.value);
    $('#tOrig', body).value = c ? tonoTxt(c.tono_original) : '—';
    form.tono.value = t?.tono || c?.tono_original || '';
    form.notas.value = t?.notas || '';
  };
  const conTono = new Map(tonos.map(t => [t.cancion_id, t]));
  const bc = iniciarBuscadorCanciones($('#bcTono', body), canciones, {
    etiqueta: c => (conTono.has(c.id) ? `🎤 guardado en ${tonoTxt(conTono.get(c.id).tono)}` : ''),
    alElegir: precargar,
  });
  const elegir = id => {
    const t = tonos.find(x => x.id === id); if (!t) return;
    bc.elegir(t.cancion_id);
    form.scrollIntoView({ behavior: 'smooth', block: 'end' }); form.tono.focus();
  };
  if (tonoSel) elegir(tonoSel);
  $('#lTonos', body).onclick = async e => {
    const b = e.target.closest('[data-borrar]');
    if (b) {
      if (!confirm('¿Eliminar este tono guardado?')) return;
      const { error } = await sb.from('tonos_cantante').delete().eq('id', b.dataset.borrar);
      if (error) return fallo(error, 'Tono');
      toast('Tono eliminado'); cerrarModal(); alCambiar(); return;
    }
    const fila = e.target.closest('[data-tono]');
    if (fila) elegir(fila.dataset.tono);
  };
  form.onsubmit = e => {
    e.preventDefault();
    ocupado(form.querySelector('button'), async () => {
      const f = Object.fromEntries(new FormData(form));
      if (!f.cancion_id) return toast('Busca y elige una canción', true);
      const { error } = await sb.from('tonos_cantante').upsert(
        { cancion_id: f.cancion_id, cantante_id: perfilId, tono: f.tono, notas: f.notas.trim() || null },
        { onConflict: 'cancion_id,cantante_id' });
      if (error) return fallo(error, 'Tono');
      toast('Tono guardado · aplicado a los próximos días'); cerrarModal(); alCambiar();
    });
  };
}

// =====================================================================
// MENCIONES
// =====================================================================
const RX_MEN = /@\[([^\]]+)\]\((grupo|[0-9a-f-]{36})\)/g;
const GRUPOS_MEN = { todos: 'Todos los del día', voces: 'Voces del día', musicos: 'Músicos del día', admins: 'Administradores', pendientes: 'Sin confirmar del día' };

function enGrupo(g, s) {
  if (g === 'admins') return esAdmin();
  const mias = (s?.asignaciones || []).filter(a => a.perfil_id === st.uid);
  if (g === 'todos') return mias.length > 0;
  if (g === 'voces') return mias.some(a => a.rol === 'voz');
  if (g === 'musicos') return mias.some(a => a.rol !== 'voz');
  if (g === 'pendientes') return mias.some(a => SIN_CONFIRMAR.includes(a.estado));
  return false;
}
const esParaMi = (n, id, s) => id === st.uid || (id === 'grupo' && enGrupo(n, s));
function textoConMenciones(t, s) {
  return esc(t).replace(RX_MEN, (_, n, id) => `<span class="mencion${esParaMi(n, id, s) ? ' a-mi' : ''}${id === 'grupo' ? ' grupo' : ''}">@${n}</span>`);
}
const mencionaA = (t, s) => [...String(t || '').matchAll(RX_MEN)].some(m => esParaMi(m[1], m[2], s));

async function iniciarGlobal() {
  if (st.canalGlobal) { sb.removeChannel(st.canalGlobal); st.canalGlobal = null; }
  if (!navigator.onLine) return;
  const r = await sb.from('menciones').select('id', { count: 'exact', head: true }).eq('perfil_id', st.uid).is('leido_at', null);
  st.faltaV7 = !!r.error && !esErrorRed(r.error);
  if (r.error) return;
  ponerBadgeMen(r.count || 0, !!r.count);
  st.canalGlobal = sb.channel('menciones-' + st.uid)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'menciones', filter: `perfil_id=eq.${st.uid}` }, async ({ new: m }) => {
      const { data } = await sb.from('mensajes_evento').select('*').eq('id', m.mensaje_id).maybeSingle();
      if (data && location.hash.startsWith('#/dia/' + data.setlist_id)) {
        await sb.from('menciones').update({ leido_at: new Date().toISOString() }).eq('id', m.id);
        return;
      }
      ponerBadgeMen(st.menNoLeidas + 1, true);
      if (data) aviso(data.para_id ? `🔒 Mensaje privado de ${nombreDe(data.autor_id)} · toca para ver` : `💬 ${nombreDe(data.autor_id)} te mencionó · toca para ver`, `#/dia/${data.setlist_id}?men=${m.mensaje_id}`);
    })
    .subscribe();
}

function ponerBadgeMen(n, animar = false) {
  st.menNoLeidas = Math.max(0, n);
  document.querySelectorAll('.men-badge').forEach(b => {
    b.hidden = !st.menNoLeidas;
    b.textContent = st.menNoLeidas > 9 ? '9+' : st.menNoLeidas;
    if (animar) { b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop'); }
  });
  if (animar) document.querySelectorAll('.campana').forEach(c => { c.classList.remove('sonando'); void c.offsetWidth; c.classList.add('sonando'); });
}

async function marcarLeidas(setId) {
  if (st.faltaV7 || !navigator.onLine) return;
  const { data } = await sb.from('menciones').select('id, mensaje:mensajes_evento!inner(setlist_id)')
    .eq('perfil_id', st.uid).is('leido_at', null).eq('mensaje.setlist_id', setId);
  if (!data?.length) return;
  const { error } = await sb.from('menciones').update({ leido_at: new Date().toISOString() }).in('id', data.map(m => m.id));
  if (!error) ponerBadgeMen(st.menNoLeidas - data.length);
}

/** Aviso que baja desde arriba; al tocarlo lleva a href. */
function aviso(msg, href) {
  const a = document.createElement('a');
  a.className = 'aviso-top'; a.href = href; a.textContent = msg;
  document.body.appendChild(a);
  navigator.vibrate?.(40);
  requestAnimationFrame(() => requestAnimationFrame(() => a.classList.add('ver')));
  const quitar = () => { a.classList.remove('ver'); setTimeout(() => a.remove(), 400); };
  a.addEventListener('click', quitar);
  setTimeout(quitar, 5500);
}

async function modalMenciones() {
  if (st.faltaV7) return toast(esAdmin() ? 'Ejecuta supabase/007_menciones_push.sql en Supabase' : 'Las menciones aún no están activadas', true);
  abrirModal('Menciones', '<div class="spinner"></div>');
  const { data, error } = await conCache('menciones', sb.from('menciones')
    .select('id, leido_at, created_at, mensaje:mensajes_evento(*, setlist:setlists(titulo, fecha))')
    .eq('perfil_id', st.uid).order('created_at', { ascending: false }).limit(40));
  if (!dlg.open) return;
  if (error) { abrirModal('Menciones', '<div class="vacio">No se pudieron cargar las menciones.</div>'); return; }
  const lista = (data || []).filter(m => m.mensaje);
  const noLeidas = lista.filter(m => !m.leido_at).length;
  const body = abrirModal('Menciones', `
    ${noLeidas ? '<button class="btn sm" data-todas style="margin-bottom:10px">✓ Marcar todas como leídas</button>' : ''}
    <div class="men-lista">${lista.map(m => `
      <a class="men-item${m.leido_at ? '' : ' no-leida'}" href="#/dia/${m.mensaje.setlist_id}?men=${m.mensaje.id}">
        <span class="avatar sm">${esc(iniciales(nombreDe(m.mensaje.autor_id)))}</span>
        <span class="info">
          <span class="quien"><b>${m.mensaje.para_id ? '🔒 ' : ''}${esc(nombreDe(m.mensaje.autor_id))}</b><small>${esc(haceCuanto(m.created_at))}</small></span>
          <span class="donde">${esc(m.mensaje.setlist?.titulo || 'Chat del día')}${m.mensaje.setlist?.fecha ? ' · ' + esc(fmtCorta(m.mensaje.setlist.fecha)) : ''}</span>
          <span class="txt">${textoConMenciones(m.mensaje.texto, null)}</span>
        </span>
      </a>`).join('') || '<div class="vacio"><span class="grande">💬</span>Nadie te ha mencionado todavía.<br><small>Cuando alguien escriba @ con tu nombre en un chat, aparecerá aquí.</small></div>'}</div>`);
  body.onclick = async e => {
    if (e.target.closest('.men-item')) return cerrarModal();
    if (!e.target.closest('[data-todas]')) return;
    const { error: e2 } = await sb.from('menciones').update({ leido_at: new Date().toISOString() }).eq('perfil_id', st.uid).is('leido_at', null);
    if (e2) return fallo(e2, 'Menciones');
    ponerBadgeMen(0); toast('Listo'); cerrarModal();
  };
  dlg.addEventListener('close', () => (body.onclick = null), { once: true });
}

document.addEventListener('click', e => { if (e.target.closest('[data-men]')) modalMenciones(); });

// =====================================================================
// HISTORIAL DE CANCIONES
// =====================================================================
async function cargarHistorial() {
  if (st.historial && Date.now() - st.historialT < 60000) return st.historial;
  const { data, error } = await conCache('historial', sb.from('historial_canciones').select('*'));
  st.historial = new Map((error ? [] : data || []).map(h => [h.cancion_id, h]));
  st.historialT = Date.now();
  return st.historial;
}
function haceDias(iso) {
  if (!iso) return null;
  const a = new Date(claveDia(new Date(iso)) + 'T00:00'), b = new Date(claveDia(new Date()) + 'T00:00');
  return Math.round((b - a) / 864e5);
}
function txtUltima(iso) {
  const d = haceDias(iso);
  if (d == null) return 'Nunca se ha cantado';
  if (d <= 0) return 'Hoy';
  if (d === 1) return 'Ayer';
  if (d < 14) return `Hace ${d} días`;
  if (d < 60) return `Hace ${Math.round(d / 7)} semanas`;
  const m = Math.round(d / 30);
  return m < 12 ? `Hace ${m} meses` : 'Hace más de un año';
}
/** reciente (< 3 semanas) · media · fria (> 3 meses) · nueva (nunca) */
const frescura = h => { const d = haceDias(h?.ultima_vez); return d == null ? 'nueva' : d < 21 ? 'reciente' : d < 90 ? 'media' : 'fria'; };

// =====================================================================
// INDISPONIBILIDAD
// =====================================================================
async function cargarIndisp(desde, hasta) {
  if (st.faltaV7) return [];
  const { data, error } = await conCache(`indisp:${desde}:${hasta}`, sb.from('indisponibilidad')
    .select('perfil_id, desde, hasta, motivo').lte('desde', hasta).gte('hasta', desde));
  return error ? [] : data || [];
}
const fmtDiaK = k => new Date(k + 'T00:00').toLocaleDateString('es-PA', { weekday: 'short', day: 'numeric', month: 'short' }).replace(/\./g, '');
const fmtRango = (d, h) => (d === h ? fmtDiaK(d) : `${fmtDiaK(d)} → ${fmtDiaK(h)}`);

async function pintarIndisp() {
  let box = $('#cardIndisp');
  if (!box) return;
  const hoyK = claveDia(new Date());
  const { data, error } = await sb.from('indisponibilidad').select('*').eq('perfil_id', st.uid).gte('hasta', hoyK).order('desde');
  box = $('#cardIndisp');
  if (!box) return;
  if (error) {
    box.innerHTML = esErrorRed(error) || !esAdmin() ? ''
      : '<div class="card" style="border-color:var(--peligro)">⚠️ Para activar menciones, fechas no disponibles y notificaciones ejecuta <b>supabase/007_menciones_push.sql</b> en Supabase → SQL Editor.</div>';
    return;
  }
  box.innerHTML = `<div class="card">
    <b>🚫 Fechas que no puedo servir</b>
    <p class="ayuda" style="margin:4px 0 10px">Los administradores lo verán al armar el equipo de cada día.</p>
    <div class="indisp-lista">${data.map(i => `<div class="indisp-item">
      <span class="rango">${esc(fmtRango(i.desde, i.hasta))}</span><small>${esc(i.motivo || '')}</small>
      <button class="x" data-ind="${i.id}" aria-label="Quitar">✕</button></div>`).join('') || '<p class="ayuda" style="margin:0 0 6px">No tienes fechas marcadas.</p>'}</div>
    <form id="fIndisp">
      <div class="fila"><div><label>Desde</label><input type="date" name="desde" required min="${hoyK}"></div>
        <div><label>Hasta</label><input type="date" name="hasta" required min="${hoyK}"></div></div>
      <label>Motivo (opcional)</label><input name="motivo" maxlength="120" placeholder="Viaje, trabajo…">
      <button class="btn prim blk" style="margin-top:12px">Agregar fechas</button>
    </form></div>`;
  const f = box.querySelector('#fIndisp');
  if (!f) return;
  f.desde.onchange = () => { f.hasta.min = f.desde.value; if (!f.hasta.value || f.hasta.value < f.desde.value) f.hasta.value = f.desde.value; };
  f.onsubmit = e => {
    e.preventDefault();
    ocupado(f.querySelector('button'), async () => {
      const { error: e2 } = await sb.from('indisponibilidad').insert({ desde: f.desde.value, hasta: f.hasta.value, motivo: f.motivo.value.trim() || null });
      if (e2) return fallo(e2, 'Fechas');
      toast('Fechas guardadas'); pintarIndisp();
    });
  };
  box.querySelector('.indisp-lista').onclick = async e => {
    const b = e.target.closest('[data-ind]');
    if (!b) return;
    b.closest('.indisp-item').classList.add('saliendo');
    const { error: e2 } = await sb.from('indisponibilidad').delete().eq('id', b.dataset.ind);
    if (e2) return fallo(e2, 'Fechas');
    setTimeout(pintarIndisp, 250);
  };
}

// =====================================================================
// NOTIFICACIONES PUSH
// =====================================================================
const PUSH_TIPOS = {
  asignacion: ['🙋', 'Cuando me asignan a un día'],
  recordatorio: ['⏰', 'Recordatorio un día antes'],
  mencion: ['💬', 'Cuando me mencionan en un chat'],
  en_vivo: ['🔴', 'Cuando empieza un en vivo donde sirvo'],
  muro: ['📣', 'Nuevas publicaciones en el muro'],
};
const PUSH_DEF = { asignacion: true, recordatorio: true, mencion: true, en_vivo: true, muro: false };
// Discipulado (los manda la función avisos-disc; ver 018_disc_notificaciones.sql)
const PUSH_TIPOS_D = {
  d_devocional: ['📖', 'Tu devocional de hoy (7:00 a.m.)'],
  d_racha: ['🔥', 'Recordatorio para no perder la racha (8:00 p.m.)'],
  d_mentoria: ['🤝', 'Mentorías: nuevas, cambios y 2 horas antes'],
  d_respuestas: ['💬', 'Respuestas y comentarios a lo que publico'],
  d_mentor: ['🙏', 'Como mentor: lo que me comparten y propuestas de fecha'],
  d_solicitudes: ['🔑', 'Solicitudes de acceso nuevas'],
};
const PUSH_DEF_D = { d_devocional: true, d_racha: true, d_mentoria: true, d_respuestas: true, d_mentor: true, d_solicitudes: true };
const tiposPush = () => {
  if (st.modulo !== 'discipulado') return [PUSH_TIPOS, PUSH_DEF];
  const t = { ...PUSH_TIPOS_D };
  if (discRol() === 'discipulo') delete t.d_mentor;
  if (!(esAdmin() || discRol() === 'pastor')) delete t.d_solicitudes;
  return [t, PUSH_DEF_D];
};
const pushSoportado = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const b64aU8 = b => { const p = '='.repeat((4 - b.length % 4) % 4); return Uint8Array.from(atob((b + p).replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)); };
const nombreDispositivo = () => (/iphone|ipad/i.test(navigator.userAgent) ? 'iPhone' : /android/i.test(navigator.userAgent) ? 'Android' : 'Computadora');

async function miSuscripcion() {
  if (!pushSoportado()) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ? reg.pushManager.getSubscription() : null;
}
async function activarPush() {
  if (!VAPID_PUBLIC_KEY) throw new Error('Falta configurar VAPID_PUBLIC_KEY en js/config.js');
  if (await Notification.requestPermission() !== 'granted') throw new Error('No diste permiso para notificaciones');
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription() || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64aU8(VAPID_PUBLIC_KEY) });
  const j = sub.toJSON();
  await sb.from('push_suscripciones').delete().eq('endpoint', j.endpoint);
  const { error } = await sb.from('push_suscripciones').insert({ endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, dispositivo: nombreDispositivo() });
  if (error) throw error;
}
async function desactivarPush() {
  const sub = await miSuscripcion();
  if (!sub) return;
  await sb.from('push_suscripciones').delete().eq('endpoint', sub.endpoint);
  // Si otras cuentas usan este celular, no apagar el permiso del teléfono: solo quitar esta cuenta
  if (!cuentas.lista().some(c => c.id !== st.uid)) await sub.unsubscribe();
}
// ¿Este celular recibe avisos de la cuenta actual?
async function pushMio() {
  const sub = await miSuscripcion();
  if (!sub) return false;
  const { data } = await sb.from('push_suscripciones').select('id').eq('endpoint', sub.endpoint).limit(1);
  return !!data?.length;
}
async function quitarPushMio() {
  try { const sub = await miSuscripcion(); if (sub) await sb.from('push_suscripciones').delete().eq('endpoint', sub.endpoint); } catch { /* nada */ }
}
// Al cambiar a otra cuenta en un celular que ya tiene avisos activados, se activan también para ella
async function pushParaCuentaNueva() {
  try {
    if (!pushSoportado() || Notification.permission !== 'granted' || cuentas.lista().length < 2) return;
    const sub = await miSuscripcion();
    if (!sub || await pushMio()) return;
    const j = sub.toJSON();
    await sb.from('push_suscripciones').insert({ endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, dispositivo: nombreDispositivo() });
  } catch { /* si falta el script 022, sigue igual */ }
}

async function pintarNotif() {
  const box = $('#cardNotif');
  if (!box) return;
  if (st.faltaV7 && st.modulo !== 'discipulado') { box.innerHTML = ''; return; }
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  let estado;
  if (!pushSoportado()) estado = ios && !standalone ? 'ios' : 'no';
  else if (Notification.permission === 'denied') estado = 'bloq';
  else estado = (await pushMio().catch(() => false)) ? 'on' : 'off';
  if (!$('#cardNotif')) return;
  const [TIPOS, DEF] = tiposPush();
  const prefs = { ...DEF, ...(st.perfil.notif || {}) };
  const ETIQ = { on: 'Activas aquí', off: 'Apagadas', bloq: 'Bloqueadas', ios: 'Instala la app', no: 'No disponible' };
  box.innerHTML = `<div class="card notif">
    <div class="notif-h"><b>🔔 Notificaciones</b><span class="estado-push ${estado}">${ETIQ[estado]}</span></div>
    ${estado === 'ios' ? '<p class="ayuda">En iPhone llegan solo con la app instalada en la pantalla de inicio (iOS 16.4 o más). Instálala y vuelve aquí.</p>' : ''}
    ${estado === 'bloq' ? '<p class="ayuda">Las bloqueaste en este navegador. Permítelas en los ajustes del sitio y vuelve a abrir la app.</p>' : ''}
    ${estado === 'no' ? '<p class="ayuda">Este navegador no permite notificaciones.</p>' : ''}
    ${estado === 'off' ? '<p class="ayuda" style="margin-bottom:0">Recibe avisos aunque la app esté cerrada.</p><button class="btn prim blk" data-push="on" style="margin-top:10px">Activar en este celular</button>' : ''}
    ${'notif' in st.perfil ? `<div class="prefs">${Object.entries(TIPOS).map(([k, [ico, txt]]) =>
      `<label class="switch"><span>${ico} ${txt}</span><input type="checkbox" data-pref="${k}" ${prefs[k] ? 'checked' : ''}><i></i></label>`).join('')}</div>` : ''}
    ${estado === 'on' ? '<div class="fila" style="margin-top:12px"><button class="btn sm" data-push="prueba">Enviar prueba</button><button class="btn sm peligro" data-push="off">Apagar aquí</button></div>' : ''}
  </div>`;
  box.onclick = async e => {
    const b = e.target.closest('[data-push]');
    if (!b) return;
    const txt = b.textContent; b.disabled = true; b.textContent = '…';
    try {
      if (b.dataset.push === 'on') { await activarPush(); toast('🔔 Notificaciones activadas'); }
      else if (b.dataset.push === 'off') { await desactivarPush(); toast('Notificaciones apagadas en este celular'); }
      else {
        const { data, error } = await sb.functions.invoke('push', { body: { tipo: 'prueba' } });
        if (error) throw error;
        toast(data?.enviados ? 'Enviada · revisa tu celular' : 'No se encontró este celular, actívalas de nuevo', !data?.enviados);
      }
    } catch (err) { fallo(err, 'Notificaciones'); }
    b.disabled = false; b.textContent = txt;
    pintarNotif();
  };
  box.onchange = async e => {
    const c = e.target.closest('[data-pref]');
    if (!c) return;
    const notif = { ...(st.perfil.notif || {}), [c.dataset.pref]: c.checked };
    const { error } = await sb.from('profiles').update({ notif }).eq('id', st.uid);
    if (error) { c.checked = !c.checked; return fallo(error, 'Preferencias'); }
    st.perfil = { ...st.perfil, notif }; st.perfiles.set(st.uid, st.perfil);
  };
}

// =====================================================================
// MÓDULO DISCIPULADO (js/discipulado.js)
// =====================================================================
const disc = crearDiscipulado({
  sb, st, app, $, esc, toast, fallo, abrirModal, cerrarModal, ocupado, encabezado, iniciales, nombreDe, haceCuanto, conCache,
  modalCalendario, modalAccesos, discRol, esAdmin, rutear, comprimirImagen,
  recargarPerfiles: async () => { await cargarModulos(); await cargarPerfiles(); },
});

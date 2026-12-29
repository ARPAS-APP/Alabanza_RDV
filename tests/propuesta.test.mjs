process.env.TZ = 'America/Panama';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const src = readFileSync(fileURLToPath(new URL('../js/app.js', import.meta.url)), 'utf8');
const ini = src.indexOf('// >>> PROPUESTA (funciones puras)');
const fin = src.indexOf('// <<< PROPUESTA');
assert.ok(ini >= 0 && fin > ini, 'marcadores PROPUESTA no encontrados en js/app.js');
const PROP = new Function(src.slice(ini, fin) + '\nreturn PROP;')();

// --- datos de ejemplo ---
const dom = (d) => `${d}T15:30:00.000Z`; // domingo 10:30 Panamá
const mie = (d) => `${d}T01:00:00.000Z`; // miércoles 20:00 Panamá = 01:00Z del día siguiente
const asig = (perfil_id, rol, dirige = false) => ({ perfil_id, rol, estado: 'pendiente', dirige });
let n = 0;
const dia = (fecha, tipo, asignaciones = []) => ({ id: `s${++n}`, fecha, tipo_evento_id: tipo, asignaciones, items: [] });

const perfiles = [
  { id: 'v1', nombre: 'Ana', instrumento: 'voz' },
  { id: 'v2', nombre: 'Beto', instrumento: 'voz' },
  { id: 'v3', nombre: 'Carla', instrumento: 'voz' },
  { id: 'v4', nombre: 'Dani', instrumento: 'voz' },
  { id: 'p1', nombre: 'Elena', instrumento: 'piano' },
  { id: 'b1', nombre: 'Fede', instrumento: 'bajo' },
  { id: 'b2', nombre: 'Gabi', instrumento: 'bajo' },
];

// 3 meses de domingos: Voz x3 (una vez x2), Piano x1, Bajo x1; miércoles: Voz x2
function historia() {
  const h = [];
  const domingos = ['2026-09-06', '2026-09-13', '2026-09-20', '2026-09-27', '2026-10-04', '2026-10-11', '2026-10-18', '2026-10-25', '2026-11-01', '2026-11-08', '2026-11-15', '2026-11-22'];
  domingos.forEach((d, i) => {
    const voces = i === 3 ? ['v1', 'v2'] : [['v1', 'v2', 'v3'], ['v2', 'v3', 'v4'], ['v3', 'v4', 'v1'], ['v4', 'v1', 'v2']][i % 4];
    h.push(dia(dom(d), 'dom', [
      ...voces.map((v, k) => asig(v, 'voz', k === 0)),
      asig('p1', 'piano'),
      asig('b1', 'bajo'),
    ]));
  });
  ['2026-09-09', '2026-09-16', '2026-09-23'].forEach((d) => {
    h.push(dia(`${d}T20:00:00.000-05:00`, 'mie', [asig('v1', 'voz', true), asig('v2', 'voz')]));
  });
  return h;
}
const domingosDic = ['2026-12-06', '2026-12-13', '2026-12-20', '2026-12-27'];
const diasDic = () => domingosDic.map((d) => dia(dom(d), 'dom'));
const cuenta = (res, id) => Object.values(res).filter((ps) => ps.some((p) => p.perfil_id === id)).length;

test('plantilla toma la moda por tipo y rol', () => {
  assert.deepEqual(PROP.plantillaEquipo(historia()), { dom: { voz: 3, piano: 1, bajo: 1 }, mie: { voz: 2 } });
});

test('reparte parejo: menos días en el mes gana', () => {
  const dias = diasDic();
  const res = PROP.proponerEquipo({ dias, hist: historia(), perfiles, indisp: [] });
  const cargas = ['v1', 'v2', 'v3', 'v4'].map((id) => cuenta(res, id));
  assert.ok(Math.max(...cargas) - Math.min(...cargas) <= 1, `cargas ${cargas}`);
  dias.forEach((d) => assert.equal(res[d.id].filter((p) => p.rol === 'voz').length, 3));
});

test('nunca a alguien No disponible', () => {
  const dias = diasDic();
  const indisp = [{ perfil_id: 'v1', desde: '2026-12-10', hasta: '2026-12-14', motivo: 'viaje' }];
  const res = PROP.proponerEquipo({ dias, hist: historia(), perfiles, indisp });
  assert.ok(!res[dias[1].id].some((p) => p.perfil_id === 'v1'));
});

test('nadie en dos roles el mismo día', () => {
  const hist = historia();
  hist.push(dia(dom('2026-11-29'), 'dom', [asig('b1', 'voz', true), asig('v2', 'voz'), asig('v3', 'voz'), asig('p1', 'piano'), asig('b1', 'bajo')]));
  const dias = diasDic();
  const res = PROP.proponerEquipo({ dias, hist, perfiles, indisp: [] });
  dias.forEach((d) => {
    const ids = res[d.id].map((p) => p.perfil_id).filter(Boolean);
    assert.equal(new Set(ids).size, ids.length);
  });
});

test('completa con instrumento del perfil y marca nuevo', () => {
  const dias = [dia(dom('2026-12-06'), 'dom')];
  const indisp = [{ perfil_id: 'b1', desde: '2026-12-06', hasta: '2026-12-06', motivo: '' }];
  const res = PROP.proponerEquipo({ dias, hist: historia(), perfiles, indisp });
  const bajo = res[dias[0].id].find((p) => p.rol === 'bajo');
  assert.equal(bajo.perfil_id, 'b2');
  assert.equal(bajo.nuevo, true);

  const sinBajos = perfiles.filter((p) => p.instrumento !== 'bajo' || p.id === 'b1');
  const res2 = PROP.proponerEquipo({ dias, hist: historia(), perfiles: sinBajos, indisp });
  const falta = res2[dias[0].id].find((p) => p.rol === 'bajo');
  assert.equal(falta.perfil_id, null);
  assert.equal(falta.rol, 'bajo');
});

test('dirige rota entre quienes ya dirigieron', () => {
  const hist = [];
  ['2026-10-04', '2026-10-11'].forEach((d, i) => hist.push(dia(dom(d), 'dom', [asig(i ? 'v2' : 'v1', 'voz', true), asig(i ? 'v1' : 'v2', 'voz')])));
  const dias = diasDic();
  const res = PROP.proponerEquipo({ dias, hist, perfiles, indisp: [] });
  const dirigen = dias.map((d) => res[d.id].filter((p) => p.dirige));
  dirigen.forEach((a) => assert.equal(a.length, 1));
  const por = {};
  dirigen.forEach((a) => { por[a[0].perfil_id] = (por[a[0].perfil_id] || 0) + 1; });
  assert.deepEqual(por, { v1: 2, v2: 2 });
});

test('respeta lo ya asignado', () => {
  const dias = diasDic();
  dias[0].asignaciones = [asig('v1', 'voz', true)];
  const res = PROP.proponerEquipo({ dias, hist: historia(), perfiles, indisp: [] });
  const voces = res[dias[0].id].filter((p) => p.rol === 'voz');
  assert.equal(voces.length, 3);
  const ana = voces.find((p) => p.perfil_id === 'v1');
  assert.equal(ana.fijo, true);
  assert.equal(ana.dirige, true);
  assert.equal(voces.filter((p) => p.fijo).length, 1);
  assert.equal(voces.filter((p) => p.dirige).length, 1);
  // Ana cuenta en la carga: no queda con más días que el resto
  const cargas = ['v1', 'v2', 'v3', 'v4'].map((id) => cuenta(res, id));
  assert.ok(Math.max(...cargas) - Math.min(...cargas) <= 1, `cargas ${cargas}`);
});

test('tipo sin historia queda vacío', () => {
  const dias = [dia(dom('2026-12-06'), 'esp')];
  const res = PROP.proponerEquipo({ dias, hist: historia(), perfiles, indisp: [] });
  assert.deepEqual(res[dias[0].id], []);
});

test('dia de 20:00 cuenta como su fecha local', () => {
  assert.equal(PROP.diaLocal('2027-01-07T01:00:00.000Z'), '2027-01-06');
  const dias = [dia('2027-01-07T01:00:00.000Z', 'mie')];
  const indisp = [{ perfil_id: 'v1', desde: '2027-01-06', hasta: '2027-01-06', motivo: '' }];
  const res = PROP.proponerEquipo({ dias, hist: historia(), perfiles, indisp });
  assert.ok(!res[dias[0].id].some((p) => p.perfil_id === 'v1'));
  assert.equal(res[dias[0].id].filter((p) => p.perfil_id).length, 2);
});

test('plantilla: un rol ocasional no entra', () => {
  const h = ['2026-11-01', '2026-11-08', '2026-11-15', '2026-11-22'].map((d, i) => dia(dom(d), 'dom', [
    asig('v1', 'voz', true), asig('v2', 'voz'), asig('p1', 'piano'),
    ...(i === 0 ? [asig('b1', 'bateria')] : []),
  ]));
  assert.deepEqual(PROP.plantillaEquipo(h), { dom: { voz: 2, piano: 1 } });
});

// --- repertorio ---
const tiposR = [
  { id: 'dom', dia_semana: 0, max_canciones: 10, backups: 2 },
  { id: 'mie', dia_semana: 3, max_canciones: 3, backups: 0 },
  { id: 'esp', dia_semana: 5, max_canciones: null, backups: 0 },
];
const tonosOrig = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const pad = (i) => String(i).padStart(2, '0');
function catalogo(nR = 40, nL = 30) {
  const c = [];
  for (let i = 1; i <= nR; i++) c.push({ id: `r${pad(i)}`, titulo: `r${pad(i)}`, tono_original: tonosOrig[i % 7], ritmo: 'rapida' });
  for (let i = 1; i <= nL; i++) c.push({ id: `l${pad(i)}`, titulo: `l${pad(i)}`, tono_original: tonosOrig[i % 7], ritmo: 'lenta' });
  return c;
}
const historialDe = (canciones, ultima_vez = '2026-09-01T15:30:00.000Z', veces_90d = 1) =>
  canciones.map((c) => ({ cancion_id: c.id, ultima_vez, veces_90d }));
// Domingos con 9, 10, 12, 10 canciones (~60 % rápidas); miércoles con 2, 3, 3.
function histItemsR() {
  const items = [];
  let k = 0;
  [['2026-11-01', 9], ['2026-11-08', 10], ['2026-11-15', 12], ['2026-11-22', 10]].forEach(([d, cant], j) => {
    for (let i = 0; i < cant; i++) {
      items.push({ setlist_id: `hd${j}`, fecha: dom(d), tipo_evento_id: 'dom', cancion_id: `h${k}`, cantante_id: 'v3', ritmo: k % 5 < 3 ? 'rapida' : 'lenta' });
      k++;
    }
  });
  [['2026-11-05', 2], ['2026-11-12', 3], ['2026-11-19', 3]].forEach(([d, cant], j) => {
    for (let i = 0; i < cant; i++) items.push({ setlist_id: `hm${j}`, fecha: mie(d), tipo_evento_id: 'mie', cancion_id: `hm${j}_${i}`, cantante_id: 'v3', ritmo: 'rapida' });
  });
  return items;
}
const voz = (perfil_id, dirige = false) => ({ perfil_id, rol: 'voz', dirige, nuevo: false, fijo: false });
const equipoDe = (dias, voces, dirige = voces[0]) => Object.fromEntries(dias.map((d) => [d.id, [
  ...voces.map((v) => voz(v, v === dirige)),
  { perfil_id: 'p1', rol: 'piano', dirige: false, nuevo: false, fijo: false },
]]));
function repertorio(o = {}) {
  const dias = o.dias || diasDic();
  const canciones = o.canciones || catalogo();
  return PROP.proponerRepertorio({
    dias,
    equipo: o.equipo || equipoDe(dias, ['v1', 'v2']),
    tipos: o.tipos || tiposR,
    canciones,
    historial: o.historial || historialDe(canciones),
    histItems: o.histItems || histItemsR(),
    tonos: o.tonos || [],
  });
}
const todas = (res) => Object.values(res).flat().map((p) => p.cancion_id);

test('cantidad = mediana de la historia, con tope', () => {
  const dias = [dia(dom('2026-12-06'), 'dom'), dia(mie('2026-12-09'), 'mie')];
  const res = repertorio({ dias });
  assert.equal(res[dias[0].id].length, 10);
  assert.equal(res[dias[1].id].length, 3);
  const tipos = tiposR.map((t) => (t.id === 'dom' ? { ...t, max_canciones: 8 } : t));
  assert.equal(repertorio({ dias, tipos })[dias[0].id].length, 8);
});

test('sin 024 usa topes por día de la semana', () => {
  assert.deepEqual(PROP.topesDe({ dia_semana: 0 }), { max: 10, backups: 2 });
  assert.deepEqual(PROP.topesDe({ dia_semana: 3 }), { max: 3, backups: 0 });
  assert.deepEqual(PROP.topesDe({ dia_semana: 0, max_canciones: 7, backups: 1 }), { max: 7, backups: 1 });
});

test('backup: las 2 últimas, 1 rápida y 1 lenta', () => {
  const dias = [dia(dom('2026-12-06'), 'dom')];
  const piezas = repertorio({ dias })[dias[0].id];
  assert.equal(piezas.length, 10);
  assert.deepEqual(piezas.slice(-2).map((p) => [p.backup, p.ritmo]), [[true, 'rapida'], [true, 'lenta']]);
  assert.ok(piezas.slice(0, 8).every((p) => p.backup === false));
});

test('mezcla rápidas/lentas como la historia', () => {
  const dias = [dia(dom('2026-12-06'), 'dom')];
  const piezas = repertorio({ dias })[dias[0].id];
  assert.deepEqual(piezas.slice(0, 8).map((p) => p.ritmo), ['rapida', 'rapida', 'rapida', 'rapida', 'rapida', 'lenta', 'lenta', 'lenta']);
});

test('no repite en el mes ni usa lo de las últimas 4 semanas', () => {
  const canciones = catalogo();
  // las demás con muchas veces en 90 días: sin la regla de 4 semanas, las recientes ganarían
  const historial = historialDe(canciones, '2026-09-01T15:30:00.000Z', 9).map((h) =>
    (['r01', 'r02', 'r03', 'r04', 'r05'].includes(h.cancion_id) ? { ...h, ultima_vez: '2026-11-22T15:30:00.000Z', veces_90d: 0 } : h));
  const dias = diasDic();
  const res = repertorio({ dias, canciones, historial });
  const ids = todas(res);
  assert.equal(new Set(ids).size, ids.length);
  const ult = Object.fromEntries(historial.map((h) => [h.cancion_id, h.ultima_vez]));
  dias.forEach((d) => res[d.id].forEach((p) => {
    const dif = (Date.parse(PROP.diaLocal(d.fecha)) - Date.parse(PROP.diaLocal(ult[p.cancion_id]))) / 864e5;
    assert.ok(dif >= 28, `${p.cancion_id} el ${d.fecha} (${dif} días)`);
  }));
  // a los 28 días justos ya vuelve a ser elegible
  assert.ok(res[dias[2].id].some((p) => p.cancion_id === 'r01'));
});

test('máximo una nunca cantada por día', () => {
  const base = catalogo();
  const nuevas = [1, 2, 3, 4, 5].map((i) => ({ id: `n${i}`, titulo: `n${i}`, tono_original: 'C', ritmo: i % 2 ? 'rapida' : 'lenta' }));
  const res = repertorio({ canciones: [...base, ...nuevas], historial: historialDe(base) });
  Object.values(res).forEach((ps) => assert.ok(ps.filter((p) => p.nueva).length <= 1));
  assert.ok(Object.values(res).some((ps) => ps.some((p) => p.nueva && p.cancion_id.startsWith('n'))));
  Object.values(res).flat().filter((p) => !p.cancion_id.startsWith('n')).forEach((p) => assert.equal(p.nueva, false));
});

test('reparte entre las voces, prefiere su tono guardado', () => {
  const dias = [dia(dom('2026-12-06'), 'dom')];
  const histItems = [...histItemsR(), { setlist_id: 'hx', fecha: dom('2026-10-04'), tipo_evento_id: 'dom', cancion_id: 'l02', cantante_id: 'v2', ritmo: 'lenta' }];
  const tonos = [{ cancion_id: 'l01', cantante_id: 'v2', tono: 'Bb' }];
  const piezas = repertorio({ dias, tonos, histItems })[dias[0].id];
  const de = (ps, v) => ps.filter((p) => p.cantante_id === v).length;
  const prin = piezas.filter((p) => !p.backup);
  assert.deepEqual([de(prin, 'v1'), de(prin, 'v2')], [4, 4]);
  assert.deepEqual([de(piezas, 'v1'), de(piezas, 'v2')], [5, 5]);
  const x = piezas.find((p) => p.cancion_id === 'l01');
  assert.deepEqual([x.cantante_id, x.tono, x.sinTono], ['v2', 'Bb', false]);
  assert.equal(piezas.find((p) => p.cancion_id === 'l02').cantante_id, 'v2');
});

test('sin tono guardado usa el original y marca', () => {
  const canciones = catalogo();
  const orig = Object.fromEntries(canciones.map((c) => [c.id, c.tono_original]));
  const res = repertorio({ canciones });
  Object.values(res).flat().forEach((p) => {
    assert.equal(p.tono, orig[p.cancion_id]);
    assert.equal(p.sinTono, true);
  });
});

test('quien dirige abre', () => {
  const dias = diasDic();
  const res = repertorio({ dias, equipo: equipoDe(dias, ['v1', 'v2', 'v3'], 'v3') });
  dias.forEach((d) => assert.equal(res[d.id][0].cantante_id, 'v3'));
});

test('día que ya tiene repertorio no se toca pero cuenta', () => {
  const dias = diasDic();
  dias[1].items = [{ cancion_id: 'r01', cantante_id: 'v1', backup: false }, { cancion_id: 'l01', cantante_id: 'v2', backup: false }];
  const res = repertorio({ dias });
  assert.ok(!(dias[1].id in res));
  const ids = todas(res);
  assert.ok(!ids.includes('r01') && !ids.includes('l01'));
  assert.equal(Object.keys(res).length, 3);
});

test('catálogo corto: menos canciones, sin repetir', () => {
  const canciones = catalogo(2, 2);
  const dias = diasDic().slice(0, 2);
  const res = repertorio({ dias, canciones });
  const ids = todas(res);
  assert.equal(ids.length, 4);
  assert.equal(new Set(ids).size, 4);
});

test('una voz canta todo; sin voces queda sin cantante', () => {
  const dias = diasDic();
  const res1 = repertorio({ dias, equipo: equipoDe(dias, ['v4']) });
  Object.values(res1).flat().forEach((p) => assert.equal(p.cantante_id, 'v4'));
  const res0 = repertorio({ dias, equipo: equipoDe(dias, []) });
  assert.ok(Object.values(res0).flat().length > 0);
  Object.values(res0).flat().forEach((p) => assert.equal(p.cantante_id, null));
  const resSin = repertorio({ dias, equipo: {} });
  Object.values(resSin).flat().forEach((p) => assert.equal(p.cantante_id, null));
});

test('tipo sin historia no lleva canciones', () => {
  const dias = [dia(dom('2026-12-06'), 'esp'), dia(dom('2026-12-13'), 'dom')];
  const res = repertorio({ dias });
  assert.ok(!(dias[0].id in res));
  assert.equal(res[dias[1].id].length, 10);
});

test('reasignar pasa las canciones de la voz que sale', () => {
  const canciones = catalogo(3, 0);
  const pz = (cancion_id, cantante_id, tono, sinTono) => ({ cancion_id, cantante_id, tono, sinTono, backup: false, ritmo: 'rapida', nueva: false });
  const piezas = [pz('r01', 'v1', 'A', false), pz('r02', 'v2', 'F', false), pz('r03', 'v1', 'G', false)];
  const tonos = [{ cancion_id: 'r01', cantante_id: 'v3', tono: 'Eb' }];
  const out = PROP.reasignarCanciones(piezas, 'v1', 'v3', tonos, canciones);
  assert.deepEqual(out.map((p) => [p.cancion_id, p.cantante_id, p.tono, p.sinTono]), [
    ['r01', 'v3', 'Eb', false],
    ['r02', 'v2', 'F', false],
    ['r03', 'v3', canciones[2].tono_original, true],
  ]);
  assert.equal(piezas[0].cantante_id, 'v1'); // no muta la entrada
});

test('tipo con días sin canciones: mediana 0 no propone', () => {
  const histDias = ['2026-11-05', '2026-11-12', '2026-11-19', '2026-11-26'].map((d, i) => ({ ...dia(mie(d), 'mie'), id: `hm${i}` }));
  const histItems = histItemsR().filter((it) => it.tipo_evento_id !== 'mie');
  for (let i = 0; i < 3; i++) histItems.push({ setlist_id: 'hm3', fecha: mie('2026-11-26'), tipo_evento_id: 'mie', cancion_id: `x${i}`, cantante_id: 'v1', ritmo: 'rapida' });
  const dias = [dia(mie('2026-12-09'), 'mie')];
  const canciones = catalogo();
  const base = { dias, equipo: equipoDe(dias, ['v1', 'v2']), tipos: tiposR, canciones, historial: historialDe(canciones), histItems, tonos: [] };
  assert.ok(!(dias[0].id in PROP.proponerRepertorio({ ...base, histDias })));
  // sin histDias se mantiene lo de antes: solo cuentan los días con canciones
  assert.equal(PROP.proponerRepertorio(base)[dias[0].id].length, 3);
});

test('limpiarPropuesta descarta ids desconocidos', () => {
  const prop = {
    mes: '2026-12',
    dias: [{ id: 'd1' }],
    equipo: { d1: [
      { perfil_id: 'v1', rol: 'voz', dirige: true, nuevo: false, fijo: false },
      { perfil_id: 'borrado', rol: 'piano', dirige: false, nuevo: true, fijo: false },
    ] },
    repertorio: { d1: [
      { cancion_id: 'c1', cantante_id: 'v1', tono: 'A', backup: false },
      { cancion_id: 'cborrada', cantante_id: 'v1', tono: 'G', backup: false },
      { cancion_id: 'c2', cantante_id: 'borrado', tono: 'D', backup: true },
    ] },
  };
  const out = PROP.limpiarPropuesta(prop, { perfiles: new Set(['v1']), canciones: new Set(['c1', 'c2']) });
  assert.equal(out.equipo.d1[0].perfil_id, 'v1');
  assert.equal(out.equipo.d1[1].perfil_id, null);
  assert.equal(out.equipo.d1[1].rol, 'piano');
  assert.deepEqual(out.repertorio.d1.map((p) => [p.cancion_id, p.cantante_id]), [['c1', 'v1'], ['c2', null]]);
  assert.equal(prop.equipo.d1[1].perfil_id, 'borrado'); // no muta
});

test('payloadPropuesta: solo puestos propuestos con persona; días guardados sin canciones', () => {
  const p = {
    mes: '2026-12',
    dias: [{ id: 'd1', guardadas: false }, { id: 'd2', guardadas: true }],
    equipo: {
      d1: [
        { rol: 'voz', perfil_id: 'v1', dirige: true, fijo: false },
        { rol: 'voz', perfil_id: 'v2', dirige: false, fijo: true },
        { rol: 'bajo', perfil_id: null, dirige: false, fijo: false },
      ],
      d2: [{ rol: 'piano', perfil_id: 'p1', dirige: false, fijo: false }],
    },
    repertorio: {
      d1: [
        { cancion_id: 'c1', cantante_id: 'v1', tono: 'G', backup: false },
        { cancion_id: 'c2', cantante_id: null, tono: null, backup: true },
      ],
      d2: [{ cancion_id: 'c3', cantante_id: 'v1', tono: 'A', backup: false }],
    },
  };
  assert.deepEqual(PROP.payloadPropuesta(p), {
    mes: '2026-12',
    dias: [
      { setlist_id: 'd1', cupos: { voz: 2 }, asignaciones: [{ perfil_id: 'v1', rol: 'voz', dirige: true }],
        items: [
          { cancion_id: 'c1', cantante_id: 'v1', tono: 'G', backup: false, orden: 0 },
          { cancion_id: 'c2', cantante_id: null, tono: null, backup: true, orden: 1 },
        ] },
      { setlist_id: 'd2', cupos: { piano: 1 }, asignaciones: [{ perfil_id: 'p1', rol: 'piano', dirige: false }], items: [] },
    ],
  });
});

test('payloadPropuesta: cupos cuenta fijos y propuestos (1 fijo + 2 nuevos = 3)', () => {
  const p = { mes: '2026-12', dias: [{ id: 'd1' }], repertorio: {}, equipo: { d1: [
    { rol: 'voz', perfil_id: 'v1', fijo: true }, { rol: 'voz', perfil_id: 'v2', fijo: false },
    { rol: 'voz', perfil_id: 'v3', fijo: false }, { rol: 'bajo', perfil_id: null, fijo: false }] } };
  const d = PROP.payloadPropuesta(p).dias[0];
  assert.deepEqual(d.cupos, { voz: 3 });
  assert.deepEqual(d.asignaciones.map((a) => a.perfil_id), ['v2', 'v3']);
});

// --- correcciones de la revisión final ---
test('dirige: una voz fija no se elige; la voz propuesta dirige', () => {
  const dias = [dia(dom('2026-12-06'), 'dom', [asig('v1', 'voz'), asig('v2', 'voz')])];
  const res = PROP.proponerEquipo({ dias, hist: historia(), perfiles, indisp: [] });
  const voces = res[dias[0].id].filter((p) => p.rol === 'voz');
  assert.equal(voces.length, 3);
  const dirigen = voces.filter((p) => p.dirige);
  assert.equal(dirigen.length, 1);
  assert.equal(dirigen[0].fijo, false);
  assert.ok(!['v1', 'v2'].includes(dirigen[0].perfil_id));
});

test('dirige: todas las voces fijas y sin líder, nadie dirige', () => {
  const dias = [dia(mie('2026-12-09'), 'mie', [asig('v3', 'voz'), asig('v4', 'voz')])];
  const res = PROP.proponerEquipo({ dias, hist: historia(), perfiles, indisp: [] });
  const voces = res[dias[0].id].filter((p) => p.rol === 'voz');
  assert.equal(voces.length, 2);
  assert.ok(voces.every((p) => p.fijo && !p.dirige));
});

test('quien dijo "No puedo" no se propone ese día, sí los otros', () => {
  const dias = diasDic();
  const res = PROP.proponerEquipo({ dias, hist: historia(), perfiles, indisp: [], bloqueados: { [dias[0].id]: ['v1', 'p1'] } });
  assert.ok(!res[dias[0].id].some((p) => p.perfil_id === 'v1' || p.perfil_id === 'p1'));
  assert.equal(res[dias[0].id].filter((p) => p.rol === 'voz' && p.perfil_id).length, 3);
  assert.equal(res[dias[0].id].find((p) => p.rol === 'piano').perfil_id, null); // único pianista: Falta
  assert.ok(dias.slice(1).some((d) => res[d.id].some((p) => p.perfil_id === 'v1')));
  assert.equal(res[dias[1].id].find((p) => p.rol === 'piano').perfil_id, 'p1');
});

test('desempate por última vez cuenta lo ya propuesto', () => {
  // b1 sirvió hace más; b2 ya tiene un día fijo en el mes (20/12)
  const hist = [dia(dom('2026-10-04'), 'dom', [asig('b1', 'bajo')]), dia(dom('2026-11-22'), 'dom', [asig('b2', 'bajo')])];
  const dias = [dia(dom('2026-12-06'), 'dom'), dia(dom('2026-12-13'), 'dom'), dia(dom('2026-12-20'), 'dom', [asig('b2', 'bajo')])];
  const res = PROP.proponerEquipo({ dias, hist, perfiles, indisp: [] });
  const bajo = (d) => res[d.id].find((p) => p.rol === 'bajo').perfil_id;
  assert.equal(bajo(dias[0]), 'b1'); // menos días en el mes
  // 13/12: empate en días (1 y 1); b1 ya quedó propuesto el 6/12, b2 sirvió el 22/11
  assert.equal(bajo(dias[1]), 'b2');
});

test('historialConProximas toma la fecha más tardía y agrega las nuevas', () => {
  const h = PROP.historialConProximas(
    [{ cancion_id: 'a', ultima_vez: '2026-11-01T15:30:00.000Z', veces_90d: 3 },
      { cancion_id: 'b', ultima_vez: '2026-12-01T15:30:00.000Z', veces_90d: 1 }],
    [{ cancion_id: 'a', fecha: '2026-11-29T15:30:00.000Z' }, { cancion_id: 'b', fecha: '2026-11-20T15:30:00.000Z' },
      { cancion_id: 'c', fecha: '2026-11-25T01:00:00.000Z' }]);
  const por = Object.fromEntries(h.map((x) => [x.cancion_id, x]));
  assert.deepEqual(por.a, { cancion_id: 'a', ultima_vez: '2026-11-29T15:30:00.000Z', veces_90d: 3 });
  assert.equal(por.b.ultima_vez, '2026-12-01T15:30:00.000Z');
  assert.deepEqual(por.c, { cancion_id: 'c', ultima_vez: '2026-11-25T01:00:00.000Z', veces_90d: 0 });
  assert.deepEqual(PROP.historialConProximas(null, null), []);
});

test('regla de 4 semanas con canciones guardadas antes del mes', () => {
  const canciones = catalogo();
  const base = historialDe(canciones, '2026-09-01T15:30:00.000Z', 9).map((h) =>
    (['r01', 'r02'].includes(h.cancion_id) ? { ...h, veces_90d: 0 } : h));
  // r01 y r02 serían las primeras; r01 está guardada el 29/11 (entre hoy y el mes)
  const sinProx = repertorio({ canciones, historial: base });
  assert.ok(Object.values(sinProx).flat().some((p) => p.cancion_id === 'r01'));
  const historial = PROP.historialConProximas(base, [{ cancion_id: 'r01', fecha: dom('2026-11-29') }]);
  const dias = diasDic();
  const res = repertorio({ dias, canciones, historial });
  dias.forEach((d) => {
    const dif = (Date.parse(PROP.diaLocal(d.fecha)) - Date.parse('2026-11-29')) / 864e5;
    if (dif < 28) assert.ok(!res[d.id].some((p) => p.cancion_id === 'r01'), `r01 el ${d.fecha}`);
  });
  assert.ok(res[dias[0].id].some((p) => p.cancion_id === 'r02'));
});

// --- mes anterior y máximo de días por voz ---
const voz5 = ['v1', 'v2', 'v3', 'v4', 'v5'].map((id) => ({ id, nombre: id, instrumento: 'voz' }));
const domingosEne = ['2027-01-03', '2027-01-10', '2027-01-17', '2027-01-24', '2027-01-31'];
const miercolesEne = ['2027-01-07', '2027-01-14', '2027-01-21', '2027-01-28']; // 01:00Z = miércoles 20:00
const diasEne = () => [...domingosEne.map((d) => dia(dom(d), 'dom')), ...miercolesEne.map((d) => dia(mie(d), 'mie'))];
// Noviembre con 3 voces por día; diciembre con 2 los domingos y 1 los miércoles
const nov = () => [
  dia(dom('2026-11-08'), 'dom', [asig('v1', 'voz', true), asig('v2', 'voz'), asig('v3', 'voz')]),
  dia(dom('2026-11-15'), 'dom', [asig('v3', 'voz', true), asig('v4', 'voz'), asig('v5', 'voz')]),
  dia(dom('2026-11-22'), 'dom', [asig('v1', 'voz', true), asig('v4', 'voz'), asig('v5', 'voz')]),
  dia(mie('2026-11-12'), 'mie', [asig('v1', 'voz'), asig('v2', 'voz')]),
  dia(mie('2026-11-19'), 'mie', [asig('v3', 'voz'), asig('v4', 'voz')]),
  dia(mie('2026-11-26'), 'mie', [asig('v5', 'voz'), asig('v1', 'voz')]),
];
const dic = () => [
  dia(dom('2026-12-06'), 'dom', [asig('v1', 'voz', true), asig('v2', 'voz')]),
  dia(dom('2026-12-13'), 'dom', [asig('v1', 'voz', true), asig('v3', 'voz')]),
  dia(mie('2026-12-10'), 'mie', [asig('v1', 'voz', true)]),
];

test('la cantidad por rol sale del mes anterior; sin días ese mes, de los 3 meses', () => {
  const dias = diasEne();
  const previo = dic();
  const res = PROP.proponerEquipo({ dias, hist: [...nov(), ...previo], previo, perfiles: voz5, indisp: [] });
  dias.forEach((d) => assert.equal(res[d.id].filter((p) => p.rol === 'voz').length, d.tipo_evento_id === 'dom' ? 2 : 1));
  const soloDom = previo.filter((d) => d.tipo_evento_id === 'dom');
  const res2 = PROP.proponerEquipo({ dias, hist: [...nov(), ...soloDom], previo: soloDom, perfiles: voz5, indisp: [] });
  assert.equal(res2[dias[5].id].filter((p) => p.rol === 'voz').length, 2);
});

test('ninguna voz pasa de maxVoz días en el mes', () => {
  const dias = diasEne(); // 14 puestos de voz, 5 voces
  const previo = dic();
  const res = PROP.proponerEquipo({ dias, hist: [...nov(), ...previo], previo, perfiles: voz5, indisp: [], maxVoz: 3 });
  const cargas = voz5.map((p) => cuenta(res, p.id));
  assert.equal(cargas.reduce((a, b) => a + b, 0), 14);
  assert.ok(Math.max(...cargas) <= 3, `cargas ${cargas}`);
  assert.equal(cuenta(res, 'v1'), 2); // quien más sirvió el mes anterior es quien descansa
});

test('si todas las voces llegaron al máximo, el puesto queda vacío', () => {
  const dias = diasEne();
  const previo = dic();
  const pocos = voz5.slice(0, 2);
  const res = PROP.proponerEquipo({ dias, hist: [...nov(), ...previo], previo, perfiles: pocos, indisp: [], maxVoz: 3 });
  pocos.forEach((p) => assert.equal(cuenta(res, p.id), 3));
  assert.ok(Object.values(res).flat().some((p) => p.rol === 'voz' && p.perfil_id === null));
});

test('una voz en su máximo no toca un instrumento si hay otra persona', () => {
  const gente = [{ id: 'v1', nombre: 'A', instrumento: 'voz' }, { id: 'p1', nombre: 'Z', instrumento: 'piano' }];
  const previo = [
    dia(dom('2026-12-06'), 'dom', [asig('p1', 'piano')]),
    dia(dom('2026-12-13'), 'dom', [asig('v1', 'piano')]),
    dia(mie('2026-12-10'), 'mie', [asig('v1', 'voz', true)]),
  ];
  const dias = [
    ...['2027-01-07', '2027-01-14'].map((d) => dia(mie(d), 'mie')),
    ...[...domingosEne, '2027-02-07'].map((d) => dia(dom(d), 'dom')),
  ];
  const res = PROP.proponerEquipo({ dias, hist: previo, previo, perfiles: gente, indisp: [], maxVoz: 3 });
  assert.ok(cuenta(res, 'v1') <= 3, `v1 ${cuenta(res, 'v1')}`);
  dias.forEach((d) => res[d.id].filter((p) => p.rol === 'piano').forEach((p) => assert.ok(p.perfil_id)));
});

test('quien canta y también toca: primero se cubren las voces del mes', () => {
  // g canta y toca piano; sin repartir antes las voces, sus días se irían en piano y faltaría una voz
  const gente = [...voz5.slice(0, 4), { id: 'g', nombre: 'g', instrumento: 'otro' }, { id: 'p1', nombre: 'p1', instrumento: 'piano' }];
  const previo = [
    dia(dom('2026-12-06'), 'dom', [asig('v1', 'voz', true), asig('v2', 'voz'), asig('p1', 'piano')]),
    dia(dom('2026-12-13'), 'dom', [asig('v3', 'voz', true), asig('v4', 'voz'), asig('g', 'piano')]),
    dia(dom('2026-12-20'), 'dom', [asig('g', 'voz', true), asig('v1', 'voz'), asig('p1', 'piano')]),
    dia(mie('2026-12-10'), 'mie', [asig('v2', 'voz', true), asig('p1', 'piano')]),
  ];
  // p1 cantó una vez en noviembre: no debe entrar como voz si alcanzan las de diciembre
  const hist = [dia(dom('2026-11-01'), 'dom', [asig('p1', 'voz'), asig('v1', 'voz')]), dia(mie('2026-11-05'), 'mie', [asig('g', 'voz')]),
    dia(mie('2026-11-12'), 'mie', [asig('v1', 'voz')]), dia(mie('2026-11-19'), 'mie', [asig('v3', 'voz')]), dia(mie('2026-11-26'), 'mie', [asig('v4', 'voz')]), ...previo];
  const dias = diasEne();
  const res = PROP.proponerEquipo({ dias, hist, previo, perfiles: gente, indisp: [], maxVoz: 3 });
  assert.ok(Object.values(res).flat().every((p) => p.perfil_id), 'no falta nadie');
  ['v1', 'v2', 'v3', 'v4', 'g'].forEach((id) => assert.ok(cuenta(res, id) <= 3, `${id} ${cuenta(res, id)}`));
  assert.ok(!Object.values(res).flat().some((p) => p.rol === 'voz' && p.perfil_id === 'p1'));
});

// --- "También puede" ---
const mies = ['2026-12-02', '2026-12-09', '2026-12-16', '2026-12-23'];
const mieDia = (d, as = []) => dia(`${d}T20:00:00.000-05:00`, 'mie', as);
test('también puede: comparte el instrumento con quien lo toca siempre', () => {
  const hist = ['2026-11-04', '2026-11-11'].map((d) => mieDia(d, [asig('v1', 'voz'), asig('p1', 'piano')]));
  const gente = perfiles.map((p) => (p.id === 'b1' ? { ...p, tambien: ['piano'] } : p));
  const res = PROP.proponerEquipo({ dias: mies.map((d) => mieDia(d)), hist, perfiles: gente, indisp: [] });
  assert.equal(cuenta(res, 'p1'), 2);
  assert.equal(cuenta(res, 'b1'), 2);
});
test('también puede: no deja vacío su propio puesto', () => {
  const hist = [dia(dom('2026-11-15'), 'dom', [asig('v1', 'voz'), asig('p1', 'piano'), asig('b1', 'bajo')])];
  const gente = perfiles.map((p) => (p.id === 'b1' ? { ...p, tambien: ['piano', 'voz'] } : p));
  const res = PROP.proponerEquipo({ dias: diasDic(), hist, perfiles: gente, indisp: [] });
  Object.values(res).forEach((ps) => assert.equal(ps.find((p) => p.rol === 'bajo').perfil_id, 'b1'));
});
test('también canta: es voz de respaldo, solo cuando las de siempre no alcanzan', () => {
  const previo = ['2026-11-04', '2026-11-11'].map((d) => mieDia(d, [asig('v1', 'voz')]));
  const gente = [perfiles[0], { ...perfiles[5], tambien: ['voz'] }];
  const res = PROP.proponerEquipo({ dias: mies.map((d) => mieDia(d)), hist: previo, previo, maxVoz: 3, perfiles: gente, indisp: [] });
  assert.equal(cuenta(res, 'v1'), 3);
  assert.equal(cuenta(res, 'b1'), 1);
});

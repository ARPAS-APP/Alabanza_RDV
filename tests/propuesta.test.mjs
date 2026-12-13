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

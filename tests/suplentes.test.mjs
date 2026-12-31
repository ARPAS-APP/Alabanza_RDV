process.env.TZ = 'America/Panama';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const src = readFileSync(fileURLToPath(new URL('../js/app.js', import.meta.url)), 'utf8');
const ini = src.indexOf('// >>> SUPLENTES (funciones puras)');
const fin = src.indexOf('// <<< SUPLENTES');
assert.ok(ini >= 0 && fin > ini, 'marcadores SUPLENTES no encontrados en js/app.js');
const { candidatosSuplente, diasAEliminar, conIntercambio, puedeCambiarMias, enlaceYoutube, puestosParaOfrecerse } = new Function(src.slice(ini, fin) + '\nreturn { candidatosSuplente, diasAEliminar, conIntercambio, puedeCambiarMias, enlaceYoutube, puestosParaOfrecerse };')();

const perfiles = [
  { id: 'a', nombre: 'Ana', instrumento: 'voz' }, { id: 'b', nombre: 'Beto', instrumento: 'voz' },
  { id: 'c', nombre: 'Carla', instrumento: 'piano' }, { id: 'd', nombre: 'Dani', instrumento: 'bajo' },
];
const base = { perfiles, rol: 'voz', enElDia: new Set(), sirvieron: new Set(), noDisp: new Set(), veces: new Map() };
const ids = o => candidatosSuplente({ ...base, ...o }).map(p => p.id);

test('solo quienes tienen ese puesto en el perfil o ya sirvieron en él', () => {
  assert.deepEqual(ids({}), ['a', 'b']);
  assert.deepEqual(ids({ sirvieron: new Set(['c']) }), ['a', 'b', 'c']);
});
test('no salen quienes ya sirven ese día ni quienes no están disponibles', () => {
  assert.deepEqual(ids({ enElDia: new Set(['a']) }), ['b']);
  assert.deepEqual(ids({ noDisp: new Set(['b']) }), ['a']);
});
test('primero los que menos sirven ese mes', () => {
  assert.deepEqual(ids({ veces: new Map([['a', 3], ['b', 1]]) }), ['b', 'a']);
});
test('eliminar mes no toca los días pasados salvo que se pida', () => {
  const dias = [{ id: 1, fecha: '2026-12-06T15:30:00Z' }, { id: 2, fecha: '2026-12-30T01:00:00Z' }];
  const ahora = Date.parse('2026-12-29T12:00:00Z');
  assert.deepEqual(diasAEliminar(dias, { ahora, conPasados: false }).map(d => d.id), [2]);
  assert.equal(diasAEliminar(dias, { ahora, conPasados: true }).length, 2);
});
test('primero quienes tienen un día para intercambiar', () => {
  const r = conIntercambio([{ id: 'a' }, { id: 'b' }, { id: 'c' }], [{ id: 1, perfil_id: 'c' }, { id: 2, perfil_id: 'b' }, { id: 3, perfil_id: 'c' }]);
  assert.deepEqual(r.map(p => [p.id, p.dias.map(d => d.id)]), [['b', [2]], ['c', [1, 3]], ['a', []]]);
});
test('la voz cambia sus canciones hasta el día anterior', () => {
  const voz = [{ rol: 'voz', estado: 'pendiente' }], dia = '2027-01-10';
  assert.equal(puedeCambiarMias({ mios: voz, dia, hoy: '2027-01-09' }), true);
  assert.equal(puedeCambiarMias({ mios: voz, dia, hoy: '2027-01-10' }), false);
  assert.equal(puedeCambiarMias({ mios: [{ rol: 'bajo', estado: 'confirmado' }], dia, hoy: '2027-01-01' }), false);
  assert.equal(puedeCambiarMias({ mios: [{ rol: 'voz', estado: 'rechazado' }], dia, hoy: '2027-01-01' }), false);
});
test('enlace de YouTube: acepta los formatos comunes y rechaza lo demás', () => {
  const ok = 'https://youtu.be/dQw4w9WgXcQ';
  for (const u of [ok, ok + '?si=abc', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3s', 'https://m.youtube.com/watch?app=desktop&v=dQw4w9WgXcQ',
    'https://youtube.com/shorts/dQw4w9WgXcQ', 'Mira esta https://youtu.be/dQw4w9WgXcQ gracias']) assert.equal(enlaceYoutube(u), ok, u);
  for (const u of ['', null, 'https://vimeo.com/123', 'https://youtube.com/@canal', 'https://youtu.be/corto']) assert.equal(enlaceYoutube(u), null, String(u));
});

const ofrecer = (perfil, asignaciones) => puestosParaOfrecerse({ perfil, asignaciones, roles: ['voz', 'piano', 'guitarra', 'otro'] });
const alex = { id: 'x', instrumento: 'guitarra', tambien: ['piano'] };
test('quiero servir: solo puestos libres que la persona toca', () => {
  assert.deepEqual(ofrecer(alex, []), ['piano', 'guitarra']);
  assert.deepEqual(ofrecer(alex, [{ perfil_id: 'c', rol: 'piano', estado: 'pendiente' }]), ['guitarra']);
  assert.deepEqual(ofrecer(alex, [{ perfil_id: 'c', rol: 'guitarra', estado: 'rechazado' }]), ['piano', 'guitarra']);
  assert.deepEqual(ofrecer({ id: 'y', instrumento: 'otro' }, []), []);
});
test('quiero servir: no sale si ya sirve ese día', () => {
  assert.deepEqual(ofrecer(alex, [{ perfil_id: 'x', rol: 'voz', estado: 'confirmado' }]), []);
});

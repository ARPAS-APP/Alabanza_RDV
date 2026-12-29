import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const src = readFileSync(fileURLToPath(new URL('../js/app.js', import.meta.url)), 'utf8');
const ini = src.indexOf('// >>> ORDENAR (funciones puras)'), fin = src.indexOf('// <<< ORDENAR');
assert.ok(ini >= 0 && fin > ini, 'marcadores ORDENAR no encontrados');
const { posicionAlArrastrar, idsPorRitmo } = new Function(src.slice(ini, fin) + '\nreturn { posicionAlArrastrar, idsPorRitmo };')();
const filas = [0, 60, 120, 200].map((top, k) => ({ top, alto: k === 2 ? 70 : 50 }));

test('sin mover o moviendo poco, queda en su lugar', () => {
  for (const i of [0, 1, 2, 3]) assert.equal(posicionAlArrastrar(filas, i, 0), i);
  assert.equal(posicionAlArrastrar(filas, 1, 20), 1);
});
test('puede saltar varias posiciones de una vez, hacia arriba y hacia abajo', () => {
  assert.equal(posicionAlArrastrar(filas, 0, 200), 3);
  assert.equal(posicionAlArrastrar(filas, 3, -200), 0);
  assert.equal(posicionAlArrastrar(filas, 0, 60), 1);
});
test('por ritmo: los backup siempre al final y se respeta el orden dentro de cada grupo', () => {
  const it = [['a', 2, 0], ['b', 0, 1, true], ['c', 0, 2], ['d', 1, 3], ['e', 0, 4]].map(([id, p, orden, backup]) => ({ id, p, orden, backup }));
  assert.deepEqual(idsPorRitmo(it, x => x.p), ['c', 'e', 'd', 'a', 'b']);
});

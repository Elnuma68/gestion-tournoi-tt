const test = require('node:test');
const assert = require('node:assert/strict');
const { calculerClassementCumule } = require('../src/services/pointsService');

const tour = (phaseNom, points) => ({
  phaseNom,
  points: Object.entries(points).map(([nom, p], i) => ({ joueur_id: nom, nom, prenom: 'Test', sexe: nom.startsWith('F') ? 'F' : 'H', classement: 90 + i, points: p })),
});
const rangs = (cumul, sexe) => cumul.filter((c) => c.joueur.sexe === sexe).map((c) => [c.joueur.nom, c.total, c.rang]);

test('au cumul, les ex aequo partagent le meme rang et le suivant en tient compte', () => {
  const cumul = calculerClassementCumule([
    tour('1er tour', { A: 100, B: 99, C: 98, D: 97, G: 94, E: 96, H: 95, I: 90, F1: 100, F2: 99 }),
    tour('2nd tour', { A: 100, B: 99, C: 98, D: 97, G: 96, E: 94, H: 95, I: 90, F1: 99, F2: 100 }),
  ]);
  assert.deepEqual(rangs(cumul, 'H'), [
    ['A', 200, 1], ['B', 198, 2], ['C', 196, 3], ['D', 194, 4],
    ['E', 190, 5], ['G', 190, 5], ['H', 190, 5], ['I', 180, 8],
  ]);
  assert.deepEqual(rangs(cumul, 'F'), [['F1', 199, 1], ['F2', 199, 1]], 'chaque sexe a ses propres rangs');
});

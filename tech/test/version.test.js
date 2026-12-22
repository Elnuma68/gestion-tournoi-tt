const test = require('node:test');
const assert = require('node:assert/strict');
const { version, composerNumeroExe, lireVersion } = require('../src/services/versionService');

test('chaque fabrication donne un numero different et croissant', () => {
  const premier = composerNumeroExe(new Date(2026, 0, 5, 9, 3, 7));
  const second = composerNumeroExe(new Date(2026, 0, 5, 9, 3, 8));
  assert.equal(premier, `${version}-20260105.090307`);
  assert.ok(second > premier);
});

test("hors de l'exe, seule la version de package.json est affichee", () => {
  assert.equal(lireVersion(), version);
});

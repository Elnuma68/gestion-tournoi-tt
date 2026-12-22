// Mode demonstration : la vraie base ne doit jamais etre ouverte.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const agr = fs.mkdtempSync(path.join(os.tmpdir(), 'tournoi-demo-'));
const vraieBase = path.join(agr, 'tech', 'base', 'tournoi.sqlite');
fs.mkdirSync(path.dirname(vraieBase), { recursive: true });
fs.writeFileSync(vraieBase, 'vraie base');
// Pire cas : le dossier de la vraie application, et non demo/.
process.env.GESTION_TOURNOI_DOSSIER_BASE = agr;
process.argv.push('--demo');

const db = require('../src/db/connexion');
const { cheminBase } = require('../src/db/cheminsBase');
const demoService = require('../src/services/demoService');

process.on('exit', () => {
  db.close();
  fs.rmSync(agr, { recursive: true, force: true });
});

const compter = (table) => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;

test('la base de demonstration est remplie une seule fois', () => {
  assert.equal(demoService.preparerBaseDemo(new Date(2026, 11, 22)), true);
  assert.equal(compter('joueurs'), 137);
  assert.equal(compter('clubs'), 10);
  const phase = db.prepare('SELECT * FROM phases WHERE ordre = 1').get();
  assert.equal(phase.date, '2026-12-26'); // un samedi

  const effectifs = db
    .prepare('SELECT COUNT(i.id) AS n FROM tournois t LEFT JOIN inscriptions i ON i.phase_id = t.phase_id AND i.categorie_id = t.categorie_id WHERE t.phase_id = ? GROUP BY t.id')
    .all(phase.id);
  assert.equal(effectifs.length, 8);
  effectifs.forEach(({ n }) => assert.ok(n >= 8, `categorie trop petite : ${n}`));

  assert.equal(demoService.preparerBaseDemo(), false);
  assert.equal(compter('joueurs'), 137);
});

test('les cookies de la vraie application sont ignores et preserves', () => {
  const poses = [];
  const req = { cookies: { phaseActifId: '1', demo_phaseActifId: '2' } };
  const res = { cookie: (nom) => poses.push(nom) };
  demoService.isolerCookies(req, res, () => {});
  assert.deepEqual(req.cookies, { phaseActifId: '2' });
  res.cookie('groupeActif', 'adultes');
  assert.deepEqual(poses, ['demo_groupeActif']);
});

test('recommencer efface la demonstration, jamais la vraie base', () => {
  demoService.effacerBaseDemo();
  assert.equal(fs.existsSync(cheminBase), false);
  assert.equal(fs.readFileSync(vraieBase, 'utf8'), 'vraie base');
});

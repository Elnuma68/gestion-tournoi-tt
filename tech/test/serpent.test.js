const test = require('node:test');
const assert = require('node:assert/strict');
const { db, tournoi, TOURNOI_ID, creerJoueursPresents, servir } = require('./preparation');
const poulesDb = require('../src/db/requetes/poules');
const tirageService = require('../src/services/tirageService');

const tour2 = db
  .prepare('SELECT t.* FROM tournois t JOIN phases p ON p.id = t.phase_id WHERE p.phase_precedente_id = ? AND t.categorie_id = ?')
  .get(tournoi.phase_id, tournoi.categorie_id);

// 1er tour joue par tous sauf les `nouveaux` derniers, puis tous presents au
// 2nd. Le classement federal est l'inverse du resultat : seul le resultat doit
// compter. `anciens` est rendu dans l'ordre du classement du 1er tour.
function preparerTour2(nombre, nouveaux) {
  const ids = creerJoueursPresents(nombre);
  const anciens = ids.slice(0, nombre - nouveaux);
  const nombrePoules = anciens.length / 4;
  ids.slice(anciens.length).forEach((id) => db.prepare('UPDATE presences SET present = 0 WHERE joueur_id = ?').run(id));
  for (let p = 0; p < nombrePoules; p += 1) {
    const pouleId = poulesDb.creerPoule(TOURNOI_ID, p + 1);
    const joueurs = [0, 1, 2, 3].map((rang) => anciens[rang * nombrePoules + p]);
    joueurs.forEach((id, rang) => {
      poulesDb.ajouterJoueurPoule(pouleId, id, rang + 1);
      db.prepare('UPDATE joueurs SET classement = ? WHERE id = ?').run(90 - rang * 10 + p * 5, id);
    });
    poulesDb.definirClassementPoule(pouleId, joueurs);
  }
  const { competition_id: competitionId } = db.prepare('SELECT competition_id FROM phases WHERE id = ?').get(tour2.phase_id);
  ids.forEach((id) => {
    db.prepare('INSERT INTO inscriptions (competition_id, phase_id, categorie_id, joueur_id) VALUES (?, ?, ?, ?)').run(competitionId, tour2.phase_id, tour2.categorie_id, id);
    db.prepare('INSERT INTO presences (tournoi_id, joueur_id, present) VALUES (?, ?, 1)').run(tour2.id, id);
  });
  return { anciens, nouveaux: ids.slice(anciens.length) };
}

const poulesTour2 = () => poulesDb.listerPoulesAvecJoueurs(tour2.id).map((p) => p.joueurs.map((j) => j.id));
const ordreAffiche = (html) => [...html.split('class="serpent-liste"')[1].matchAll(/data-joueur-id="(\d+)"/g)].map((m) => Number(m[1]));
const aPlacer = (html) => [...html.split('class="serpent-liste"')[0].matchAll(/data-joueur-id="(\d+)"/g)].map((m) => Number(m[1]));
const servirPoules = (action) => servir('/poules', require('../src/routes/poules'), { phaseActif: null, versionApp: 'test', anneeCopyright: 2026 }, action);

test('le serpent se relit a l\'envers, quel que soit le nombre de poules', () => {
  for (let total = 3; total <= 40; total += 1) {
    for (let n = 1; n <= total / 3; n += 1) {
      const poules = Array.from({ length: n }, () => []);
      tirageService.poulesParRang(total, n).forEach((numero, rang) => poules[numero - 1].push(rang));
      assert.deepEqual(tirageService.lireSerpent(poules), [...Array(total).keys()]);
    }
  }
});

test('sans nouveau joueur, le 2nd tour suit directement le classement du 1er', async () => {
  const { anciens: a } = preparerTour2(8, 0);
  await servirPoules((envoyer) => envoyer(`/poules/${tour2.id}/generer`, { nombrePoules: 2 }));
  assert.deepEqual(poulesTour2(), [[a[0], a[3], a[4], a[7]], [a[1], a[2], a[5], a[6]]]);
});

test('un joueur insere dans le serpent decale les suivants, et garde sa place a la regeneration', async () => {
  const { anciens: a, nouveaux: [fort, faible] } = preparerTour2(10, 2);
  const generer = `/poules/${tour2.id}/generer`;
  await servirPoules(async (envoyer) => {
    let html = await (await envoyer(generer, { nombrePoules: 3 })).text();
    assert.deepEqual(ordreAffiche(html), a);
    assert.deepEqual(aPlacer(html).sort(), [fort, faible].sort());
    assert.deepEqual(poulesTour2(), [], 'rien n\'est genere avant la validation');

    const ordre = [a[0], fort, ...a.slice(1), faible];
    assert.equal((await envoyer(generer, { nombrePoules: 3, ordre: ordre.join() })).status, 302);
    assert.deepEqual(poulesTour2(), [[ordre[0], ordre[5], ordre[6], ordre[9]], [ordre[1], ordre[4], ordre[7]], [ordre[2], ordre[3], ordre[8]]]);

    // Le 1er du 1er tour s'en va : les joueurs inseres restent ou ils etaient.
    db.prepare('UPDATE presences SET present = 0 WHERE tournoi_id = ? AND joueur_id = ?').run(tour2.id, a[0]);
    html = await (await envoyer(generer, { nombrePoules: 3 })).text();
    assert.deepEqual(ordreAffiche(html), ordre.slice(1));
    assert.deepEqual(aPlacer(html), []);
  });
});

test('un serpent incomplet ou perime est refuse', async () => {
  const { anciens: a, nouveaux: [n] } = preparerTour2(9, 1);
  await servirPoules(async (envoyer) => {
    const perimes = [a, [n, n, ...a], [n, a[1], a[0], ...a.slice(2)], [n, ...a.slice(1)], [n, ...a, 99999]];
    for (const ordre of perimes) {
      const reponse = await envoyer(`/poules/${tour2.id}/generer`, { nombrePoules: 3, placementNouveauxSoumis: 1, ordre: ordre.join() });
      assert.equal(reponse.status, 200);
      assert.match(await reponse.text(), /ont changé entre-temps/);
    }
    assert.deepEqual(poulesTour2(), []);
  });
});

const test = require('node:test');
const assert = require('node:assert/strict');
const { db, tournoi, TOURNOI_ID, creerJoueursPresents, servir } = require('./preparation');
const presencesDb = require('../src/db/requetes/presences');
const { filtrerParNomOuLicence, rechercherJoueurs } = require('../src/services/rechercheJoueurService');

test('la recherche trouve un joueur par nom, prenom ou licence', () => {
  const joueurs = [
    { nom: 'LE-GOFF', prenom: 'Hélène', numero_licence: '0343862' },
    { nom: "D'ALMEIDA", prenom: 'Jean Pierre', numero_licence: '689001' },
    { nom: 'MARTIN', prenom: 'Paul', numero_licence: '0343999' },
  ];
  const chercher = (texte) => filtrerParNomOuLicence(joueurs, texte).map((j) => j.nom);

  assert.deepEqual(chercher('helene le goff'), ['LE-GOFF']);
  assert.deepEqual(chercher('goff'), ['LE-GOFF']);
  assert.deepEqual(chercher('jean-pierre d’alm'), ["D'ALMEIDA"]);
  assert.deepEqual(chercher('343862'), ['LE-GOFF']);
  assert.deepEqual(chercher('0343'), ['LE-GOFF', 'MARTIN']);
  assert.deepEqual(chercher('martin helene'), []);
  assert.equal(chercher('  ').length, 3);
  assert.equal(chercher(undefined).length, 3);
});

test('"Tout marquer present" ne touche que les joueurs trouves', async () => {
  const ids = creerJoueursPresents(3);
  db.prepare('UPDATE presences SET present = 0').run();
  const phaseActif = db.prepare('SELECT * FROM phases WHERE id = ?').get(tournoi.phase_id);
  await servir('/emargement', require('../src/routes/emargement'), { phaseActif, groupeActif: 'adultes' }, async (envoyer) => {
    assert.equal((await envoyer('/emargement/tout-present', { recherche: '1000002' })).status, 302);
  });
  const presents = db.prepare('SELECT joueur_id FROM presences WHERE tournoi_id = ? AND present = 1').all(TOURNOI_ID);
  assert.deepEqual(presents.map((p) => p.joueur_id), [ids[1]]);
});

test('"Tout marquer present" garde les absents et les potentiellement absents', async () => {
  const ids = creerJoueursPresents(3);
  db.prepare('UPDATE presences SET present = 0').run();
  presencesDb.definirAbsent(TOURNOI_ID, ids[0], true);
  presencesDb.definirPotentiellementAbsent(TOURNOI_ID, ids[1], true);
  const phaseActif = db.prepare('SELECT * FROM phases WHERE id = ?').get(tournoi.phase_id);
  await servir('/emargement', require('../src/routes/emargement'), { phaseActif, groupeActif: 'adultes' }, async (envoyer) => {
    assert.equal((await envoyer('/emargement/tout-present', {})).status, 302);
  });
  const statut = (id) => {
    const p = db.prepare('SELECT present, potentiellement_absent, absent FROM presences WHERE tournoi_id = ? AND joueur_id = ?').get(TOURNOI_ID, id);
    return [p.present, p.potentiellement_absent, p.absent];
  };
  assert.deepEqual(ids.map(statut), [[0, 0, 1], [1, 1, 0], [1, 0, 0]]);
});

test('la recherche globale situe un joueur inscrit au tour actif', () => {
  const [id] = creerJoueursPresents(1);
  const { nom } = db.prepare('SELECT nom FROM joueurs WHERE id = ?').get(id);
  const trouve = rechercherJoueurs(tournoi.phase_id, nom).find((j) => j.id === id);
  assert.ok(trouve);
  assert.equal(trouve.localisations.length, 1);
  assert.equal(trouve.localisations[0].statut, 'pas encore de poule');
  assert.equal(trouve.localisations[0].lien, `/emargement?recherche=${encodeURIComponent(`${trouve.nom} ${trouve.prenom}`)}`);
});

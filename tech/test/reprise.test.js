const test = require('node:test');
const assert = require('node:assert/strict');
const { db, tournoi, TOURNOI_ID, creerJoueursPresents, servir } = require('./preparation');
const phasesDb = require('../src/db/requetes/phases');
const { construireReprise } = require('../src/services/repriseInscriptionsService');

const tour1 = phasesDb.obtenirPhaseDetaillee(tournoi.phase_id);
const tour2 = phasesDb.obtenirPhaseDetaillee(phasesDb.obtenirPhaseSuivante(tour1.id).id);
const saison = db.prepare('SELECT * FROM saisons WHERE id = ?').get(tour2.saison_id);
const categories = require('../src/db/requetes/categories').listerCategories();

const reprise = (groupe = 'adultes') => construireReprise(tour2, groupe, saison, categories);
const joueursRepris = () => new Map(reprise().clubs.flatMap((c) => c.joueurs).map((j) => [j.id, j]));
const inscritsTour2 = () => db.prepare('SELECT joueur_id FROM inscriptions WHERE phase_id = ? ORDER BY joueur_id').all(tour2.id).map((i) => i.joueur_id);
const inscrire = (locals, corps) =>
  servir('/joueurs', require('../src/routes/joueurs'), locals, async (envoyer) => {
    const params = new URLSearchParams(corps.map(([cle, valeur]) => [cle, String(valeur)]));
    inscrire.statut = (await envoyer('/joueurs/inscriptions/masse', params)).status;
  });

test('afficher la liste ne reporte personne, seuls les joueurs coches sont inscrits', async () => {
  const ids = creerJoueursPresents(150);
  assert.equal(joueursRepris().size, 150);
  assert.deepEqual(inscritsTour2(), []);

  // Plus de 100 cases cochees : la liste entiere doit arriver au serveur.
  const coches = ids.slice(0, 130);
  await inscrire({ phaseActif: tour2, groupeActif: 'adultes' }, [['phaseId', tour2.id], ['groupe', 'adultes'], ...coches.map((id) => ['joueurIds', id])]);
  assert.deepEqual(inscritsTour2(), coches);

  const apres = joueursRepris();
  assert.equal(apres.get(ids[0]).selectionnable, false);
  assert.equal(apres.get(ids[0]).dejaInscrit, true);
  assert.equal(apres.get(ids[149]).selectionnable, true);
});

test("n'inscrit personne si le tournoi actif a change entre-temps", async () => {
  const [id] = creerJoueursPresents(4);
  await inscrire({ phaseActif: tour2, groupeActif: 'jeunes' }, [['phaseId', tour2.id], ['groupe', 'adultes'], ['joueurIds', id]]);
  assert.equal(inscrire.statut, 400);
  await inscrire({ phaseActif: tour2, groupeActif: 'adultes' }, [['phaseId', tour1.id], ['groupe', 'adultes'], ['joueurIds', id]]);
  assert.equal(inscrire.statut, 400);
  assert.deepEqual(inscritsTour2(), []);
});

test('signale presence, changement de categorie et joueur sans categorie', () => {
  const [present, absent, change, sansCategorie] = creerJoueursPresents(4);
  db.prepare('UPDATE presences SET present = 0, absent = 1 WHERE tournoi_id = ? AND joueur_id = ?').run(TOURNOI_ID, absent);
  db.prepare('UPDATE joueurs SET classement = 75 WHERE id = ?').run(change);
  db.prepare('UPDATE joueurs SET annee_naissance = 2014 WHERE id = ?').run(sansCategorie); // minime : jamais en adultes

  const joueurs = joueursRepris();
  assert.equal(joueurs.get(present).present, true);
  assert.equal(joueurs.get(present).changeCategorie, false);
  assert.equal(joueurs.get(absent).absent, true);
  assert.equal(joueurs.get(change).changeCategorie, true);
  assert.equal(joueurs.get(sansCategorie).selectionnable, false);
  assert.deepEqual(reprise('jeunes').clubs, [], 'les adultes ne sont pas proposes chez les jeunes');
});

test('aucune reprise possible au 1er tour', () => {
  assert.equal(construireReprise(tour1, 'adultes', saison, categories), null);
});

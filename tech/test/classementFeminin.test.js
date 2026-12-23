const test = require('node:test');
const assert = require('node:assert/strict');
const { db, tournoi, TOURNOI_ID, creerJoueursPresents, servir } = require('./preparation');
const categorieService = require('../src/services/categorieService');
const classementPouleService = require('../src/services/classementPouleService');
const tirageService = require('../src/services/tirageService');
const pointsService = require('../src/services/pointsService');
const XLSX = require('xlsx');
const { parserFichierJoueurs } = require('../src/services/joueursImportService');
const { formaterClassement, nomComplet } = require('../src/services/texteService');

const phaseActif = require('../src/db/requetes/phases').obtenirPhaseDetaillee(tournoi.phase_id);
const locals = { cheminActuel: '/', anneeCopyright: 2026, versionApp: 'test', modeDemo: false, protectionActive: false, groupesParCompetitionNav: [], tablesLibresNav: null, alerteSauvegarde: null, phaseActif, groupeActif: 'adultes' };
const categories = require('../src/db/requetes/categories').listerCategories();
const saison = { annee_debut: 2026 };

test('une joueuse s\'ecrit "95-D", un joueur "95"', () => {
  assert.equal(formaterClassement('F', 95), '95-D');
  assert.equal(formaterClassement('H', 95), 95);
  assert.equal(nomComplet({ nom: 'A', prenom: 'B', sexe: 'F', classement: 35 }), 'A B (35-D · Sans club)');
});

test('la categorie d\'une joueuse suit son equivalence homme (+15)', () => {
  const serie = (sexe, classement) =>
    categorieService.calculerCategoriesJoueurPourGroupe({ sexe, classement, annee_naissance: 1990 }, saison, categories, 'adultes').map((c) => c.code).join();
  // 75-D = 90 : serie 95-90-85, pas 80-75-70 (exemple donne par le club).
  const attendu = { 95: '95-90-85', 85: '95-90-85', 80: '95-90-85', 75: '95-90-85', 70: '95-90-85', 65: '80-75-70', 55: '80-75-70', 50: '65-60', 45: '65-60', 40: '55-50', 35: '55-50' };
  Object.entries(attendu).forEach(([classement, code]) => assert.equal(serie('F', Number(classement)), code, `${classement}-D`));
  assert.equal(serie('H', 75), '80-75-70');
});

test('au tirage et a egalite, une joueuse est comparee avec +15', () => {
  const j = (id, sexe, classement) => ({ id, nom: `J${id}`, prenom: 'T', sexe, classement });
  assert.equal(tirageService.classementTirage(j(1, 'F', 80)), 95);
  assert.equal(tirageService.classementTirage(j(1, 'F', 95)), 110);

  const liste = [j(1, 'F', 85), j(2, 'H', 95), j(3, 'F', 75), j(4, 'H', 85)]; // 100, 95, 90, 85
  const ids = classementPouleService.calculerClassementPoule(liste.map((x) => ({ ...x, rang: null }))).classement.map((c) => c.joueur.id);
  assert.deepEqual(ids, [4, 3, 2, 1]);
  const general = pointsService.calculerOrdreGeneralTournoi(liste.map((x) => ({ ...x, present: 1 })), [], null, null);
  assert.deepEqual(general.map((c) => c.joueur.id), [4, 3, 2, 1]);

  // Deux poules : les deux meilleures equivalences (85 et 90) sont en tete.
  const tetes = tirageService.composerPoules([...liste, j(5, 'H', 95), j(6, 'H', 95)], 2, null).poules.map((p) => p[0].id).sort();
  assert.deepEqual(tetes, [3, 4]);
});

test('les pages et la recherche affichent XX-D pour une joueuse, y compris dans les tableaux', async () => {
  const ids = creerJoueursPresents(8);
  db.prepare("UPDATE joueurs SET sexe = 'F', classement = 75").run();
  const lignes = require('../src/db/requetes/presences').listerPresencesTournoi(TOURNOI_ID, tournoi.phase_id, tournoi.categorie_id);
  assert.equal(lignes.length, ids.length);
  const routes = Object.fromEntries(['poules', 'tableaux', 'joueurs', 'emargement', 'pilotage', 'resultats'].map((r) => [`/${r}`, require(`../src/routes/${r}`)]));
  routes['/affichage'] = require('../src/routes/affichageSalle');
  await servir(routes, null, locals, async (envoyer, lire) => {
    assert.equal(require('../src/services/rechercheJoueurService').rechercherJoueurs(tournoi.phase_id, 'Joueur1')[0].classement, '75-D');
    await envoyer(`/poules/${TOURNOI_ID}/generer`, { nombrePoules: 2 });
    const pages = { emargement: '/emargement', joueurs: '/joueurs', poules: '/poules' };
    for (const [nom, chemin] of Object.entries(pages)) {
      const html = await lire(chemin);
      assert.ok(html.includes('75-D'), nom);
    }
    await envoyer(`/poules/${TOURNOI_ID}/valider`);
    for (const p of db.prepare('SELECT id FROM poules').all()) {
      const ordre = db.prepare('SELECT joueur_id AS id FROM poule_joueurs WHERE poule_id = ? ORDER BY position').all(p.id).map((x) => x.id).join();
      await envoyer(`/poules/${TOURNOI_ID}/classement`, { pouleId: p.id, ordre });
    }
    const matchs = require('../src/db/requetes/matchsTableau');
    const tableau = db.prepare('SELECT id FROM tableaux LIMIT 1').get();
    assert.ok(matchs.listerMatchs(tableau.id).some((m) => m.joueur1_sexe === 'F' && m.joueur2_sexe === 'F'));
    assert.ok(matchs.listerMatchsImprimablesTournoi(TOURNOI_ID).every((m) => m.joueur1_sexe === 'F'));
    assert.ok(matchs.listerJoueursActifsTournoi(TOURNOI_ID).every((x) => x.sexe === 'F'));
    for (const chemin of ['/tableaux', `/tableaux/${TOURNOI_ID}/imprimer`, '/pilotage', '/affichage', '/poules']) {
      const html = await lire(chemin);
      assert.ok(html.includes('75-D'), chemin);
      assert.doesNotMatch(html, /undefined|\b75 ·|\(75\)|>\s*75\s*</, chemin);
    }
  });
});

test('saisie : 95-D a 35-D pour une joueuse, plus fort refuse', async () => {
  creerJoueursPresents(0);
  const saisir = { numeroLicence: '7654321', nom: 'Dupont', prenom: 'Lea', sexe: 'F', anneeNaissance: '1990' };
  await servir('/joueurs', require('../src/routes/joueurs'), locals, async (envoyer) => {
    const refus = await (await envoyer('/joueurs', { ...saisir, classement: '30' })).text();
    assert.ok(refus.includes('de 95-D à 35-D'));
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM joueurs').get().n, 0);
    await envoyer('/joueurs', { ...saisir, classement: '35' });
    assert.equal(db.prepare('SELECT classement FROM joueurs').get().classement, 35);
  });
});

test('import : "95-D" et "95" sont acceptes pour une joueuse, "30" et un homme en "-D" refuses', () => {
  const feuille = XLSX.utils.aoa_to_sheet([
    ['Licence', 'Nom', 'Prenom', 'Sexe', 'Classement'],
    ['1', 'A', 'Lea', 'F', '95-D'],
    ['2', 'B', 'Zoe', 'F', 80],
    ['3', 'C', 'Eva', 'F', 30],
    ['4', 'D', 'Tom', 'H', '80-D'],
  ]);
  const classeur = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(classeur, feuille, 'Joueurs');
  const { lignes, erreurs } = parserFichierJoueurs(XLSX.write(classeur, { type: 'buffer', bookType: 'xlsx' }), 'adultes', saison, categories);
  assert.deepEqual(lignes.map((l) => l.classement), [95, 80]);
  assert.equal(erreurs.length, 2);
  assert.match(erreurs[0], /95-D à 35-D/);
});

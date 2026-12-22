// Joue un tournoi complet pour chaque nombre de poules pris en charge, avec
// des poules de 4, de 3, melangees, et avec des absents.
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, tournoi, TOURNOI_ID, creerJoueursPresents } = require('./preparation');

const poulesDb = require('../src/db/requetes/poules');
const presencesDb = require('../src/db/requetes/presences');
const tableauxDb = require('../src/db/requetes/tableaux');
const matchsTableauDb = require('../src/db/requetes/matchsTableau');
const sortieService = require('../src/services/sortieService');
const pointsService = require('../src/services/pointsService');
const { categorieEntierementTerminee } = require('../src/services/arbreTableauService');

// Generateur pseudo-aleatoire fixe : un echec est toujours reproductible.
function creerAlea(graine) {
  let etat = graine;
  return () => {
    etat = (etat * 1103515245 + 12345) % 2147483648;
    return etat / 2147483648;
  };
}

function matchsJouables() {
  return db
    .prepare(
      `SELECT m.id, m.tableau_id FROM matchs_tableau m JOIN tableaux t ON t.id = m.tableau_id
       WHERE t.tournoi_id = ? AND m.vainqueur_id IS NULL AND m.joueur1_id IS NOT NULL AND m.joueur2_id IS NOT NULL
       ORDER BY m.tour, m.id`
    )
    .all(TOURNOI_ID);
}

function jouerTournoi(tailles, alea, tauxAbsents) {
  const ids = creerJoueursPresents(tailles.reduce((a, b) => a + b, 0));
  const poules = tailles.map((taille, index) => {
    const id = poulesDb.creerPoule(TOURNOI_ID, index + 1);
    const joueurs = ids.splice(0, taille);
    joueurs.forEach((joueurId, position) => poulesDb.ajouterJoueurPoule(id, joueurId, position + 1));
    return { id, joueurs };
  });
  poulesDb.validerPoulesTournoi(TOURNOI_ID);
  sortieService.creerSqueletteTableaux(TOURNOI_ID);

  const rangEnPoule = new Map();
  poules.forEach((poule, index) => {
    assert.equal(categorieEntierementTerminee(TOURNOI_ID), false, `terminee alors que la poule ${index + 1} n'est pas classee`);
    const presents = poule.joueurs.filter((id) => {
      if (alea() >= tauxAbsents) return true;
      presencesDb.definirAbsent(TOURNOI_ID, id, true);
      return false;
    });
    presents.forEach((id, i) => rangEnPoule.set(id, i + 1));
    poulesDb.definirClassementPoule(poule.id, presents);
    sortieService.completerTableauxHautBas(TOURNOI_ID);
  });

  let matchs = matchsJouables();
  while (matchs.length) {
    assert.equal(categorieEntierementTerminee(TOURNOI_ID), false, 'terminee alors que des matchs restent a jouer');
    const { id, tableau_id: tableauId } = matchs[0];
    const gagne1 = alea() < 0.5;
    matchsTableauDb.enregistrerScoreMatch(id, gagne1 ? 1 : 0, gagne1 ? 0 : 1, null);
    matchsTableauDb.recalculerTableau(tableauId, tableauxDb.listerPositions(tableauId));
    matchs = matchsJouables();
  }
  return rangEnPoule;
}

function verifierClassement(rangEnPoule) {
  assert.equal(categorieEntierementTerminee(TOURNOI_ID), true, 'categorie jamais terminee');

  const lister = (type) => {
    const tableau = tableauxDb.obtenirTableau(TOURNOI_ID, type);
    return tableau ? matchsTableauDb.listerMatchs(tableau.id) : null;
  };
  const haut = lister('haut');
  const classement = pointsService
    .calculerOrdreGeneralTournoi(presencesDb.listerPresencesTournoi(TOURNOI_ID, tournoi.phase_id, tournoi.categorie_id), [], haut, lister('bas'))
    .map((c) => c.joueur.id);

  assert.equal(new Set(classement).size, rangEnPoule.size, 'chaque present est classe une seule fois');
  const finale = haut.reduce((a, b) => (b.tour > a.tour ? b : a));
  if (finale.vainqueur_id) assert.equal(classement[0], finale.vainqueur_id, 'le vainqueur du Haut est premier');

  const nombreHaut = [...rangEnPoule.values()].filter((rang) => rang <= 2).length;
  const malPlaces = classement.slice(0, nombreHaut).filter((id) => rangEnPoule.get(id) > 2);
  assert.deepEqual(malPlaces, [], 'aucun joueur du Bas devant un qualifie du Haut');

  // Etre elimine plus tot ne rapporte jamais une meilleure place.
  const tourElimination = new Map([[finale.vainqueur_id, Infinity]]);
  haut.forEach((m) => {
    if (m.vainqueur_id && m.joueur1_id && m.joueur2_id) tourElimination.set(m.vainqueur_id === m.joueur1_id ? m.joueur2_id : m.joueur1_id, m.tour);
  });
  const tours = classement.slice(0, nombreHaut).map((id) => tourElimination.get(id));
  assert.deepEqual(tours, [...tours].sort((a, b) => (a === b ? 0 : b > a ? 1 : -1)), 'ordre du Haut conforme aux tours atteints');
}

for (let nombrePoules = 1; nombrePoules <= 20; nombrePoules += 1) {
  test(`${nombrePoules} poule(s)`, () => {
    const alea = creerAlea(nombrePoules);
    const remplir = (choix) => Array.from({ length: nombrePoules }, (_, i) => choix(i));
    const scenarios = [
      [remplir(() => 4), 0],
      [remplir(() => 3), 0],
      [remplir((i) => (i === 0 ? 4 : 3)), 0],
      [remplir((i) => (i < nombrePoules / 2 ? 4 : 3)), 0],
      [remplir(() => 4), 0.15],
      [remplir(() => 3), 0.3],
    ];
    scenarios.forEach(([tailles, tauxAbsents]) => verifierClassement(jouerTournoi(tailles, alea, tauxAbsents)));
  });
}

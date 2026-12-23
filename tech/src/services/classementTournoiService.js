// ============================================================================
// Service - Classement d'un tournoi (tour x categorie) charge depuis la base,
// et classement cumule sur les 2 tours. Partage par /resultats et /documents.
//
// Les points sont enregistres (resultats_points) a chaque calcul. Le cumul
// recalcule TOUJOURS les deux tours : lire les points enregistres de l'autre
// tour donnait un total perime si un resultat y avait change depuis la
// derniere ouverture de sa page Resultats.
// ============================================================================

const tournoisDb = require('../db/requetes/tournois');
const phasesDb = require('../db/requetes/phases');
const poulesDb = require('../db/requetes/poules');
const tableauxDb = require('../db/requetes/tableaux');
const matchsTableauDb = require('../db/requetes/matchsTableau');
const presencesDb = require('../db/requetes/presences');
const resultatsPointsDb = require('../db/requetes/resultatsPoints');
const pointsService = require('./pointsService');
const { calculerResultatsPoules } = require('./sortieService');

function listerMatchsBracket(tournoiId, typeBracket) {
  const tableau = tableauxDb.obtenirTableau(tournoiId, typeBracket);
  return tableau ? matchsTableauDb.listerMatchs(tableau.id) : null;
}

function calculerEtEnregistrerClassement(tournoi) {
  const classement = pointsService.calculerClassementTournoi(
    tournoi,
    presencesDb.listerPresencesTournoi(tournoi.id, tournoi.phase_id, tournoi.categorie_id),
    calculerResultatsPoules(tournoi.id),
    listerMatchsBracket(tournoi.id, 'haut'),
    listerMatchsBracket(tournoi.id, 'bas')
  );
  resultatsPointsDb.enregistrerPoints(
    tournoi.id,
    classement.map((c) => ({ joueurId: c.joueur.id, rang: c.rang, points: c.points, present: c.present }))
  );
  return classement;
}

// Null tant que moins de 2 tours ont un tirage valide : avant cela, les
// points d'un tour ne refletent que le classement federal des presents.
function calculerCumul(tournoi) {
  const phaseSuivante = phasesDb.obtenirPhaseSuivante(tournoi.phase_id);
  const phasesLiees = [
    tournoi.phase_id,
    ...phasesDb.listerChainePhasesPrecedentes(tournoi.phase_id).map((p) => p.id),
    ...(phaseSuivante ? [phaseSuivante.id] : []),
  ];
  const toursJoues = [...new Set(phasesLiees)]
    .map((phaseId) => tournoisDb.obtenirTournoiParPhaseCategorie(phaseId, tournoi.categorie_id))
    .filter((t) => t && poulesDb.tirageEstValide(t.id))
    .sort((a, b) => a.phase_ordre - b.phase_ordre); // detail affiche dans l'ordre des tours
  if (toursJoues.length < 2) return null;

  return pointsService.calculerClassementCumule(
    toursJoues.map((t) => {
      calculerEtEnregistrerClassement(t);
      return { phaseNom: t.phase_nom, points: resultatsPointsDb.listerParTournoi(t.id) };
    })
  );
}

module.exports = { calculerEtEnregistrerClassement, calculerCumul };

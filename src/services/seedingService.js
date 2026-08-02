// ============================================================================
// Service - Ensemencement du tirage des poules du 2nd tour a partir du
// classement general (tous sexes confondus) du 1er tour de la meme
// categorie : le 1er joueur du 1er tour devient la tete de serie n°1 du 2nd
// tour (poule 1, position 1), quel que soit son sexe.
//
// Retourne null quand il n'y a rien d'exploitable (1er tour lui-meme, ou 1er
// tour pas encore tire) : tirageService retombe alors sur le tirage par
// classement federal habituel.
// ============================================================================

const tournoisDb = require('../db/requetes/tournois');
const poulesDb = require('../db/requetes/poules');
const presencesDb = require('../db/requetes/presences');
const tableauxDb = require('../db/requetes/tableaux');
const matchsTableauDb = require('../db/requetes/matchsTableau');
const classementPouleService = require('./classementPouleService');
const pointsService = require('./pointsService');

function construireOrdreSeedTour2(tournoiActuel) {
  if (!tournoiActuel.phase_precedente_id) return null; // pas de tour precedent (ex. 1er tour lui-meme)

  const tournoiTour1 = tournoisDb.obtenirTournoiParPhaseCategorie(tournoiActuel.phase_precedente_id, tournoiActuel.categorie_id);
  if (!tournoiTour1) return null;

  const poulesTour1 = poulesDb.listerPoulesAvecJoueursEtPresence(tournoiTour1.id);
  if (!poulesTour1.length) return null; // le 1er tour n'a pas ete tire -> rien d'exploitable

  const inscritsTour1 = presencesDb.listerPresencesTournoi(tournoiTour1.id, tournoiTour1.competition_id, tournoiTour1.categorie_id);
  const poulesAvecResultatsTour1 = poulesTour1.map((p) => ({
    classement: classementPouleService.calculerClassementPoule(p.joueurs).classement,
  }));

  const tableauHaut = tableauxDb.obtenirTableau(tournoiTour1.id, 'haut');
  const tableauBas = tableauxDb.obtenirTableau(tournoiTour1.id, 'bas');
  const matchsHaut = tableauHaut ? matchsTableauDb.listerMatchs(tableauHaut.id) : null;
  const matchsBas = tableauBas ? matchsTableauDb.listerMatchs(tableauBas.id) : null;

  const classesGeneral = pointsService.calculerOrdreGeneralTournoi(inscritsTour1, poulesAvecResultatsTour1, matchsHaut, matchsBas);
  return classesGeneral.map((c) => c.joueur.id);
}

module.exports = { construireOrdreSeedTour2 };

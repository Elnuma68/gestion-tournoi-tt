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

// Joueurs presents a CE tour mais absents de l'ordre de tete de serie du
// tour precedent (nouvel inscrit, ou absent au tour precedent) — cf.
// routes/poules.js, formulaire de placement demande a l'organisateur pour
// chacun d'eux (POST /:tournoiId/generer). Sans objet si ordreSeedForce est
// null (pas de tour precedent exploitable) : dans ce cas TOUS les joueurs
// sont "nouveaux", il n'y a rien de special a leur demander individuellement,
// le tirage se fait normalement par classement federal.
function trouverNouveauxJoueurs(joueursPresents, ordreSeedForce) {
  if (!ordreSeedForce) return [];
  const idsConnus = new Set(ordreSeedForce);
  return joueursPresents.filter((j) => !idsConnus.has(j.id));
}

// Ordre de tete de serie du tour precedent, filtre aux SEULS joueurs
// egalement presents a ce tour (exception 1 : un joueur du tour precedent
// absent a ce tour est simplement retire de la liste — tous les suivants
// remontent automatiquement d'un rang, .filter() ne laissant jamais de trou
// dans le tableau resultant, sans rien avoir a recalculer explicitement).
function filtrerOrdrePourPresents(ordreSeedForce, joueursPresents) {
  const idsPresents = new Set(joueursPresents.map((j) => j.id));
  return ordreSeedForce.filter((id) => idsPresents.has(id));
}

// Insere les nouveaux joueurs (exception 2) dans l'ordre de tete de serie du
// tour precedent DEJA FILTRE aux joueurs presents a ce tour (cf.
// filtrerOrdrePourPresents ci-dessus — primordial : inserer dans l'ordre
// BRUT, non filtre, decalerait la position finale de chaque nouveau joueur
// du nombre d'absents rencontres avant son point d'insertion), chacun a la
// position choisie par l'organisateur (cf. routes/poules.js) — 1 = tete de
// serie n°1 du tirage. Traite les insertions dans l'ordre CROISSANT de
// position demandee : une fois une position "posee", les insertions
// suivantes (plus loin dans la liste) ne la decalent jamais, ce qui garantit
// que la position finale de chaque nouveau joueur correspond exactement a ce
// qui a ete demande, quel que soit l'ordre de saisie dans le formulaire (cf.
// splice, qui decale tout ce qui suit l'index d'insertion — jamais ce qui
// precede).
// @param {Array<number>} ordreFiltre - ids du tour precedent PRESENTS a ce tour, du plus fort au plus faible (cf. filtrerOrdrePourPresents)
// @param {Map<number, number>} positionsParJoueurId - id du nouveau joueur -> position demandee (1-indexee)
// @returns {Array<number>} ordre complet (ordreFiltre + nouveaux joueurs), aux positions demandees
function fusionnerOrdreAvecNouveaux(ordreFiltre, positionsParJoueurId) {
  const resultat = [...ordreFiltre];
  const aInserer = [...positionsParJoueurId.entries()]
    .map(([id, position]) => ({ id, position }))
    .sort((a, b) => a.position - b.position);
  aInserer.forEach(({ id, position }) => {
    const index = Math.min(Math.max(position - 1, 0), resultat.length);
    resultat.splice(index, 0, id);
  });
  return resultat;
}

module.exports = { construireOrdreSeedTour2, trouverNouveauxJoueurs, filtrerOrdrePourPresents, fusionnerOrdreAvecNouveaux };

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
const tirageService = require('./tirageService');

function construireOrdreSeedTour2(tournoiActuel) {
  if (!tournoiActuel.phase_precedente_id) return null; // pas de tour precedent (ex. 1er tour lui-meme)

  const tournoiTour1 = tournoisDb.obtenirTournoiParPhaseCategorie(tournoiActuel.phase_precedente_id, tournoiActuel.categorie_id);
  if (!tournoiTour1) return null;

  const poulesTour1 = poulesDb.listerPoulesAvecJoueursEtPresence(tournoiTour1.id);
  if (!poulesTour1.length) return null; // le 1er tour n'a pas ete tire -> rien d'exploitable

  const inscritsTour1 = presencesDb.listerPresencesTournoi(tournoiTour1.id, tournoiTour1.phase_id, tournoiTour1.categorie_id);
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

// Point de depart de l'ecran "serpent" (cf. poules/placement_nouveaux.ejs).
// Les joueurs du tour precedent sont deja a leur place ; un nouveau joueur
// retrouve celle choisie au tirage precedent (juste derriere le meme joueur),
// sinon il reste a placer. Si le tirage precedent ne suivait pas ce
// classement (fait avant la fin du 1er tour, resultat corrige depuis), ses
// places n'ont plus de sens : tous les nouveaux joueurs sont a replacer.
// @param {Array<Array<number>>|null} poulesPrecedentes - ids par poule du dernier tirage genere (tirage_initial_json)
// @returns {{ ordre: Array<number>, aPlacer: Array<number> }}
function preparerSerpent(ordreFiltre, nouveauxJoueurs, poulesPrecedentes) {
  const ordre = [...ordreFiltre];
  const restants = new Set(nouveauxJoueurs.map((j) => j.id));
  const precedent = poulesPrecedentes ? tirageService.lireSerpent(poulesPrecedentes) : [];
  const connus = new Set(ordreFiltre);
  const connusPrecedents = precedent.filter((id) => connus.has(id));
  const rangs = new Map(ordreFiltre.map((id, index) => [id, index]));
  const memeOrdre = connusPrecedents.every((id, i) => i === 0 || rangs.get(connusPrecedents[i - 1]) < rangs.get(id));

  if (memeOrdre) {
    let index = 0; // place juste apres le dernier joueur rencontre
    precedent.forEach((id) => {
      if (restants.delete(id)) {
        ordre.splice(index, 0, id);
        index += 1;
      } else if (connus.has(id)) {
        index = ordre.indexOf(id) + 1;
      }
    });
  }
  return { ordre, aPlacer: [...restants] };
}

// Ordre complet renvoye par l'ecran "serpent" ("12,5,8..."). Null s'il manque
// un joueur ou si l'ordre des joueurs du tour precedent a ete modifie (page
// restee ouverte pendant un pointage, une correction du 1er tour...) : seuls
// les nouveaux joueurs se placent a la main.
function lireOrdreSerpent(texte, ordreFiltre, nouveauxJoueurs) {
  const ordre = String(texte || '').split(',').map(Number);
  const nouveaux = new Set(nouveauxJoueurs.map((j) => j.id));
  const nouveauxLus = ordre.filter((id) => nouveaux.has(id));
  const connusLus = ordre.filter((id) => !nouveaux.has(id));
  const complet = nouveauxLus.length === nouveaux.size && new Set(nouveauxLus).size === nouveaux.size;
  return complet && connusLus.join() === ordreFiltre.join() ? ordre : null;
}

module.exports = { construireOrdreSeedTour2, trouverNouveauxJoueurs, filtrerOrdrePourPresents, preparerSerpent, lireOrdreSerpent };

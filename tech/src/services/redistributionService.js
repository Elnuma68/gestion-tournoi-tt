// ============================================================================
// Service - Validation et redistribution manuelle des poules
//
// Une poule doit contenir 3 ou 4 joueurs : dans le cas contraire, le
// lancement du tournoi (validation du tirage) doit rester bloque tant que
// l'organisateur n'a pas corrige manuellement la repartition (echange d'un
// joueur entre deux poules, ou deplacement pour transformer une poule de 3
// en 4 ou l'inverse).
//
// Cas particulier : une poule ou trop de joueurs sont tagues "potentiellement
// absents" ne laisse plus assez de vrais competiteurs pour que la poule ait
// un sens (ex. 2 absents sur une poule de 4, ou 1 seul absent sur une poule
// de 3 : il ne reste alors que 2 joueurs reellement en jeu). Signale comme
// avertissement (non bloquant : l'organisateur peut juger que c'est
// acceptable, ou deplacer un des joueurs tagues dans une autre poule).
// ============================================================================

const { nomComplet } = require('./texteService');

/**
 * Verifie que toutes les poules d'un tournoi ont 3 ou 4 joueurs.
 * @param {Array} poulesAvecJoueurs - [{ id, numero, joueurs: [...] }]
 * @returns {{ valide: boolean, erreurs: Array }}
 */
function validerTaillesPoules(poulesAvecJoueurs) {
  const erreurs = poulesAvecJoueurs
    .filter((p) => p.joueurs.length < 3 || p.joueurs.length > 4)
    .map((p) => ({
      pouleId: p.id,
      numero: p.numero,
      taille: p.joueurs.length,
      message: `Poule ${p.numero} : ${p.joueurs.length} joueur(s) — une poule doit contenir 3 ou 4 joueurs.`,
    }));

  return { valide: erreurs.length === 0, erreurs };
}

// Nombre minimum de joueurs reellement en jeu en dessous duquel une poule
// perd son sens (round-robin degenere a un seul match ou moins).
const SEUIL_JOUEURS_REELS_MINIMUM = 2;

/**
 * Detecte les poules ou trop de joueurs tagues "potentiellement absents" ne
 * laisseraient plus assez de vrais competiteurs si l'absence se confirmait
 * (ex. 2 absents dans une poule de 4, 1 absent dans une poule de 3 — dans
 * les deux cas il ne resterait que 2 joueurs reels).
 * @param {Array} poulesAvecJoueurs - [{ id, numero, joueurs: [{ potentiellement_absent, ... }] }]
 */
function detecterAbsentsMultiples(poulesAvecJoueurs) {
  return poulesAvecJoueurs
    .map((p) => ({ poule: p, tagges: p.joueurs.filter((j) => j.potentiellement_absent) }))
    .filter(({ poule, tagges }) => tagges.length > 0 && poule.joueurs.length - tagges.length <= SEUIL_JOUEURS_REELS_MINIMUM)
    .map(({ poule, tagges }) => ({
      pouleId: poule.id,
      numero: poule.numero,
      joueurs: tagges,
      message: `Poule ${poule.numero} (${poule.joueurs.length} joueurs) : ${tagges.length} joueur(s) tagué(s) potentiellement absent(s) (${tagges
        .map(nomComplet)
        .join(', ')}) — il ne resterait que ${poule.joueurs.length - tagges.length} joueur(s) réel(s), déplacez-en un dans une autre poule.`,
    }));
}

/**
 * Verification globale avant de pouvoir lancer/valider un tirage.
 */
function verifierPretPourValidation(poulesAvecJoueurs) {
  const { valide: taillesValides, erreurs: erreursTailles } = validerTaillesPoules(poulesAvecJoueurs);
  const avertissementsAbsents = detecterAbsentsMultiples(poulesAvecJoueurs);

  return {
    pret: taillesValides,
    erreursTailles,
    avertissementsAbsents,
  };
}

module.exports = {
  validerTaillesPoules,
  detecterAbsentsMultiples,
  verifierPretPourValidation,
};

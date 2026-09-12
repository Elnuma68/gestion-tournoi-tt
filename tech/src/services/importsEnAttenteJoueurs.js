// ============================================================================
// Stockage temporaire (en memoire) d'un diff d'import de joueurs en attente
// de confirmation (garde-fou avant suppression). Un seul organisateur utilise
// l'application a la fois : pas besoin de session/BDD pour ca, juste d'un
// jeton opaque le temps de l'ecran de confirmation.
// ============================================================================

const { randomUUID } = require('crypto');

const DUREE_EXPIRATION_MS = 30 * 60 * 1000; // 30 minutes

const enAttente = new Map();

function nettoyerExpires() {
  const maintenant = Date.now();
  for (const [jeton, entree] of enAttente) {
    if (maintenant - entree.creeLe > DUREE_EXPIRATION_MS) enAttente.delete(jeton);
  }
}

function stocker(diff) {
  nettoyerExpires();
  const jeton = randomUUID();
  enAttente.set(jeton, { ...diff, creeLe: Date.now() });
  return jeton;
}

function recuperer(jeton) {
  nettoyerExpires();
  return enAttente.get(jeton) || null;
}

function supprimer(jeton) {
  enAttente.delete(jeton);
}

module.exports = { stocker, recuperer, supprimer };

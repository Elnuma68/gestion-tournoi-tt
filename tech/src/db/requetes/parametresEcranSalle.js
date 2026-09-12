// ============================================================================
// Requetes SQL - Reglages de l'ecran salle (une seule ligne, id=1, meme
// convention que la table "protection").
// ============================================================================

const db = require('../connexion');

function obtenirDelaiRafraichissementMinutes() {
  const ligne = db.prepare('SELECT delai_rafraichissement_minutes FROM parametres_ecran_salle WHERE id = 1').get();
  return ligne ? ligne.delai_rafraichissement_minutes : 1.5;
}

function definirDelaiRafraichissementMinutes(minutes) {
  db.prepare('UPDATE parametres_ecran_salle SET delai_rafraichissement_minutes = ? WHERE id = 1').run(minutes);
}

module.exports = { obtenirDelaiRafraichissementMinutes, definirDelaiRafraichissementMinutes };

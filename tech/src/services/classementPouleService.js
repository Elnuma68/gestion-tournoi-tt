// ============================================================================
// Service - Classement d'une poule
//
// Le classement final (1er/2e/3e/4e) est saisi DIRECTEMENT par l'organisateur
// (cf. routes/poules.js, poule_joueurs.rang) — pas de calcul a partir des
// scores individuels de chaque match (l'organisateur suit les matchs sur la
// feuille de poule papier, cf. pdfService, et ne saisit que le resultat
// final dans l'application).
//
// Un joueur confirme absent (`joueur.absent`) est toujours classe dernier de
// sa poule, quel que soit son rang eventuellement saisi avant coup — il
// reste inscrit dans la poule (pas retire) mais sera exclu des tableaux
// finaux (sortieService).
// ============================================================================

const { calculerClassementAjuste } = require('./categorieService');

const parClassement = (a, b) => calculerClassementAjuste(a.sexe, a.classement) - calculerClassementAjuste(b.sexe, b.classement);

/**
 * Calcule le classement d'une poule a partir des rangs saisis manuellement.
 * @param {Array} joueurs - joueurs de la poule, chacun avec { rang, absent, sexe, classement }
 * @returns {{ classement: Array<{joueur, rang}>, pouleComplete: boolean }}
 */
function calculerClassementPoule(joueurs) {
  const presents = joueurs.filter((j) => !j.absent);
  const absents = joueurs.filter((j) => j.absent);

  const classes = presents.filter((j) => j.rang !== null && j.rang !== undefined).sort((a, b) => a.rang - b.rang);
  const nonClasses = presents
    .filter((j) => j.rang === null || j.rang === undefined)
    .sort(parClassement);
  const absentsTries = [...absents].sort(parClassement);

  const classement = [...classes, ...nonClasses, ...absentsTries].map((joueur) => ({ joueur }));
  classement.forEach((s, index) => { s.rang = index + 1; });

  const pouleComplete = classes.length === presents.length;

  return { classement, pouleComplete };
}

module.exports = {
  calculerClassementPoule,
};

// ============================================================================
// Reference (editable) - Placement des qualifies de poule dans le tableau
// final a elimination directe. Editable depuis Parametrage (cf.
// routes/placementsQualifies.js) sans reconstruire l'executable ; stockee en
// base (cf. db/requetes/placementsQualifies.js), amorcee au premier
// demarrage avec les 19 configs officielles transcrites du document club
// (cf. migrationPlacementsQualifies.js).
//
// La meme reference sert pour le Haut (rangs 1/2) et le Bas (rangs 3/4), cf.
// sortieService.
//
// Format par entree :
//   mainSize   : taille du tableau principal (puissance de 2)
//   slots      : { [seed 1..mainSize]: { rang, poule } | null (exempt ou
//                  cible d'avant-tour) } — seed = ordre de tete de serie
//                  standard (cf. ordreSeedsDansTableau dans tirageService),
//                  PAS la position physique dans l'arbre.
//   avantTours : [{ a: {rang,poule}, b: {rang,poule}, cible: seed }]
//                matchs preliminaires ("avant-tour") dont le vainqueur
//                occupe le seed "cible" du tableau principal.
// ============================================================================

const placementsQualifiesDb = require('../db/requetes/placementsQualifies');

function obtenirReferencePlacement(nombrePoules) {
  if (nombrePoules === 1) {
    // Cas degenere non documente (une seule poule) : les rangs 1/2 (ou 3/4
    // pour le bas) de l'unique poule se rencontrent directement.
    return { mainSize: 2, slots: { 1: { rang: 1, poule: 1 }, 2: { rang: 2, poule: 1 } }, avantTours: [] };
  }
  if (nombrePoules < 1) return null;
  return placementsQualifiesDb.obtenirConfig(nombrePoules);
}

function obtenirNombrePoulesMax() {
  return placementsQualifiesDb.obtenirNombrePoulesMax();
}

module.exports = {
  obtenirReferencePlacement,
  obtenirNombrePoulesMax,
};

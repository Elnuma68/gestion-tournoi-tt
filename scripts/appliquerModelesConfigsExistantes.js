// ============================================================================
// Script ponctuel - Convertit les configurations de placement des qualifies
// qui utilisent encore un avant-tour (5, 9, 10, 17, 18, 19, 20 poules) vers
// le modele fixe recommande (le plus petit parmi 4/8/16/32/64/128 qui donne
// une case directe a chaque qualifie, sans le moindre avant-tour) -- demande
// explicite de l'organisateur apres avoir valide le resultat pour 20 poules.
//
// A executer avec GESTION_TOURNOI_DOSSIER_BASE pointant vers le dossier
// contenant data/tournoi.sqlite (ex. dist/, ou un dossier de test).
// ============================================================================

const placementsQualifiesDb = require('../src/db/requetes/placementsQualifies');
const { ordreSeedsDansTableau } = require('../src/services/tirageService');

const TAILLES_MODELES = [4, 8, 16, 32, 64, 128];

function tailleRecommandee(nombrePoules) {
  return TAILLES_MODELES.find((t) => t >= 2 * nombrePoules) || TAILLES_MODELES[TAILLES_MODELES.length - 1];
}

// Meme algorithme que propositionInitiale (routes/placementsQualifies.js) :
// poule K -> seed K (rang 1), poule K -> seed (mainSize+1-K) (rang 2) --
// separation maximale entre les 2 qualifies d'une meme poule.
function placementDirect(nombrePoules, mainSize) {
  const slots = {};
  for (let s = 1; s <= mainSize; s += 1) slots[s] = null;
  for (let k = 1; k <= nombrePoules; k += 1) {
    slots[k] = { rang: 1, poule: k };
    slots[mainSize + 1 - k] = { rang: 2, poule: k };
  }
  return slots;
}

function main() {
  const configsAvantTour = placementsQualifiesDb.listerConfigs().filter((c) => c.avantTours.length > 0);
  if (!configsAvantTour.length) {
    console.log('Aucune configuration avec avant-tour trouvee.');
    return;
  }

  configsAvantTour.forEach((config) => {
    const { nombrePoules } = config;
    const mainSize = tailleRecommandee(nombrePoules);
    const slots = placementDirect(nombrePoules, mainSize);
    // Sanity check : ordreSeedsDansTableau doit reussir pour cette taille
    // (puissance de 2) -- appel juste pour faire echouer tot si jamais pas.
    ordreSeedsDansTableau(mainSize);
    placementsQualifiesDb.enregistrerConfig({ nombrePoules, mainSize, slots, avantTours: [] });
    console.log(`${nombrePoules} poules : ${config.mainSize} places (${config.avantTours.length} avant-tours) -> ${mainSize} places (0 avant-tour)`);
  });
}

main();

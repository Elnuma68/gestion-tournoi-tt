// ============================================================================
// Script ponctuel - Convertit les configurations de placement des qualifies
// qui utilisent encore un avant-tour (5, 9, 10, 17, 18, 19, 20 poules) vers
// le modele fixe recommande (le plus petit parmi 4/8/16/32/64/128 qui donne
// une case directe a chaque qualifie, sans le moindre avant-tour).
//
// IMPORTANT : NE RECALCULE PAS un placement a partir de zero (une premiere
// version de ce script le faisait, avec un algorithme generique "poule K ->
// seed K" -- corrige : ca ne respectait PAS les positions du document/PDF
// officiel du club, verifiees ligne par ligne avec l'organisateur, ex.
// "17 a 20 poules faux, joueurs pas au bon emplacement"). Cette version
// DOUBLE la reference D'ORIGINE a la place : chaque ancien seed s
// (1..ancienMainSize) devient une PAIRE de nouveaux seeds adjacents
// (2s-1, 2s) dans le tableau deux fois plus grand --
//   - un qualifie deja place directement au seed s -> nouveau seed (2s-1),
//     seed (2s) devient un simple exempt (bye) a sa place.
//   - un avant-tour dont le vainqueur visait le seed s -> ses 2 qualifies
//     (a et b) prennent directement les 2 nouveaux seeds (2s-1) et (2s) :
//     ce qui etait un match preliminaire devient un match du 1er tour comme
//     un autre, plus besoin d'avant-tour.
//   - un seed s deja vide (exempt, sans avant-tour) -> les 2 nouveaux seeds
//     restent vides.
// Ce doublement est la technique standard pour etendre un tableau a
// elimination directe d'un cran (inserer des exempts) tout en preservant
// EXACTEMENT les proprietes de separation/isolement de la seed d'origine
// (seed 1 et seed N ne se rencontrent qu'en toute derniere finale, etc.) --
// contrairement a un recalcul generique, ceci prolonge fidelement les
// positions du document officiel plutot que d'en inventer de nouvelles.
//
// Usage : node scripts/appliquerModelesConfigsExistantes.js <cheminBaseSource> <cheminBaseCible>
//   cheminBaseSource : fichier .sqlite contenant les configs D'ORIGINE (ex.
//     une sauvegarde d'avant un premier essai errone). Lu en lecture seule,
//     jamais modifie.
//   cheminBaseCible  : fichier .sqlite a mettre a jour (peut etre le meme
//     fichier que la source, ou la vraie base de production).
// ============================================================================

const Database = require('better-sqlite3');

const [, , cheminSource, cheminCible] = process.argv;
if (!cheminSource || !cheminCible) {
  console.error('Usage : node scripts/appliquerModelesConfigsExistantes.js <cheminBaseSource> <cheminBaseCible>');
  process.exit(1);
}

function doublerReference(ancienMainSize, ancienSlots, ancienAvantTours) {
  const nouveauMainSize = ancienMainSize * 2;
  const nouveauxSlots = {};
  for (let s = 1; s <= nouveauMainSize; s += 1) nouveauxSlots[s] = null;

  const avantTourParCible = new Map(ancienAvantTours.map((at) => [at.cible, at]));
  for (let s = 1; s <= ancienMainSize; s += 1) {
    const seedPrincipal = 2 * s - 1;
    const seedSecondaire = 2 * s;
    const avantTour = avantTourParCible.get(s);
    if (avantTour) {
      nouveauxSlots[seedPrincipal] = avantTour.a;
      nouveauxSlots[seedSecondaire] = avantTour.b;
    } else if (ancienSlots[s]) {
      nouveauxSlots[seedPrincipal] = ancienSlots[s];
      // seedSecondaire reste vide (bye) : l'ancien qualifie direct garde sa
      // place, juste avec un exempt en face au lieu de rien du tout.
    }
    // sinon : ancien seed deja vide sans avant-tour -> les 2 nouveaux seeds restent vides.
  }

  return { mainSize: nouveauMainSize, slots: nouveauxSlots };
}

function main() {
  const dbSource = new Database(cheminSource, { readonly: true });
  const lignesAvantTour = dbSource
    .prepare("SELECT nombre_poules, main_size, slots_json, avant_tours_json FROM placements_qualifies WHERE avant_tours_json != '[]'")
    .all();
  dbSource.close();

  if (!lignesAvantTour.length) {
    console.log('Aucune configuration avec avant-tour trouvee dans la source.');
    return;
  }

  const dbCible = new Database(cheminCible);
  const upsert = dbCible.prepare(
    `INSERT INTO placements_qualifies (nombre_poules, main_size, slots_json, avant_tours_json)
     VALUES (?, ?, ?, '[]')
     ON CONFLICT (nombre_poules) DO UPDATE SET main_size = excluded.main_size, slots_json = excluded.slots_json, avant_tours_json = excluded.avant_tours_json`
  );

  const transaction = dbCible.transaction(() => {
    lignesAvantTour.forEach((ligne) => {
      const nombrePoules = ligne.nombre_poules;
      const ancienSlots = JSON.parse(ligne.slots_json);
      const ancienAvantTours = JSON.parse(ligne.avant_tours_json);
      const { mainSize, slots } = doublerReference(ligne.main_size, ancienSlots, ancienAvantTours);

      const placesAvant = Object.values(ancienSlots).filter(Boolean).length + ancienAvantTours.length * 2;
      const placesApres = Object.values(slots).filter(Boolean).length;
      if (placesAvant !== 2 * nombrePoules || placesApres !== 2 * nombrePoules) {
        throw new Error(`n=${nombrePoules} : incoherence (${placesAvant} avant, ${placesApres} apres, attendu ${2 * nombrePoules}) -- transaction annulee.`);
      }

      upsert.run(nombrePoules, mainSize, JSON.stringify(slots));
      console.log(`${nombrePoules} poules : ${ligne.main_size} places (${ancienAvantTours.length} avant-tours) -> ${mainSize} places (0 avant-tour)`);
    });
  });
  transaction();

  dbCible.close();
}

main();

// ============================================================================
// Service - Sortie de poules : deux tableaux a elimination directe par
// tournoi.
//   - Haut : 1ers + 2emes de chaque poule
//   - Bas  : 3emes + 4emes de chaque poule (uniquement les poules de 4)
//
// Placement des qualifies : suit EXACTEMENT la reference officielle du club
// (cf. placementQualifiesReference.js, template/tableaux_plcement_joueurs.pdf)
// — un tableau fixe par numero de poule et par rang, SANS aucune contrainte
// de club/famille/parite a ce stade (contrairement au tirage des poules) :
// "il n'y a plus de restrictions" une fois en tableau final. Le meme
// document sert pour le Haut (rangs 1/2) et le Bas (rangs 3/4).
//
// Un joueur confirme absent (classementPouleService) laisse un slot vide
// (bye) plutot que d'etre place dans le tableau.
// ============================================================================

const { obtenirReferencePlacement, NOMBRE_POULES_MAX_REFERENCE } = require('./placementQualifiesReference');
const { ordreSeedsDansTableau } = require('./tirageService');

// Retrouve le qualifie (joueur + provenance) d'une poule pour un rang donne,
// ou null si absent le jour J (le laisse alors vide plutot que de le placer).
function trouverQualifie(pouleResultats, rangEnPoule, numeroPoule) {
  const poule = pouleResultats.find((p) => p.pouleNumero === numeroPoule);
  if (!poule) return null;
  const entree = poule.classement[rangEnPoule - 1];
  if (!entree || entree.joueur.absent) return null;
  return { joueur: entree.joueur, pouleNumero: poule.pouleNumero, pouleId: poule.pouleId, rangEnPoule };
}

/**
 * Calcule le placement d'un tableau (Haut ou Bas) a partir des classements
 * de poule, pour une paire de rangs donnee (1,2 pour le Haut ; 3,4 pour le
 * Bas), en suivant la reference officielle du club.
 * @param {Array} pouleResultats - [{ pouleNumero, pouleId, classement: [{joueur, rang}] }]
 * @param {number} rangPremier
 * @param {number} rangSecond
 * @returns {{ taille: number, positions: Array<{slot,joueur,pouleNumero,pouleId,rangEnPoule}|null>, avantTours: Array<{cible, a, b}> }}
 */
function calculerPlacementBracket(pouleResultats, rangPremier, rangSecond) {
  const nombrePoules = pouleResultats.length;
  const reference = obtenirReferencePlacement(nombrePoules);
  if (!reference) {
    throw new Error(
      `Aucune reference officielle de placement pour ${nombrePoules} poules (maximum pris en charge : ${NOMBRE_POULES_MAX_REFERENCE}).`
    );
  }

  // Le document de reference exprime tout en "rang 1 / rang 2" ; on les
  // fait correspondre au rang REEL demande (1/2 pour le Haut, 3/4 pour le Bas).
  const rangReel = (rangRelatif) => (rangRelatif === 1 ? rangPremier : rangSecond);

  // Les numeros du document officiel sont des SEEDS (1..mainSize, ordre de
  // force), pas des emplacements physiques du tableau : le seed 1 et le seed
  // mainSize doivent se rencontrer au 1er tour, etc. On les convertit donc
  // vers le vrai numero de slot via l'ordre de seeding standard — c'est ce
  // qui garantit que creerMatchsVides (qui oppose les slots adjacents 1&2,
  // 3&4... au 1er tour) produise les bonnes oppositions plutot que de faire
  // s'affronter deux "1ers" ou deux "2emes" de poules voisines.
  const ordre = ordreSeedsDansTableau(reference.mainSize); // ordre[slot0based] = seed
  const slotDuSeed = new Array(reference.mainSize + 1);
  ordre.forEach((seed, slot0based) => { slotDuSeed[seed] = slot0based + 1; });

  const positions = new Array(reference.mainSize).fill(null);
  Object.entries(reference.slots).forEach(([seedTexte, contenu]) => {
    if (!contenu) return; // exempt, ou cible d'avant-tour (reste vide ici)
    const slotReel = slotDuSeed[Number(seedTexte)];
    const qualifie = trouverQualifie(pouleResultats, rangReel(contenu.rang), contenu.poule);
    if (qualifie) positions[slotReel - 1] = { slot: slotReel, ...qualifie };
  });

  const avantTours = reference.avantTours.map((at) => ({
    cible: slotDuSeed[at.cible],
    a: trouverQualifie(pouleResultats, rangReel(at.a.rang), at.a.poule),
    b: trouverQualifie(pouleResultats, rangReel(at.b.rang), at.b.poule),
  }));

  return { taille: reference.mainSize, positions, avantTours };
}

/**
 * Genere les deux tableaux (Haut : 1ers/2emes, Bas : 3emes/4emes) d'un
 * tournoi a partir des classements de poule.
 * @param {Array} pouleResultats - [{ pouleNumero, pouleId, classement }]
 * @returns {{ haut: Object, bas: Object }}
 */
function genererTableauxHautBas(pouleResultats) {
  return {
    haut: calculerPlacementBracket(pouleResultats, 1, 2),
    bas: calculerPlacementBracket(pouleResultats, 3, 4),
  };
}

module.exports = {
  calculerPlacementBracket,
  genererTableauxHautBas,
};

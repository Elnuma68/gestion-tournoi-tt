// ============================================================================
// Reference officielle - Placement des qualifies de poule dans le tableau
// final (cf. donnees fournies et validees par l'organisateur).
//
// Cette repartition est OBLIGATOIRE : contrairement au tirage des poules
// (qui evite club/famille/parite), le placement en tableau final ne suit
// AUCUNE contrainte de ce type — uniquement cette table fixe, par numero de
// poule et par rang (1er/2eme). La meme table sert pour le Haut (rangs 1/2)
// et le Bas (rangs 3/4), cf. sortieService.
//
// Transcrit et verifie ligne par ligne (position physique dans l'arbre, de
// haut en bas) avec l'organisateur, puis converti vers la representation en
// "seeds" utilisee ici (cf. format ci-dessous). Couvre 2 a 20 poules.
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

function d(rang, poule) { return { rang, poule }; }

const PLACEMENT_QUALIFIES = {
  2: {
    mainSize: 4,
    slots: {
      1: d(1, 1), 2: d(2, 1), 3: d(1, 2), 4: d(2, 2),
    },
    avantTours: [],
  },
  3: {
    mainSize: 8,
    slots: {
      1: d(1, 1), 2: d(1, 3), 3: null, 4: d(2, 2), 5: d(2, 3), 6: d(1, 2), 7: d(2, 1), 8: null,
    },
    avantTours: [],
  },
  4: {
    mainSize: 8,
    slots: {
      1: d(1, 1), 2: d(1, 3), 3: d(2, 4), 4: d(2, 2), 5: d(1, 4), 6: d(1, 2), 7: d(2, 1), 8: d(2, 3),
    },
    avantTours: [],
  },
  5: {
    mainSize: 8,
    slots: {
      1: d(1, 1), 2: d(1, 3), 3: null, 4: d(1, 5), 5: d(1, 4), 6: d(1, 2), 7: d(2, 1), 8: null,
    },
    avantTours: [
      { a: d(2, 2), b: d(2, 3), cible: 8 },
      { a: d(2, 4), b: d(2, 5), cible: 3 },
    ],
  },
  6: {
    mainSize: 16,
    slots: {
      1: d(1, 1), 2: d(1, 3), 3: d(2, 1), 4: d(1, 5), 5: null, 6: null, 7: d(2, 5), 8: d(2, 3),
      9: d(2, 2), 10: d(1, 6), 11: d(1, 2), 12: d(1, 4), 13: d(2, 6), 14: d(2, 4), 15: null, 16: null,
    },
    avantTours: [],
  },
  7: {
    mainSize: 16,
    slots: {
      1: d(1, 1), 2: d(1, 3), 3: d(1, 7), 4: d(1, 5), 5: d(2, 7), 6: null, 7: d(2, 4), 8: d(2, 3),
      9: d(2, 2), 10: d(1, 6), 11: d(1, 2), 12: d(1, 4), 13: d(2, 6), 14: d(2, 1), 15: d(2, 5), 16: null,
    },
    avantTours: [],
  },
  8: {
    mainSize: 16,
    slots: {
      1: d(1, 1), 2: d(1, 3), 3: d(1, 7), 4: d(1, 5), 5: d(2, 6), 6: d(2, 8), 7: d(2, 4), 8: d(2, 2),
      9: d(1, 8), 10: d(1, 6), 11: d(1, 2), 12: d(1, 4), 13: d(2, 3), 14: d(2, 1), 15: d(2, 5), 16: d(2, 7),
    },
    avantTours: [],
  },
  9: {
    mainSize: 16,
    slots: {
      1: d(1, 1), 2: d(1, 3), 3: d(1, 7), 4: d(1, 5), 5: d(2, 3), 6: null, 7: d(2, 4), 8: d(1, 9),
      9: d(1, 8), 10: d(1, 6), 11: d(1, 2), 12: d(1, 4), 13: d(2, 2), 14: d(2, 1), 15: d(2, 5), 16: null,
    },
    avantTours: [
      { a: d(2, 7), b: d(2, 6), cible: 16 },
      { a: d(2, 8), b: d(2, 9), cible: 6 },
    ],
  },
  10: {
    mainSize: 16,
    slots: {
      1: d(1, 1), 2: d(1, 3), 3: d(1, 7), 4: d(1, 5), 5: null, 6: null, 7: d(2, 1), 8: d(1, 9),
      9: d(1, 8), 10: d(1, 6), 11: d(1, 2), 12: d(1, 4), 13: d(2, 2), 14: d(1, 10), 15: null, 16: null,
    },
    avantTours: [
      { a: d(2, 10), b: d(2, 7), cible: 16 },
      { a: d(2, 3), b: d(2, 6), cible: 5 },
      { a: d(2, 5), b: d(2, 4), cible: 15 },
      { a: d(2, 8), b: d(2, 9), cible: 6 },
    ],
  },
  11: {
    mainSize: 32,
    slots: {
      1: d(1, 1), 2: d(1, 3), 3: d(1, 7), 4: d(1, 5), 5: d(2, 6), 6: d(2, 5), 7: d(1, 11), 8: d(1, 9),
      9: null, 10: null, 11: null, 12: null, 13: d(2, 3), 14: null, 15: d(2, 1), 16: d(2, 10),
      17: d(2, 11), 18: d(2, 4), 19: d(1, 10), 20: d(2, 2), 21: d(1, 4), 22: d(1, 2), 23: d(1, 6),
      24: d(1, 8), 25: null, 26: d(2, 9), 27: d(2, 8), 28: d(2, 7), 29: null, 30: null, 31: null, 32: null,
    },
    avantTours: [],
  },
  12: {
    mainSize: 32,
    slots: {
      1: d(1, 1), 2: d(1, 3), 3: d(1, 7), 4: d(1, 5), 5: d(2, 3), 6: d(2, 5), 7: d(1, 11), 8: d(1, 9),
      9: null, 10: null, 11: null, 12: null, 13: d(2, 10), 14: d(2, 12), 15: d(2, 4), 16: d(2, 7),
      17: d(2, 6), 18: d(2, 1), 19: d(1, 10), 20: d(1, 12), 21: d(1, 4), 22: d(1, 2), 23: d(1, 6),
      24: d(1, 8), 25: d(2, 11), 26: d(2, 9), 27: d(2, 8), 28: d(2, 2), 29: null, 30: null, 31: null, 32: null,
    },
    avantTours: [],
  },
  13: {
    mainSize: 32,
    slots: {
      1: d(1, 1), 2: d(1, 3), 3: d(1, 7), 4: d(1, 5), 5: d(1, 13), 6: d(2, 5), 7: d(1, 11), 8: d(1, 9),
      9: d(2, 11), 10: null, 11: null, 12: null, 13: d(2, 7), 14: d(2, 12), 15: d(2, 1), 16: d(2, 3),
      17: d(2, 2), 18: d(2, 4), 19: d(1, 10), 20: d(1, 12), 21: d(1, 4), 22: d(1, 2), 23: d(1, 6),
      24: d(1, 8), 25: d(2, 10), 26: d(2, 9), 27: d(2, 8), 28: d(2, 6), 29: null, 30: d(2, 13), 31: null, 32: null,
    },
    avantTours: [],
  },
  14: {
    mainSize: 32,
    slots: {
      1: d(1, 1), 2: d(1, 3), 3: d(1, 7), 4: d(1, 5), 5: d(1, 13), 6: d(2, 1), 7: d(1, 11), 8: d(1, 9),
      9: d(2, 11), 10: d(2, 13), 11: null, 12: null, 13: d(2, 7), 14: d(2, 9), 15: d(2, 5), 16: d(2, 2),
      17: d(2, 3), 18: d(1, 14), 19: d(1, 10), 20: d(1, 12), 21: d(1, 4), 22: d(1, 2), 23: d(1, 6),
      24: d(1, 8), 25: d(2, 10), 26: d(2, 8), 27: d(2, 4), 28: d(2, 6), 29: d(2, 14), 30: d(2, 12), 31: null, 32: null,
    },
    avantTours: [],
  },
  15: {
    mainSize: 32,
    slots: {
      1: d(1, 1), 2: d(1, 3), 3: d(1, 7), 4: d(1, 5), 5: d(1, 13), 6: d(1, 15), 7: d(1, 11), 8: d(1, 9),
      9: d(2, 11), 10: d(2, 12), 11: null, 12: d(2, 15), 13: d(2, 7), 14: d(2, 8), 15: d(2, 4), 16: d(2, 3),
      17: d(2, 2), 18: d(1, 14), 19: d(1, 10), 20: d(1, 12), 21: d(1, 4), 22: d(1, 2), 23: d(1, 6),
      24: d(1, 8), 25: d(2, 10), 26: d(2, 5), 27: d(2, 1), 28: d(2, 6), 29: d(2, 14), 30: d(2, 9), 31: d(2, 13), 32: null,
    },
    avantTours: [],
  },
  16: {
    mainSize: 32,
    slots: {
      1: d(1, 1), 2: d(1, 3), 3: d(1, 7), 4: d(1, 5), 5: d(1, 13), 6: d(1, 15), 7: d(1, 11), 8: d(1, 9),
      9: d(2, 10), 10: d(2, 12), 11: d(2, 16), 12: d(2, 14), 13: d(2, 6), 14: d(2, 8), 15: d(2, 4), 16: d(2, 2),
      17: d(1, 16), 18: d(1, 14), 19: d(1, 10), 20: d(1, 12), 21: d(1, 4), 22: d(1, 2), 23: d(1, 6),
      24: d(1, 8), 25: d(2, 7), 26: d(2, 5), 27: d(2, 1), 28: d(2, 3), 29: d(2, 11), 30: d(2, 9), 31: d(2, 13), 32: d(2, 15),
    },
    avantTours: [],
  },
  17: {
    mainSize: 32,
    slots: {
      1: d(1, 1), 2: d(1, 3), 3: d(1, 7), 4: d(1, 5), 5: d(1, 13), 6: d(1, 15), 7: d(1, 11), 8: d(1, 9),
      9: d(2, 7), 10: d(2, 12), 11: null, 12: d(2, 11), 13: d(2, 3), 14: d(2, 8), 15: d(2, 1), 16: d(1, 17),
      17: d(1, 16), 18: d(1, 14), 19: d(1, 10), 20: d(1, 12), 21: d(1, 4), 22: d(1, 2), 23: d(1, 6),
      24: d(1, 8), 25: d(2, 6), 26: d(2, 5), 27: d(2, 4), 28: d(2, 2), 29: d(2, 10), 30: d(2, 9), 31: d(2, 13), 32: null,
    },
    avantTours: [
      { a: d(2, 15), b: d(2, 14), cible: 32 },
      { a: d(2, 16), b: d(2, 17), cible: 11 },
    ],
  },
  18: {
    mainSize: 32,
    slots: {
      1: d(1, 1), 2: d(1, 3), 3: d(1, 7), 4: d(1, 5), 5: d(1, 13), 6: d(1, 15), 7: d(1, 11), 8: d(1, 9),
      9: d(2, 7), 10: d(2, 9), 11: null, 12: null, 13: d(2, 3), 14: d(2, 5), 15: d(2, 1), 16: d(1, 17),
      17: d(1, 16), 18: d(1, 14), 19: d(1, 10), 20: d(1, 12), 21: d(1, 4), 22: d(1, 2), 23: d(1, 6),
      24: d(1, 8), 25: d(2, 6), 26: d(2, 4), 27: d(1, 18), 28: d(2, 2), 29: d(2, 10), 30: d(2, 8), 31: null, 32: null,
    },
    avantTours: [
      { a: d(2, 18), b: d(2, 15), cible: 32 },
      { a: d(2, 14), b: d(2, 11), cible: 12 },
      { a: d(2, 12), b: d(2, 13), cible: 31 },
      { a: d(2, 16), b: d(2, 17), cible: 11 },
    ],
  },
  19: {
    mainSize: 32,
    slots: {
      1: d(1, 1), 2: d(1, 3), 3: d(1, 7), 4: d(1, 5), 5: d(1, 13), 6: d(1, 15), 7: d(1, 11), 8: d(1, 9),
      9: d(2, 7), 10: null, 11: null, 12: null, 13: d(2, 3), 14: d(2, 4), 15: d(1, 19), 16: d(1, 17),
      17: d(1, 16), 18: d(1, 14), 19: d(1, 10), 20: d(1, 12), 21: d(1, 4), 22: d(1, 2), 23: d(1, 6),
      24: d(1, 8), 25: d(2, 6), 26: d(2, 1), 27: d(1, 18), 28: d(2, 2), 29: null, 30: d(2, 5), 31: null, 32: null,
    },
    avantTours: [
      { a: d(2, 19), b: d(2, 18), cible: 32 },
      { a: d(2, 11), b: d(2, 10), cible: 29 },
      { a: d(2, 14), b: d(2, 15), cible: 12 },
      { a: d(2, 13), b: d(2, 12), cible: 31 },
      { a: d(2, 8), b: d(2, 9), cible: 10 },
      { a: d(2, 16), b: d(2, 17), cible: 11 },
    ],
  },
  20: {
    mainSize: 32,
    slots: {
      1: d(1, 1), 2: d(1, 3), 3: d(1, 7), 4: d(1, 5), 5: d(1, 13), 6: d(1, 15), 7: d(1, 11), 8: d(1, 9),
      9: null, 10: null, 11: null, 12: null, 13: d(2, 3), 14: d(2, 4), 15: d(1, 19), 16: d(1, 17),
      17: d(1, 16), 18: d(1, 14), 19: d(1, 10), 20: d(1, 12), 21: d(1, 4), 22: d(1, 2), 23: d(1, 6),
      24: d(1, 8), 25: d(2, 2), 26: d(2, 1), 27: d(1, 18), 28: d(1, 20), 29: null, 30: null, 31: null, 32: null,
    },
    avantTours: [
      { a: d(2, 19), b: d(2, 18), cible: 32 },
      { a: d(2, 6), b: d(2, 7), cible: 9 },
      { a: d(2, 11), b: d(2, 10), cible: 29 },
      { a: d(2, 14), b: d(2, 15), cible: 12 },
      { a: d(2, 16), b: d(2, 13), cible: 31 },
      { a: d(2, 9), b: d(2, 12), cible: 10 },
      { a: d(2, 8), b: d(2, 5), cible: 30 },
      { a: d(2, 17), b: d(2, 20), cible: 11 },
    ],
  },
};

const NOMBRE_POULES_MAX_REFERENCE = 20;

function obtenirReferencePlacement(nombrePoules) {
  if (nombrePoules === 1) {
    // Cas degenere non documente (une seule poule) : les rangs 1/2 (ou 3/4
    // pour le bas) de l'unique poule se rencontrent directement.
    return { mainSize: 2, slots: { 1: d(1, 1), 2: d(2, 1) }, avantTours: [] };
  }
  if (nombrePoules < 1 || nombrePoules > NOMBRE_POULES_MAX_REFERENCE) return null;
  return PLACEMENT_QUALIFIES[nombrePoules];
}

module.exports = {
  obtenirReferencePlacement,
  NOMBRE_POULES_MAX_REFERENCE,
};

// ============================================================================
// Route - Édition (Paramétrage) de la référence de placement des qualifiés
// de poule dans le tableau final à élimination directe. Remplace le PDF
// template déposé par l'organisateur : éditable ici sans reconstruire
// l'exécutable, cf. placementQualifiesReference.js pour le contrat consommé
// par sortieService/tirageService (INCHANGÉ, indexé par seed) — toute la
// conversion seed <-> position physique dans l'arbre vit UNIQUEMENT ici,
// pour un éditeur visuel lisible de haut en bas.
// ============================================================================

const express = require('express');
const router = express.Router();

const placementsQualifiesDb = require('../db/requetes/placementsQualifies');
const tirageService = require('../services/tirageService');
const protectionService = require('../services/protectionService');
const { envoyerErreur } = require('../services/erreurService');

// Plus petite puissance de 2 telle que le nombre de "byes" (2*nombrePoules -
// taille, si positif) ne depasse pas taille/4 -- meme regle que celle deja
// en vigueur dans la reference officielle 2-20 poules (cf. commentaires
// d'origine, verifiee sur les 19 configs transcrites), reprise ici comme
// suggestion de taille par defaut pour une nouvelle configuration
// (l'organisateur reste libre de choisir une autre puissance de 2).
function tailleSuggeree(nombrePoules) {
  let taille = 2;
  while (2 * nombrePoules - taille > taille / 4) taille *= 2;
  return taille;
}

// Options de taille proposees dans le selecteur (puissances de 2, de la
// suggestion par defaut jusqu'a x8 celle-ci pour laisser de la marge).
function optionsTaille(nombrePoules) {
  const suggestion = tailleSuggeree(nombrePoules);
  const options = [];
  for (let t = suggestion; t <= suggestion * 8; t *= 2) options.push(t);
  return options;
}

// Proposition initiale pour une configuration encore vide : place directement
// chaque poule (sans avant-tour) UNIQUEMENT si le tableau est assez grand
// pour eviter toute collision (mainSize >= 2*nombrePoules) -- separation
// maximale entre les 2 qualifies d'une meme poule (seeds opposes), meme
// principe que scripts/genererPropositionPlacement2132.js. Sinon, laisse tout
// non place (l'organisateur place alors tout a la main, avant-tours compris,
// via le glisser-deposer) plutot que de risquer un placement incorrect.
function propositionInitiale(nombrePoules, mainSize) {
  const slots = {};
  for (let s = 1; s <= mainSize; s += 1) slots[s] = null;
  if (mainSize >= 2 * nombrePoules) {
    for (let k = 1; k <= nombrePoules; k += 1) {
      slots[k] = { rang: 1, poule: k };
      slots[mainSize + 1 - k] = { rang: 2, poule: k };
    }
  }
  return { mainSize, slots, avantTours: [] };
}

// Construit le modele de vue de l'editeur (positions physiques 1..mainSize,
// non-places, colonnes decoratives des tours suivants) a partir d'une
// reference indexee par seed.
function construireVueEditeur(nombrePoules, reference) {
  const ordre = tirageService.ordreSeedsDansTableau(reference.mainSize); // ordre[i] = seed de la position (i+1)
  const avantTourParCible = new Map(reference.avantTours.map((at) => [at.cible, at]));

  const positions = ordre.map((seed, i) => {
    const avantTour = avantTourParCible.get(seed) || null;
    return {
      position: i + 1,
      contenu: avantTour ? null : reference.slots[seed] || null,
      avantTour,
    };
  });

  const places = new Set();
  Object.values(reference.slots).forEach((c) => {
    if (c) places.add(`${c.rang}-${c.poule}`);
  });
  reference.avantTours.forEach((at) => {
    places.add(`${at.a.rang}-${at.a.poule}`);
    places.add(`${at.b.rang}-${at.b.poule}`);
  });

  const nonPlaces = [];
  for (let poule = 1; poule <= nombrePoules; poule += 1) {
    [1, 2].forEach((rang) => {
      if (!places.has(`${rang}-${poule}`)) nonPlaces.push({ rang, poule });
    });
  }

  // Colonnes decoratives (quarts, demies, finale, ...) : uniquement le
  // nombre de cases par tour, pour donner le repere visuel de l'arborescence
  // complete -- aucune donnee reelle, aucune interaction.
  const coloDecoratives = [];
  let n = reference.mainSize / 4;
  while (n >= 1) {
    coloDecoratives.push(n);
    n /= 2;
  }

  return { mainSize: reference.mainSize, positions, nonPlaces, coloDecoratives };
}

function libellePaire(p) {
  return `${p.rang === 1 ? '1er' : '2e'} Poule ${p.poule}`;
}

// --- Compatibilite / raccourci depuis le menu Parametrage --------------------
router.get('/placements', (req, res) => res.redirect('/parametrage#placements'));

// --- Editeur d'une configuration (existante ou nouvelle) --------------------
router.get('/placements/:nombrePoules/editer', (req, res) => {
  const nombrePoules = Number(req.params.nombrePoules);
  if (!Number.isInteger(nombrePoules) || nombrePoules < 2) {
    return envoyerErreur(req, res, 'Nombre de poules invalide (minimum 2 : 1 seule poule ne passe jamais par un tableau final).', 404);
  }

  const configExistante = placementsQualifiesDb.obtenirConfig(nombrePoules);

  if (!configExistante) {
    const tailleQuery = Number(req.query.taille);
    if (!tailleQuery) {
      return res.render('parametrage/placement_edition', {
        titre: `Placement des qualifiés — ${nombrePoules} poules`,
        cheminActuel: req.originalUrl,
        nombrePoules,
        choixTailleRequis: true,
        optionsTaille: optionsTaille(nombrePoules),
        configExiste: false,
      });
    }
    const estPuissanceDeDeux = tailleQuery >= 2 && (tailleQuery & (tailleQuery - 1)) === 0;
    if (!estPuissanceDeDeux) {
      return envoyerErreur(req, res, 'La taille du tableau doit être une puissance de 2 (4, 8, 16, 32, ...).');
    }
    const vue = construireVueEditeur(nombrePoules, propositionInitiale(nombrePoules, tailleQuery));
    return res.render('parametrage/placement_edition', {
      titre: `Placement des qualifiés — ${nombrePoules} poules`,
      cheminActuel: req.originalUrl,
      nombrePoules,
      choixTailleRequis: false,
      configExiste: false,
      ...vue,
    });
  }

  const vue = construireVueEditeur(nombrePoules, configExistante);
  res.render('parametrage/placement_edition', {
    titre: `Placement des qualifiés — ${nombrePoules} poules`,
    cheminActuel: req.originalUrl,
    nombrePoules,
    choixTailleRequis: false,
    configExiste: true,
    ...vue,
  });
});

// --- Enregistrement (protege par mot de passe si la protection est active) --
router.post('/placements/:nombrePoules', protectionService.exigerMotDePasse, (req, res) => {
  const nombrePoules = Number(req.params.nombrePoules);
  if (!Number.isInteger(nombrePoules) || nombrePoules < 2) {
    return envoyerErreur(req, res, 'Nombre de poules invalide.', 404);
  }

  let etat;
  try {
    etat = JSON.parse(req.body.etatJson || '');
  } catch (erreur) {
    etat = null;
  }
  if (!etat || !Array.isArray(etat.positions) || !Array.isArray(etat.avantTours)) {
    return envoyerErreur(req, res, "Etat de l'éditeur invalide — rien n'a été enregistré.");
  }

  const mainSize = Number(etat.mainSize);
  const estPuissanceDeDeux = mainSize >= 2 && (mainSize & (mainSize - 1)) === 0;
  if (!estPuissanceDeDeux || etat.positions.length !== mainSize) {
    return envoyerErreur(req, res, 'Taille de tableau invalide.');
  }

  const ordre = tirageService.ordreSeedsDansTableau(mainSize);
  const seedDePosition = {};
  ordre.forEach((seed, i) => {
    seedDePosition[i + 1] = seed;
  });

  const slots = {};
  for (let s = 1; s <= mainSize; s += 1) slots[s] = null;
  etat.positions.forEach((contenu, i) => {
    const seed = seedDePosition[i + 1];
    if (contenu && contenu.rang && contenu.poule) {
      slots[seed] = { rang: Number(contenu.rang), poule: Number(contenu.poule) };
    }
  });

  const avantTours = etat.avantTours.map((at) => ({
    a: { rang: Number(at.a.rang), poule: Number(at.a.poule) },
    b: { rang: Number(at.b.rang), poule: Number(at.b.poule) },
    cible: seedDePosition[Number(at.ciblePosition)],
  }));

  // Chaque cible d'avant-tour doit correspondre a une position laissee vide
  // dans la grille principale (pas de placement direct ET d'avant-tour sur
  // le meme slot).
  const ciblesInvalides = avantTours.some((at) => !at.cible || slots[at.cible]);
  if (ciblesInvalides) {
    return envoyerErreur(req, res, "Un avant-tour cible une position déjà occupée (ou invalide) — rien n'a été enregistré.");
  }

  // Chaque paire (poule, rang) doit apparaitre EXACTEMENT une fois, repartie
  // entre les positions directes et les avant-tours.
  const occurrences = new Map();
  const compter = (p) => {
    const cle = `${p.rang}-${p.poule}`;
    occurrences.set(cle, (occurrences.get(cle) || 0) + 1);
  };
  Object.values(slots).forEach((c) => {
    if (c) compter(c);
  });
  avantTours.forEach((at) => {
    compter(at.a);
    compter(at.b);
  });

  const erreursPaires = [];
  for (let poule = 1; poule <= nombrePoules; poule += 1) {
    [1, 2].forEach((rang) => {
      const cle = `${rang}-${poule}`;
      const compte = occurrences.get(cle) || 0;
      if (compte === 0) erreursPaires.push(`${libellePaire({ rang, poule })} n'est placé nulle part`);
      if (compte > 1) erreursPaires.push(`${libellePaire({ rang, poule })} est placé ${compte} fois`);
    });
  }
  // Une paire hors de 1..nombrePoules present dans les donnees soumises
  // (ne devrait jamais arriver via l'interface normale) est egalement rejetee.
  occurrences.forEach((compte, cle) => {
    const [, pouleTexte] = cle.split('-');
    if (Number(pouleTexte) > nombrePoules) erreursPaires.push(`Poule ${pouleTexte} hors plage (configuration pour ${nombrePoules} poules)`);
  });

  if (erreursPaires.length) {
    return envoyerErreur(req, res, `Placement incomplet ou incohérent — rien n'a été enregistré : ${erreursPaires.join(' ; ')}.`);
  }

  placementsQualifiesDb.enregistrerConfig({ nombrePoules, mainSize, slots, avantTours });
  res.redirect(`/parametrage/placements/${nombrePoules}/editer`);
});

router.post('/placements/:nombrePoules/supprimer', protectionService.exigerMotDePasse, (req, res) => {
  placementsQualifiesDb.supprimerConfig(Number(req.params.nombrePoules));
  res.redirect('/parametrage#placements');
});

module.exports = router;

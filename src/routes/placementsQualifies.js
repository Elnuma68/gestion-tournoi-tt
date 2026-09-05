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

// Libelle de colonne en fraction systematique ("1/32", "1/16", "1/8", "1/4",
// "1/2", puis "Finale") -- demande explicite de l'organisateur pour cet
// editeur precis (contrairement a nomTour, utilisee ailleurs dans l'appli,
// qui nomme les derniers tours en toutes lettres : Quarts/Demies/Huitiemes).
// Numero 0 (avant-tour) suit la meme progression, toujours UN cran plus tot
// que le 1er tour : "1/32" avant un 1er tour "1/16", etc.
function libelleColonne(numero, totalTours) {
  const restant = totalTours - numero;
  return restant === 0 ? 'Finale' : `1/${2 ** restant}`;
}

// Modeles fixes de tableaux ("Tableau de N joueurs"), les seules tailles
// proposees a la creation/au changement de modele d'une configuration --
// remplace l'ancienne suggestion "au plus petit possible, quitte a
// multiplier les avant-tours" : avec un modele assez grand, chaque
// qualifie a directement SA case au 1er tour (cf. propositionInitiale),
// les places en trop restant simplement exemptes ("bye") plutot que de
// necessiter un avant-tour. Le choix reste libre : un modele plus petit
// que necessaire redirige naturellement vers un placement manuel avec
// avant-tours (cases non placees a completer a la main), toujours possible.
const TAILLES_MODELES = [4, 8, 16, 32, 64, 128];

// Modeles disponibles pour un nombre de poules donne, avec la chaine de
// tours qu'ils donneraient (pour previsualiser la forme de l'arbre avant de
// choisir) et le modele recommande : le plus PETIT qui accueille les 2 x
// nombrePoules qualifies sans le moindre avant-tour necessaire.
function modelesDisponibles(nombrePoules) {
  const tailleRecommandee = TAILLES_MODELES.find((t) => t >= 2 * nombrePoules) || TAILLES_MODELES[TAILLES_MODELES.length - 1];
  return TAILLES_MODELES.map((taille) => {
    const nbTours = Math.log2(taille);
    const chaineTours = [];
    for (let tour = 1; tour <= nbTours; tour += 1) chaineTours.push(libelleColonne(tour, nbTours));
    return { taille, chaineTours, recommande: taille === tailleRecommandee };
  });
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
// avant-tours alignes sur ces memes positions dans leur PROPRE colonne --
// un cran plus tot dans l'arborescence, jamais au meme niveau que le 1er
// tour, cf. alignerAvantToursSurTour1 dans arbreTableauService pour le
// meme principe applique a l'arbre reel -- non-places, colonnes suivantes
// nommees par leur fraction/nom usuel) a partir d'une reference indexee
// par seed.
function construireVueEditeur(nombrePoules, reference) {
  const { mainSize, slots, avantTours } = reference;
  const nbTours = Math.log2(mainSize);
  const ordre = tirageService.ordreSeedsDansTableau(mainSize); // ordre[i] = seed de la position (i+1)
  const avantTourParCible = new Map(avantTours.map((at) => [at.cible, at]));

  // Round1 et avant-tour sont VOLONTAIREMENT INDEPENDANTS l'un de l'autre
  // (demande explicite : "je peux mettre des joueurs en 1/32 et en 1/16",
  // aucune case ne doit disparaitre/se verrouiller a cause de l'etat de
  // l'autre colonne). Round1 affiche donc uniquement son PROPRE contenu
  // direct (Exempt ou un qualifie), sans jamais tenir compte d'un
  // eventuel avant-tour ciblant ce seed. La coherence (un meme seed ne
  // peut pas etre a la fois occupe directement ET vise par un avant-tour,
  // un meme qualifie ne peut pas etre place 2 fois) reste verifiee, mais
  // UNIQUEMENT a l'enregistrement (garde-fou technique, jamais une
  // interdiction de saisie a l'ecran) -- cf. la validation du POST
  // ci-dessous, deja strictement suffisante et inchangee.
  const positions = ordre.map((seed, i) => ({
    position: i + 1,
    contenu: slots[seed] || null,
    // Un seed cible par un avant-tour n'est pas un vrai bye : un adversaire
    // (encore inconnu) y arrivera forcement une fois l'avant-tour joue --
    // distingue l'affichage ("En attente" vs "Exempt") ET la ronde 2
    // ci-dessous (qui ne doit jamais presupposer un adversaire "exempt"
    // ici, cf. bug remonte : le 1/8 affichait a tort le vainqueur suppose
    // du 1er tour alors que son adversaire reel restait a determiner par
    // un avant-tour non encore joue).
    attente: !slots[seed] && avantTourParCible.has(seed),
  }));

  // Colonne avant-tour : TOUJOURS mainSize cases identiques et interactives
  // (demande explicite : "un template statique qui propose tous les
  // schemas possibles avec 1/32 meme si je ne les utilise pas") -- jamais
  // de case qui disparait ou change de forme selon ce qui se passe au 1er
  // tour. Seuls 2 etats possibles a l'affichage initial : 'complet' (un
  // avant-tour est deja enregistre pour ce seed) ou 'vide' (les 2
  // sous-cases sont libres) -- l'etat 'partiel' (1 seul qualifie designe)
  // n'existe qu'a l'ecran pendant l'edition, jamais enregistre tel quel.
  const avantTourColonne = ordre.map((seed) => {
    const at = avantTourParCible.get(seed);
    if (at) return { etat: 'complet', a: at.a, b: at.b };
    return { etat: 'vide' };
  });

  const places = new Set();
  Object.values(slots).forEach((c) => {
    if (c) places.add(`${c.rang}-${c.poule}`);
  });
  avantTours.forEach((at) => {
    places.add(`${at.a.rang}-${at.a.poule}`);
    places.add(`${at.b.rang}-${at.b.poule}`);
  });

  const nonPlaces = [];
  for (let poule = 1; poule <= nombrePoules; poule += 1) {
    [1, 2].forEach((rang) => {
      if (!places.has(`${rang}-${poule}`)) nonPlaces.push({ rang, poule });
    });
  }

  // Colonnes suivantes (1/8, 1/4, 1/2, Finale, ...) : uniquement le nombre
  // de cases par tour, pour donner le repere visuel de l'arborescence
  // complete -- aucune donnee reelle, aucune interaction au-dela de la
  // ronde 2 (cf. ronde2 ci-dessous). Nommees en fraction systematique (cf.
  // libelleColonne), jamais "2e tour"/"3e tour".
  const colonnesSuivantes = [];
  for (let tour = 2; tour <= nbTours; tour += 1) {
    colonnesSuivantes.push({ libelle: libelleColonne(tour, nbTours), nbCases: mainSize / 2 ** tour });
  }

  // Ronde 2 (immediatement apres le 1er tour, colonnesSuivantes[0]) EST
  // editable elle aussi -- demande explicite : un qualifie "seul" (exempt
  // au 1er tour) avance directement en ronde 2, autant pouvoir l'y placer
  // sans detour par une case du 1er tour laissee vide expres. Etat derive
  // de la PAIRE de positions DIRECTES du 1er tour qui alimente cette case
  // (aucune donnee stockee en plus -- cf. deposerSurCaseRonde1 cote
  // client, qui ecrit toujours a travers vers le 1er tour) -- ce garde-fou
  // reste en place ici (contrairement a la colonne avant-tour ci-dessus) :
  // demande explicite lors de son ajout, jamais remise en cause depuis.
  //   - les 2 sont occupees (directement OU en attente d'un avant-tour) ->
  //     'determine' (case non editable, "? vs ?" -- on ne peut pas
  //     presupposer le vainqueur, ni meme l'un des 2 adversaires si l'un
  //     des cotes attend encore l'issue de son avant-tour).
  //   - une seule occupee DIRECTEMENT, l'autre un vrai bye (ni contenu ni
  //     avant-tour en attente) -> 'direct' (ce qualifie EST deja
  //     l'occupant de cette place, case modifiable/echangeable).
  //   - aucune occupee -> 'vide' (case librement assignable).
  const ronde2 = [];
  for (let i = 0; i < positions.length / 2; i += 1) {
    const posA = positions[2 * i];
    const posB = positions[2 * i + 1];
    const aOccupe = Boolean(posA.contenu) || posA.attente;
    const bOccupe = Boolean(posB.contenu) || posB.attente;
    if (aOccupe && bOccupe) {
      ronde2.push({ etat: 'determine', contenu: null });
    } else if (posA.contenu || posB.contenu) {
      ronde2.push({ etat: 'direct', contenu: posA.contenu || posB.contenu });
    } else {
      ronde2.push({ etat: 'vide', contenu: null });
    }
  }

  return {
    mainSize,
    positions,
    avantTourColonne,
    libelleRonde1: libelleColonne(1, nbTours),
    libelleAvantTour: libelleColonne(0, nbTours),
    colonnesSuivantes,
    ronde2,
    nonPlaces,
  };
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
  const configExiste = Boolean(configExistante);
  const tailleQuery = Number(req.query.taille);

  // Choix/changement de modele : soit aucune config n'existe encore, soit
  // l'organisateur a explicitement demande a en changer (bouton "Changer de
  // modele" sur l'editeur) -- dans les deux cas, une galerie des 6 modeles
  // fixes ("Tableau de N joueurs"), jamais un calcul automatique opaque.
  if (!tailleQuery && (!configExistante || req.query.changerModele === '1')) {
    return res.render('parametrage/placement_edition', {
      titre: `Placement des qualifiés — ${nombrePoules} poules`,
      cheminActuel: req.originalUrl,
      nombrePoules,
      choixModeleRequis: true,
      modeles: modelesDisponibles(nombrePoules),
      configExiste,
    });
  }

  // Un modele choisi explicitement (nouvelle config OU changement de modele
  // d'une config existante) affiche une PROPOSITION de placement direct
  // (cf. propositionInitiale) -- rien n'est enregistre tant que l'organisateur
  // ne clique pas "Enregistrer", donc sans risque d'ecraser la config actuelle
  // par erreur en cliquant simplement sur un modele.
  if (tailleQuery) {
    const estPuissanceDeDeux = tailleQuery >= 2 && (tailleQuery & (tailleQuery - 1)) === 0;
    if (!estPuissanceDeDeux) {
      return envoyerErreur(req, res, 'La taille du tableau doit être une puissance de 2 (4, 8, 16, 32, ...).');
    }
    const vue = construireVueEditeur(nombrePoules, propositionInitiale(nombrePoules, tailleQuery));
    return res.render('parametrage/placement_edition', {
      titre: `Placement des qualifiés — ${nombrePoules} poules`,
      cheminActuel: req.originalUrl,
      nombrePoules,
      choixModeleRequis: false,
      configExiste,
      ...vue,
    });
  }

  const vue = construireVueEditeur(nombrePoules, configExistante);
  res.render('parametrage/placement_edition', {
    titre: `Placement des qualifiés — ${nombrePoules} poules`,
    cheminActuel: req.originalUrl,
    nombrePoules,
    choixModeleRequis: false,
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

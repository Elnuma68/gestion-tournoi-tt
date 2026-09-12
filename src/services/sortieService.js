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

const { obtenirReferencePlacement, obtenirNombrePoulesMax } = require('./placementQualifiesReference');
const { ordreSeedsDansTableau } = require('./tirageService');
const classementPouleService = require('./classementPouleService');
const poulesDb = require('../db/requetes/poules');
const tableauxDb = require('../db/requetes/tableaux');
const matchsTableauDb = require('../db/requetes/matchsTableau');
const tournoisDb = require('../db/requetes/tournois');

// Retrouve le qualifie (joueur + provenance) d'une poule pour un rang donne.
// Ne renvoie JAMAIS un joueur devine a partir d'un classement pas encore
// confirme (cf. classementPouleService.calculerClassementPoule, dont le
// classement retourne toujours un ordre complet — meme provisoire, trie par
// classement federal — pour les rangs pas encore saisis) : tant que
// pouleComplete est faux, le rang demande est "en attente" (enAttente:true,
// joueur:null), jamais une estimation. Indispensable pour que les tableaux
// finaux puissent etre generes et completes automatiquement des la
// validation du tirage (cf. completerTableauxHautBas) sans jamais placer un
// joueur qui ne serait pas reellement qualifie a cette place.
// Absent confirme (poule terminee) -> genuinement vide (exempt), pas "en
// attente" : personne d'autre ne viendra jamais occuper ce rang.
function trouverQualifie(pouleResultats, rangEnPoule, numeroPoule) {
  const poule = pouleResultats.find((p) => p.pouleNumero === numeroPoule);
  if (!poule) return { enAttente: false, joueur: null, pouleNumero: numeroPoule, pouleId: null, rangEnPoule };
  if (!poule.pouleComplete) {
    return { enAttente: true, joueur: null, pouleNumero: poule.pouleNumero, pouleId: poule.pouleId, rangEnPoule };
  }
  const entree = poule.classement[rangEnPoule - 1];
  const joueur = entree && !entree.joueur.absent ? entree.joueur : null;
  return { enAttente: false, joueur, pouleNumero: poule.pouleNumero, pouleId: poule.pouleId, rangEnPoule };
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
      `Aucune reference officielle de placement pour ${nombrePoules} poules (maximum pris en charge : ${obtenirNombrePoulesMax()}).`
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

  // positions[i] vaut : null (aucune poule ne feed jamais ce slot — exempt
  // structurel du document de reference, ex. cible d'avant-tour) ; sinon
  // toujours un objet {enAttente, joueur|null, ...} meme si le resultat de
  // la poule d'origine n'est pas encore connu (cf. trouverQualifie) — les
  // appelants (persistance initiale ET completion incrementale) distinguent
  // eux-memes "en attente" de "resolu" via ce champ.
  const positions = new Array(reference.mainSize).fill(null);
  Object.entries(reference.slots).forEach(([seedTexte, contenu]) => {
    if (!contenu) return; // exempt, ou cible d'avant-tour (reste vide ici)
    const slotReel = slotDuSeed[Number(seedTexte)];
    positions[slotReel - 1] = { slot: slotReel, ...trouverQualifie(pouleResultats, rangReel(contenu.rang), contenu.poule) };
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

// Classement de chaque poule d'un tournoi (utilise pour la previsualisation
// avant generation ET pour le placement reel des tetes de serie).
function calculerResultatsPoules(tournoiId) {
  return poulesDb.listerPoulesAvecJoueursEtPresence(tournoiId).map((poule) => {
    const { classement, pouleComplete } = classementPouleService.calculerClassementPoule(poule.joueurs);
    return { pouleId: poule.id, pouleNumero: poule.numero, classement, pouleComplete };
  });
}

// Le tableau Bas n'a de sens QUE s'il existe au moins un 3e/4e a y placer
// (poules de 4) — reste structurellement inexistant pour une categorie dont
// toutes les poules sont des poules de 3. Vrai des qu'AU MOINS UN seed de
// reference y correspond a une poule/rang reel, meme si son resultat n'est
// pas encore connu (positions/avant-tours sont desormais toujours des
// objets {enAttente,...} plutot que null des qu'un seed leur est associe,
// cf. calculerPlacementBracket) — donc independant de l'avancement des
// poules, seulement de la STRUCTURE du tournoi.
function basEstPertinent(bas) {
  return bas.positions.some((p) => p) || bas.avantTours.some((at) => (at.a && (at.a.joueur || at.a.enAttente)) || (at.b && (at.b.joueur || at.b.enAttente)));
}

// Positions au format attendu par tableauxDb.enregistrerPositions/
// completerPositions, a partir du placement calcule (cf.
// calculerPlacementBracket) — factorise entre creation initiale et
// completion incrementale (meme transformation dans les deux cas).
function positionsAPersister(placement) {
  return placement.positions.map((p, index) => ({
    slot: index + 1,
    joueurId: p && !p.enAttente && p.joueur ? p.joueur.id : null,
    originePouleId: p ? p.pouleId : null,
    origineRang: p ? p.rangEnPoule : null,
    enAttente: Boolean(p && p.enAttente),
  }));
}

// Cree entierement un bracket (Haut ou Bas) — 1ere fois seulement (cf.
// completerBracket) : tableau, positions (certaines encore en attente,
// cf. schema.sql), matchs vides, avant-tours, puis 1ere propagation.
function creerBracketDepuisZero(tournoiId, typeBracket, placement) {
  const tableauId = tableauxDb.creerTableau(tournoiId, typeBracket, placement.taille);
  tableauxDb.enregistrerPositions(tableauId, positionsAPersister(placement));
  matchsTableauDb.creerMatchsVides(tableauId, placement.taille);
  if (placement.avantTours.length) matchsTableauDb.creerMatchsAvantTour(tableauId, placement.avantTours);
  const positionsEnregistrees = tableauxDb.listerPositions(tableauId);
  matchsTableauDb.recalculerTableau(tableauId, positionsEnregistrees);
}

// Genere ET persiste ENTIEREMENT les tableaux Haut/Bas d'un tournoi a partir
// du classement ACTUEL de ses poules — remplace tout tableau existant
// (tableauxDb.creerTableau supprime l'ancien en cascade), jamais un
// ajustement partiel, y compris si certaines poules ne sont pas encore
// terminees (leurs slots restent alors simplement en attente, cf.
// trouverQualifie — un rebuild ne "devine" jamais un qualifie). Reservee a
// la CORRECTION d'un classement de poule deja valide (cf. routes/poules.js,
// POST /:tournoiId/classement) : la route ne l'appelle que si aucune
// elimination n'a encore ete jouee dans ce tournoi, ce qui rend le rebuild
// complet sans danger (rien de reellement joue a perdre). La creation
// initiale ET le remplissage au fil des resultats de poule passent, eux,
// par completerTableauxHautBas ci-dessous (jamais destructeur, y compris
// pendant qu'un match est en cours ailleurs). Retourne {ok:true} ou
// {ok:false, erreur}.
function genererEtPersisterTableaux(tournoiId) {
  const resultatsPoules = calculerResultatsPoules(tournoiId);
  if (!resultatsPoules.length) {
    return { ok: false, erreur: 'Aucune poule pour ce tournoi.' };
  }

  let haut;
  let bas;
  try {
    ({ haut, bas } = genererTableauxHautBas(resultatsPoules));
  } catch (erreur) {
    return { ok: false, erreur: erreur.message };
  }

  creerBracketDepuisZero(tournoiId, 'haut', haut);
  if (basEstPertinent(bas)) {
    creerBracketDepuisZero(tournoiId, 'bas', bas); // uniquement s'il existe au moins un 3e/4e (poules de 4)
  }

  tournoisDb.modifierStatutTournoi(tournoiId, 'tableau_final');

  return { ok: true };
}

// Cree le squelette (entierement vide/en attente, cf. schema.sql) des
// tableaux Haut/Bas d'un tournoi des la validation de son tirage (cf.
// routes/poules.js POST /:tournoiId/valider) — TOUJOURS depuis zero
// (contrairement a completerTableauxHautBas ci-dessous, jamais destructeur),
// y compris si un tableau existait deja pour ce tournoi. Sans danger : la
// validation du tirage n'est atteignable que depuis l'etape de preparation,
// qui exige elle-meme qu'AUCUNE poule n'ait encore de classement complet
// (cf. routes/poules.js POST /:tournoiId/annuler-validation) — un tableau
// laisse par un cycle de validation precedent ne peut donc contenir aucun
// qualifie reellement confirme, seulement des positions encore en attente ;
// le repartir de zero evite qu'il reste bloque sur d'anciens id de poules
// (supprimees et recreees entre-temps par une regeneration de tirage).
function creerSqueletteTableaux(tournoiId) {
  const resultatsPoules = calculerResultatsPoules(tournoiId);
  if (!resultatsPoules.length) return { ok: true };

  let haut;
  let bas;
  try {
    ({ haut, bas } = genererTableauxHautBas(resultatsPoules));
  } catch (erreur) {
    return { ok: false, erreur: erreur.message };
  }

  creerBracketDepuisZero(tournoiId, 'haut', haut);
  if (basEstPertinent(bas)) creerBracketDepuisZero(tournoiId, 'bas', bas);

  return { ok: true };
}

// Cree (1ere fois, cf. routes/poules.js POST /:tournoiId/valider) ou
// complete (a chaque poule qui termine, cf. POST /:tournoiId/classement) les
// tableaux Haut/Bas d'un tournoi — JAMAIS destructeur, contrairement a
// genererEtPersisterTableaux : ne touche jamais une position ou un
// avant-tour deja resolu (cf. tableauxDb.completerPositions/
// matchsTableauDb.completerAvantTours), donc sans risque a rappeler a
// n'importe quel moment, y compris pendant qu'un autre match du meme
// tableau (ou d'un autre tournoi) est deja en cours de jeu. Contrairement a
// l'ancien flux, ne bloque JAMAIS sur "toutes les poules doivent etre
// terminees" : les slots pas encore connus restent simplement en attente
// (cf. trouverQualifie) jusqu'a ce que leur poule d'origine termine. Sans
// effet si aucune poule n'existe encore pour ce tournoi (tirage pas
// genere/valide).
function completerTableauxHautBas(tournoiId) {
  const resultatsPoules = calculerResultatsPoules(tournoiId);
  if (!resultatsPoules.length) return { ok: true };

  let haut;
  let bas;
  try {
    ({ haut, bas } = genererTableauxHautBas(resultatsPoules));
  } catch (erreur) {
    // Ex. pas de reference officielle de placement pour ce nombre de poules
    // (cf. placementQualifiesReference) : abandon silencieux, meme filet de
    // securite que l'ancienne generation manuelle en cas d'echec — mais ici
    // appele automatiquement (validation du tirage/d'une poule), pas
    // question de casser cet enchainement pour une categorie hors gabarit.
    return { ok: false, erreur: erreur.message };
  }

  function completerOuCreer(typeBracket, placement) {
    const tableau = tableauxDb.obtenirTableau(tournoiId, typeBracket);
    if (!tableau) {
      creerBracketDepuisZero(tournoiId, typeBracket, placement);
      return;
    }
    matchsTableauDb.completerAvantTours(tableau.id, placement.avantTours);
    tableauxDb.completerPositions(tableau.id, positionsAPersister(placement));
    const positionsEnregistrees = tableauxDb.listerPositions(tableau.id);
    matchsTableauDb.recalculerTableau(tableau.id, positionsEnregistrees);
  }

  completerOuCreer('haut', haut);
  if (basEstPertinent(bas)) completerOuCreer('bas', bas);

  return { ok: true };
}

module.exports = {
  calculerPlacementBracket,
  genererTableauxHautBas,
  calculerResultatsPoules,
  genererEtPersisterTableaux,
  creerSqueletteTableaux,
  completerTableauxHautBas,
};

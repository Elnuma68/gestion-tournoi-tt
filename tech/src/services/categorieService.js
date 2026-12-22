// ============================================================================
// Service - Calcul automatique de la/des categorie(s) d'un joueur
//
// Les 8 categories du club sont fixes (parametrage) et unisexes : 4
// categories adultes determinees par le classement (convention du club :
// plus petit = plus fort), 4 categories jeunes determinees par l'age atteint
// pendant la saison. L'organisateur ne choisit jamais la categorie a la
// main : elle est toujours deduite du profil du joueur.
//
// Un jeune peut avoir DEUX categories valides simultanement : sa categorie
// d'age ET sa categorie de classement adulte (double inscription possible
// pour un meme tour) — SAUF Poussins, Benjamins et Minimes, qui ne peuvent
// JAMAIS participer aux tournois adultes, meme si leur classement
// correspondrait a une categorie adulte (les tournois adultes et jeunes sont
// completement scindes pour ces 3 categories). Seuls les Cadets gardent la
// double eligibilite (demande explicite : un Minime non encore classe
// federalement — classement NC par defaut — tombait systematiquement dans
// la categorie adulte la plus faible, sans limite basse, et polluait la
// liste Adultes de la quasi-totalite des Minimes). Un adulte n'a qu'une
// seule categorie (de classement).
// ============================================================================

const { CLASSEMENT_NC } = require('../db/classementsValides');

// Categories d'age dont les joueurs ne sont jamais eligibles a une categorie
// de classement adulte, quel que soit leur classement.
const CODES_AGE_SANS_ADULTE = ['POUSSINS', 'BENJAMINS', 'MINIMES'];

// Bonus applique au classement d'une femme pour la determination de
// categorie/poule UNIQUEMENT (jamais pour l'affichage) — demande explicite
// du club : le classement federal feminin n'est pas directement comparable
// au classement masculin sur la meme echelle, ce bonus les ramene sur un
// pied d'egalite competitif au sein des categories/poules unisexes.
// Plafonne a CLASSEMENT_NC (95, l'echelon le plus faible) : au-dela, il n'y
// a pas d'echelon plus faible a representer.
const BONUS_CLASSEMENT_FEMININ = 15;

// Age "sportif" atteint pendant la saison : on utilise l'annee de debut de
// saison (convention FFTT courante en septembre) moins l'annee de naissance.
// Formule volontairement simple et ajustable via les bornes des categories
// (parametrage) si la convention du club differe.
function calculerAgeDansSaison(anneeNaissance, saison) {
  if (!anneeNaissance || !saison) return null;
  return saison.annee_debut - anneeNaissance;
}

// Classement "ajuste" (+15 plafonne a 95 pour une femme, inchange pour un
// homme) utilise PARTOUT ou une decision de categorie/poule est prise —
// jamais pour l'affichage (feuilles de poules/matchs, classements PDF...),
// qui montrent toujours le classement reel tel que saisi/importe (cf.
// joueur.classement, jamais touche par cette fonction). Seule fonction
// source de cette regle : reutilisee par categorieCorrespond ci-dessous ET
// par tirageService pour la composition des poules.
function calculerClassementAjuste(sexe, classement) {
  if (sexe !== 'F' || classement === null || classement === undefined) return classement;
  return Math.min(classement + BONUS_CLASSEMENT_FEMININ, CLASSEMENT_NC);
}

function categorieCorrespond(categorie, joueur, age) {
  const valeur = categorie.type === 'age' ? age : calculerClassementAjuste(joueur.sexe, joueur.classement);
  if (valeur === null || valeur === undefined) return false;

  if (categorie.borne_forte !== null && categorie.borne_forte !== undefined && valeur < categorie.borne_forte) return false;
  if (categorie.borne_faible !== null && categorie.borne_faible !== undefined && valeur > categorie.borne_faible) return false;
  return true;
}

/**
 * Determine toutes les categories valides d'un joueur pour une saison
 * donnee (0, 1 ou 2 resultats : un jeune peut cumuler categorie d'age et
 * categorie de classement).
 * @param {Object} joueur - { classement, annee_naissance }
 * @param {Object|null} saison - { annee_debut } (necessaire pour les jeunes)
 * @param {Array} categories - liste complete des categories (categoriesDb.listerCategories())
 * @returns {Array} les categories trouvees (peut etre vide)
 */
function calculerCategoriesJoueur(joueur, saison, categories) {
  const age = calculerAgeDansSaison(joueur.annee_naissance, saison);
  const correspondantes = categories.filter((c) => categorieCorrespond(c, joueur, age));

  // Exclusion basee sur l'AGE lui-meme, pas seulement sur une correspondance
  // effective a une categorie Poussins/Benjamins/Minimes : un joueur encore
  // plus jeune que la plus jeune categorie d'age definie (annee de naissance
  // erronee, saisie fautive...) ne correspond a AUCUNE categorie d'age et
  // passait donc ce filtre sans etre reconnu comme "trop jeune", se
  // retrouvant eligible a une categorie adulte par son seul classement (bug
  // constate : un joueur ne en 2019, trop jeune meme pour les Poussins,
  // apparaissait a tort dans le 1er tour Adultes). Seuil = borne haute de la
  // plus agee categorie "sans adulte" (Minimes) — tout age lui etant
  // inferieur ou egal est exclu, qu'il corresponde ou non a une categorie
  // d'age precise.
  const bornesSansAdulte = categories
    .filter((c) => c.type === 'age' && CODES_AGE_SANS_ADULTE.includes(c.code))
    .map((c) => c.borne_faible)
    .filter((v) => v !== null && v !== undefined);
  const seuilAgeSansAdulte = bornesSansAdulte.length ? Math.max(...bornesSansAdulte) : null;

  if (age !== null && seuilAgeSansAdulte !== null && age <= seuilAgeSansAdulte) {
    return correspondantes.filter((c) => c.type !== 'classement');
  }
  return correspondantes;
}

// Age minimum absolu pour etre inscrit au club, quelle que soit la
// categorie visee ou ses propres bornes (regle du club, independante du
// parametrage des categories).
const AGE_MINIMUM = 6;

/**
 * Verifie qu'une annee de naissance est exploitable pour la saison de
 * reference donnee : ni trop jeune dans l'absolu (AGE_MINIMUM), ni "dans le
 * trou" entre deux categories d'age configurees (typo probable — ex. saisie
 * d'une annee d'adulte alors que le joueur est cense etre un jeune). Un age
 * plus vieux que la plus agee categorie d'age n'est PAS une erreur : c'est
 * simplement un joueur qui n'a besoin d'aucune categorie d'age (adulte),
 * cf. categorieService — l'annee de naissance reste alors facultative et
 * informative. Retourne un message d'erreur (string) si invalide, null sinon
 * (y compris si aucune saison ou aucune categorie d'age n'est disponible :
 * rien a valider dans ce cas, ex. avant tout parametrage).
 * @param {number} anneeNaissance
 * @param {Object|null} saison - { annee_debut, libelle }
 * @param {Array} categories - liste complete des categories
 * @returns {string|null}
 */
function erreurAnneeNaissance(anneeNaissance, saison, categories) {
  if (!anneeNaissance || !saison) return null;
  const age = calculerAgeDansSaison(anneeNaissance, saison);

  if (age < AGE_MINIMUM) {
    return `Un joueur né en ${anneeNaissance} aurait ${age} an(s) pendant la saison ${saison.libelle} : l'âge minimum au club est ${AGE_MINIMUM} ans.`;
  }

  const categoriesAge = categories.filter((c) => c.type === 'age');
  if (!categoriesAge.length) return null;

  const bornesHautes = categoriesAge.map((c) => c.borne_faible).filter((v) => v !== null && v !== undefined);
  const ageMaxCategorise = bornesHautes.length ? Math.max(...bornesHautes) : null;
  const dansLaTrancheJeunes = ageMaxCategorise !== null && age <= ageMaxCategorise;

  if (dansLaTrancheJeunes && !categoriesAge.some((c) => categorieCorrespond(c, {}, age))) {
    return `Un joueur né en ${anneeNaissance} (${age} ans pendant la saison ${saison.libelle}) ne correspond à aucune catégorie jeunes existante — vérifiez l'année saisie.`;
  }
  return null;
}

const TYPE_PAR_GROUPE = { adultes: 'classement', jeunes: 'age' };

/**
 * Variante de calculerCategoriesJoueur restreinte a un groupe (Adultes ou
 * Jeunes) : utilisee partout ou le tournoi actif est scinde par groupe
 * (inscriptions, emargement, poules...), pour ne jamais proposer une
 * categorie de l'autre groupe.
 */
function calculerCategoriesJoueurPourGroupe(joueur, saison, categories, groupe) {
  const toutes = calculerCategoriesJoueur(joueur, saison, categories);
  const type = TYPE_PAR_GROUPE[groupe];
  return type ? toutes.filter((c) => c.type === type) : toutes;
}

/**
 * Determine POURQUOI un joueur n'est eligible a AUCUNE categorie d'un
 * groupe donne — a appeler seulement quand calculerCategoriesJoueurPourGroupe
 * vient de renvoyer un tableau vide (sinon la question n'a pas de sens).
 * Utilise par l'import en masse pour detailler les lignes ignorees (cf.
 * joueursImportService.parserFichierJoueurs), au lieu d'un simple compte
 * global.
 * @returns {'age'|'classement'|null} 'age' = cote Jeunes, aucune categorie
 * d'age ne correspond (trop vieux, ou "trou" entre deux categories) ; cote
 * Adultes, trop jeune (Poussin/Benjamin, exclus quel que soit leur
 * classement, cf. CODES_AGE_SANS_ADULTE). 'classement' = cote Adultes
 * uniquement, le classement ne tombe dans AUCUNE des bornes definies (ex.
 * plus fort que la categorie la plus forte configuree). null si en fait
 * eligible (ne devrait pas se produire dans ce contexte, retourne par
 * securite plutot que de lever une erreur).
 */
function determinerMotifInexligibilite(joueur, saison, categories, groupe) {
  const type = TYPE_PAR_GROUPE[groupe];
  if (!type) return null;
  if (type === 'age') return 'age';

  const age = calculerAgeDansSaison(joueur.annee_naissance, saison);
  const bornesSansAdulte = categories
    .filter((c) => c.type === 'age' && CODES_AGE_SANS_ADULTE.includes(c.code))
    .map((c) => c.borne_faible)
    .filter((v) => v !== null && v !== undefined);
  const seuilAgeSansAdulte = bornesSansAdulte.length ? Math.max(...bornesSansAdulte) : null;
  if (age !== null && seuilAgeSansAdulte !== null && age <= seuilAgeSansAdulte) return 'age';

  const classementCorrespond = categories.some((c) => c.type === 'classement' && categorieCorrespond(c, joueur, age));
  if (!classementCorrespond) return 'classement';

  return null;
}

module.exports = {
  AGE_MINIMUM,
  BONUS_CLASSEMENT_FEMININ,
  calculerAgeDansSaison,
  calculerClassementAjuste,
  calculerCategoriesJoueur,
  calculerCategoriesJoueurPourGroupe,
  determinerMotifInexligibilite,
  erreurAnneeNaissance,
};

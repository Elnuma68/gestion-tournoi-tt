// ============================================================================
// Service - Classement final d'un tournoi et cumul sur les 2 tours
//
// Règles appliquées :
//   - Classement masculin et féminin uniquement (pas de classement général
//     mixte) : chaque sexe a son propre barème de points, calculé sur son
//     propre ordre (100 points au 1er homme ET à la 1ère femme, 99 aux
//     2èmes de chaque sexe, etc.).
//   - Rang (au sein du sexe) = position dans le tableau final. Les joueurs
//     du tableau Haut (1ers / 2èmes de poule) sont toujours classés avant
//     ceux du tableau Bas (3èmes / 4èmes). Au sein d'un même tableau,
//     l'ordre exact (aucun ex-aequo une fois le tableau entièrement joué)
//     est reconstruit depuis la position réelle dans l'arbre — cf.
//     arbreTableauService.classerTableauParPosition : le perdant de la
//     demi-finale du vainqueur passe devant celui de l'autre demi-finale,
//     puis le perdant du quart de finale du vainqueur devant celui du
//     finaliste, puis celui du 3e, puis celui du 4e, etc. Tant que le
//     tableau n'est pas entièrement joué, on retombe sur une profondeur
//     simple (tour d'élimination), départagée par rang de poule puis
//     classement fédéral (cf. classerParCriteres).
//   - Absent = 0 point, quel que soit le reste (règle explicite du club).
//   - Barème par défaut : 100, 99, 98, ... (100 - rang + 1), personnalisable
//     par tournoi via `bareme_points_json` (tableau de points indexé par rang).
// ============================================================================

const { calculerClassementAjuste } = require('./categorieService');
const { classerTableauParPosition } = require('./arbreTableauService');

function calculerPointsPourRang(rang, baremeJson) {
  if (baremeJson) {
    try {
      const bareme = JSON.parse(baremeJson);
      if (Array.isArray(bareme) && bareme[rang - 1] !== undefined) return bareme[rang - 1];
    } catch (erreur) {
      // barème invalide -> on retombe sur le barème par défaut
    }
  }
  return Math.max(0, 101 - rang);
}

// Determine, pour chaque joueur ayant dispute UN tableau (Haut ou Bas), une
// valeur "plus grand = mieux classé" — reconstruction exacte et sans
// ex-aequo (position dans l'arbre) si la finale de ce tableau est
// tranchée ; simple tour d'élimination (avec ex-aequo possibles, départagés
// plus loin par classerParCriteres) tant que ce n'est pas le cas.
function calculerProfondeurDepuisMatchs(matchs) {
  if (!matchs || !matchs.length) return new Map();
  const nbTours = Math.max(...matchs.map((m) => m.tour));

  const classementParPosition = classerTableauParPosition(matchs, nbTours);
  if (classementParPosition.length) {
    const n = classementParPosition.length;
    const profondeurParJoueur = new Map();
    classementParPosition.forEach((joueurId, index) => profondeurParJoueur.set(joueurId, n - index));
    return profondeurParJoueur;
  }

  const profondeurParJoueur = new Map();

  const finale = matchs.find((m) => m.tour === nbTours);
  if (finale && finale.vainqueur_id) {
    profondeurParJoueur.set(finale.vainqueur_id, nbTours + 1);
  }

  matchs.forEach((m) => {
    if (!m.vainqueur_id) return;
    const perdantId = m.joueur1_id === m.vainqueur_id ? m.joueur2_id : m.joueur1_id;
    if (perdantId) profondeurParJoueur.set(perdantId, m.tour);
  });

  return profondeurParJoueur;
}

// Trie et range un ensemble de joueurs presents selon les criteres communs
// (profondeur en tableau final, puis rang de poule, puis classement federal
// en dernier recours) — sans affecter de points, sans distinction de sexe.
// Reutilise a la fois par calculerClassementTournoi (une fois par sexe, avec
// points) et par calculerOrdreGeneralTournoi (un seul ordre mixte, sans
// points, pour ensemencer le tirage du tour suivant — cf. seedingService).
// Un joueur forfait EN COURS DE TABLEAU (cf. presencesDb.definirForfait,
// joueur.forfait) est toujours classe DERRIERE tous les non-forfaits, quelle
// que soit la profondeur qu'il avait atteinte avant d'abandonner — demande
// explicite de l'organisateur (le forfait doit couter plus cher qu'une
// elimination normale, meme precoce).
function classerParCriteres(joueurs, profondeurHaut, profondeurBas, infoPouleParJoueur) {
  const classes = joueurs.map((joueur) => {
    const infoPoule = infoPouleParJoueur.get(joueur.id) || { rangEnPoule: 999 };
    const estEnHaut = profondeurHaut.has(joueur.id);
    const estEnBas = profondeurBas.has(joueur.id);
    return {
      joueur,
      // 0 = tableau Haut, 1 = tableau Bas, 2 = ni l'un ni l'autre (tableaux pas encore générés)
      groupeBracket: estEnHaut ? 0 : estEnBas ? 1 : 2,
      profondeurTableau: estEnHaut ? profondeurHaut.get(joueur.id) : estEnBas ? profondeurBas.get(joueur.id) : -1,
      rangEnPoule: infoPoule.rangEnPoule,
      present: true,
      forfait: Boolean(joueur.forfait),
    };
  });

  classes.sort((a, b) => {
    if (a.forfait !== b.forfait) return a.forfait ? 1 : -1;
    if (a.groupeBracket !== b.groupeBracket) return a.groupeBracket - b.groupeBracket;
    if (b.profondeurTableau !== a.profondeurTableau) return b.profondeurTableau - a.profondeurTableau;
    if (a.rangEnPoule !== b.rangEnPoule) return a.rangEnPoule - b.rangEnPoule;
    // Plus petit classement = plus fort, une joueuse etant comptee +15.
    return calculerClassementAjuste(a.joueur.sexe, a.joueur.classement) - calculerClassementAjuste(b.joueur.sexe, b.joueur.classement);
  });

  classes.forEach((c, index) => { c.rang = index + 1; });

  return classes;
}

/**
 * Calcule le classement complet (présents classés + absents à 0 point) d'un
 * tournoi, séparé hommes/femmes dès le départ (pas de classement général).
 * @param {Object} tournoi - ligne tournois (avec bareme_points_json)
 * @param {Array} inscritsAvecPresence - [{ id, nom, prenom, sexe, classement, present }]
 * @param {Array} poulesAvecResultats - [{ pouleNumero, classement: [{joueur, rang}] }]
 * @param {Array|null} matchsHaut - matchs du tableau Haut (ou null si pas encore généré)
 * @param {Array|null} matchsBas - matchs du tableau Bas (ou null si pas encore généré)
 * @returns {Array} classement (hommes puis femmes puis absents), avec rang (au sein du sexe), points, present
 */
function calculerClassementTournoi(tournoi, inscritsAvecPresence, poulesAvecResultats, matchsHaut, matchsBas) {
  const presents = inscritsAvecPresence.filter((j) => j.present);
  const absents = inscritsAvecPresence.filter((j) => !j.present);

  const profondeurHaut = calculerProfondeurDepuisMatchs(matchsHaut);
  const profondeurBas = calculerProfondeurDepuisMatchs(matchsBas);

  const infoPouleParJoueur = new Map();
  poulesAvecResultats.forEach((p) => {
    p.classement.forEach((c) => infoPouleParJoueur.set(c.joueur.id, { rangEnPoule: c.rang }));
  });

  function classerEtNoter(joueurs) {
    const classes = classerParCriteres(joueurs, profondeurHaut, profondeurBas, infoPouleParJoueur);
    classes.forEach((c) => { c.points = calculerPointsPourRang(c.rang, tournoi.bareme_points_json); });
    return classes;
  }

  const classesHommes = classerEtNoter(presents.filter((j) => j.sexe === 'H'));
  const classesFemmes = classerEtNoter(presents.filter((j) => j.sexe !== 'H'));

  const classesAbsents = absents.map((joueur) => ({
    joueur,
    rang: null,
    points: 0,
    present: false,
    profondeurTableau: null,
  }));

  return [...classesHommes, ...classesFemmes, ...classesAbsents];
}

/**
 * Classement general (hommes ET femmes melanges dans un seul ordre), avec
 * points et absents inclus — pour le document PDF "Classement général" (cf.
 * routes/documents.js), demande explicite de l'organisateur pour voir d'un
 * coup d'oeil le classement toutes sexes confondus d'une categorie, EN PLUS
 * des classements officiels masculin/feminin (qui restent inchanges : ce
 * classement general est purement informatif, jamais persiste dans
 * resultats_points, qui reste la seule source des points officiels par
 * sexe). Meme logique de tri que calculerClassementTournoi (classerParCriteres
 * + calculerPointsPourRang), simplement sans separer par sexe au depart.
 * @param {Object} tournoi - ligne tournois (avec bareme_points_json)
 * @param {Array} inscritsAvecPresence - [{ id, nom, prenom, sexe, classement, present }]
 * @param {Array} poulesAvecResultats - [{ classement: [{joueur, rang}] }]
 * @param {Array|null} matchsHaut
 * @param {Array|null} matchsBas
 * @returns {Array} classement general (presents classes puis absents), avec rang, points, present
 */
function calculerClassementGeneralTournoi(tournoi, inscritsAvecPresence, poulesAvecResultats, matchsHaut, matchsBas) {
  const presents = inscritsAvecPresence.filter((j) => j.present);
  const absents = inscritsAvecPresence.filter((j) => !j.present);

  const profondeurHaut = calculerProfondeurDepuisMatchs(matchsHaut);
  const profondeurBas = calculerProfondeurDepuisMatchs(matchsBas);

  const infoPouleParJoueur = new Map();
  poulesAvecResultats.forEach((p) => {
    p.classement.forEach((c) => infoPouleParJoueur.set(c.joueur.id, { rangEnPoule: c.rang }));
  });

  const classes = classerParCriteres(presents, profondeurHaut, profondeurBas, infoPouleParJoueur);
  classes.forEach((c) => { c.points = calculerPointsPourRang(c.rang, tournoi.bareme_points_json); });

  const classesAbsents = absents.map((joueur) => ({ joueur, rang: null, points: 0, present: false, profondeurTableau: null }));

  return [...classes, ...classesAbsents];
}

/**
 * Classement general (hommes ET femmes melanges dans un seul ordre, sans
 * points, absents exclus) d'un tournoi deja joue — sert UNIQUEMENT a
 * ensemencer le tirage des poules du tour suivant (cf.
 * seedingService.construireOrdreSeedTour2). Pour le document PDF "Classement
 * général" affiche a l'organisateur, voir calculerClassementGeneralTournoi
 * ci-dessus (points + absents inclus), pas cette fonction-ci.
 * @param {Array} inscritsAvecPresence - [{ id, sexe, classement, present }]
 * @param {Array} poulesAvecResultats - [{ classement: [{joueur, rang}] }]
 * @param {Array|null} matchsHaut
 * @param {Array|null} matchsBas
 * @returns {Array} joueurs presents classes (un seul ordre mixte), avec rang
 */
function calculerOrdreGeneralTournoi(inscritsAvecPresence, poulesAvecResultats, matchsHaut, matchsBas) {
  const presents = inscritsAvecPresence.filter((j) => j.present);
  const profondeurHaut = calculerProfondeurDepuisMatchs(matchsHaut);
  const profondeurBas = calculerProfondeurDepuisMatchs(matchsBas);

  const infoPouleParJoueur = new Map();
  poulesAvecResultats.forEach((p) => {
    p.classement.forEach((c) => infoPouleParJoueur.set(c.joueur.id, { rangEnPoule: c.rang }));
  });

  return classerParCriteres(presents, profondeurHaut, profondeurBas, infoPouleParJoueur);
}

/**
 * Calcule le classement cumulé (somme des points) sur plusieurs tours (ex.
 * 1er tour + 2nd tour), séparé hommes/femmes dès le départ (pas de
 * classement général). Pas de seuil de qualification (pas de finale) :
 * c'est un classement d'affichage. À total égal, les joueurs partagent le même
 * rang (5e, 5e, 5e, puis 8e) et sont listés par ordre alphabétique : c'est au
 * juge-arbitre de les départager.
 * @param {Array} tournoisAvecPoints - [{ phaseNom, points: [{joueur_id, nom, prenom, sexe, classement, points}] }]
 * @returns {Array} classement cumulé (hommes puis femmes), trié par total décroissant au sein de chaque sexe
 */
function calculerClassementCumule(tournoisAvecPoints) {
  const totalParJoueur = new Map();

  tournoisAvecPoints.forEach((t) => {
    t.points.forEach((p) => {
      const entree = totalParJoueur.get(p.joueur_id) || {
        joueur: { id: p.joueur_id, nom: p.nom, prenom: p.prenom, sexe: p.sexe, classement: p.classement, club_nom: p.club_nom },
        total: 0,
        details: [],
      };
      entree.total += p.points;
      entree.details.push({ phaseNom: t.phaseNom, points: p.points });
      totalParJoueur.set(p.joueur_id, entree);
    });
  });

  function classerParSexe(sexe) {
    const classement = [...totalParJoueur.values()]
      .filter((c) => (sexe === 'H' ? c.joueur.sexe === 'H' : c.joueur.sexe !== 'H'))
      .sort((a, b) => b.total - a.total || a.joueur.nom.localeCompare(b.joueur.nom, 'fr') || a.joueur.prenom.localeCompare(b.joueur.prenom, 'fr'));
    classement.forEach((c, index) => {
      const precedent = classement[index - 1];
      c.rang = precedent && precedent.total === c.total ? precedent.rang : index + 1;
    });
    return classement;
  }

  return [...classerParSexe('H'), ...classerParSexe('F')];
}

module.exports = {
  calculerPointsPourRang,
  calculerClassementTournoi,
  calculerClassementGeneralTournoi,
  calculerOrdreGeneralTournoi,
  calculerClassementCumule,
};

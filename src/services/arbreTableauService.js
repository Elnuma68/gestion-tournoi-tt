// ============================================================================
// Service - Construction de l'arborescence affichable d'un tableau final
// (Haut ou Bas), à partir des matchs bruts en base.
//
// Extrait de routes/tableaux.js (où cette logique vivait à l'origine) pour
// être réutilisée telle quelle par l'écran salle (cf. routes/affichageSalle.js,
// qui rebascule vers l'arbre complet une fois le tableau redevenu petit) —
// une seule source de vérité pour "comment un tableau se présente en tours",
// que la vue qui en résulte soit interactive (arbre_tableau.ejs, pour
// l'arbitre) ou en lecture seule (écran salle).
// ============================================================================

const tableauxDb = require('../db/requetes/tableaux');
const matchsTableauDb = require('../db/requetes/matchsTableau');
const { nomTour } = require('./pdfService');

// Aligne chaque avant-tour EN FACE du match du 1er tour qu'il alimente (par
// slot_cible), avec un "trou" (null) pour les 1ers tours sans avant-tour —
// sinon les deux colonnes sont juste centrees chacune de leur cote et rien
// n'indique visuellement qui alimente qui.
function alignerAvantToursSurTour1(avantTours, tour1) {
  return tour1.map((m) => avantTours.find((at) => at.slot_cible === m.slot_a || at.slot_cible === m.slot_b) || null);
}

function construireTours(tableau) {
  const positions = tableauxDb.listerPositions(tableau.id);
  const matchs = matchsTableauDb.listerMatchs(tableau.id);
  const nbTours = Math.log2(tableau.taille);
  const tours = [];
  const avantTours = matchs.filter((m) => m.tour === 0);
  const tour1 = matchs.filter((m) => m.tour === 1);
  // libelle calcule ici (au lieu d'un texte fixe cote vue) : le tour 0 n'est
  // pas toujours un "avant-tour" generique, son vrai nom depend de la taille
  // du tableau (1/32, 1/16... cf. nomTour) — meme calcul que partout ailleurs
  // ou un libelle de tour est affiche (ecran salle, PDF).
  if (avantTours.length) tours.push({ numero: 0, libelle: nomTour(0, nbTours), matchsAlignes: alignerAvantToursSurTour1(avantTours, tour1) });
  for (let tour = 1; tour <= nbTours; tour += 1) {
    tours.push({ numero: tour, libelle: nomTour(tour, nbTours), matchs: matchs.filter((m) => m.tour === tour) });
  }
  return { tableau, positions, tours };
}

// Plus petit tour (le plus avance) ayant encore au moins un match non
// tranche, ou null si le bracket est entierement joue (finale comprise) —
// utilise pour decider quand basculer vers l'arbre (ecran salle), et pour
// determiner qu'un bracket est termine (podium, "Terminer la categorie").
// Ignore le tour 0 (avant-tour) : par construction, s'il reste encore des
// avant-tours non joues, le tour 1 (donc un tour plus grand) en aura
// forcement aussi, qui l'emportera dans le Math.min.
function tourActifNumero(matchs) {
  const toursNonTranches = matchs.filter((m) => m.tour >= 1 && !m.vainqueur_id).map((m) => m.tour);
  return toursNonTranches.length ? Math.min(...toursNonTranches) : null;
}

// Un bracket est termine si sa finale (le tour le plus eleve) a un
// vainqueur — implique que tous les tours precedents le sont aussi (la
// propagation n'atteint la finale qu'une fois tout le reste tranche).
function bracketEstTermine(tours) {
  const matchs = tours.flatMap((t) => t.matchs || []);
  return tourActifNumero(matchs) === null;
}

// Classement COMPLET d'un tableau entierement joue, reconstruit depuis sa
// position exacte dans l'arbre — PAS une simple "profondeur atteinte" (qui
// laisserait ex-aequo les deux perdants d'une meme demi-finale) : demande
// explicite de l'organisateur, correctif d'un classement juge faux.
// Principe (algorithme standard de reconstruction d'un classement complet a
// partir d'un arbre a elimination directe) : le vainqueur de la finale est
// 1er, son adversaire en finale est 2e. En remontant tour par tour vers le
// 1er tour, pour CHAQUE joueur deja classe (dans l'ordre etabli), on
// retrouve le match qu'il a joue au tour precedent et on ajoute son
// perdant a la suite du classement — ex. le perdant de la demi-finale QUE
// LE VAINQUEUR A JOUEE devient 3e, celui de l'autre demi-finale devient 4e,
// puis le perdant du quart de finale du vainqueur devient 5e, celui du
// quart de finale du finaliste devient 6e, celui du quart de finale du 3e
// devient 7e, etc. — aucun ex-aequo, contrairement a l'ancienne convention
// "pas de petite finale". Repose sur la regle de propagation du tableau
// (cf. matchsTableauDb.recalculerTableau) : joueur1 d'un match (tour, pos)
// vient TOUJOURS du match (tour-1, 2*pos-1), joueur2 du match (tour-1,
// 2*pos). Retourne [] si la finale n'est pas encore tranchee.
function classerTableauParPosition(matchs, nbTours) {
  const parCoordonnee = new Map();
  matchs.forEach((m) => {
    if (m.tour >= 1) parCoordonnee.set(`${m.tour}:${m.position_dans_tour}`, m);
  });

  const finale = parCoordonnee.get(`${nbTours}:1`);
  if (!finale || !finale.vainqueur_id) return [];

  const coteVainqueur = finale.vainqueur_id === finale.joueur1_id ? 'joueur1' : 'joueur2';
  const cotePerdant = coteVainqueur === 'joueur1' ? 'joueur2' : 'joueur1';

  const classement = [finale.vainqueur_id, finale[`${cotePerdant}_id`]];
  // Chaque entree de la frontiere = un joueur deja classe, repere par SA
  // PROPRE position dans l'arbre (le match qu'il a REMPORTE pour en
  // arriver la) — pour pouvoir, tour apres tour, retrouver son match
  // precedent et in fine son propre perdant a ce tour-la. La frontiere du
  // tour suivant contient TOUS les joueurs deja classes (avances a LEUR
  // position au tour qu'on vient de traiter), pas seulement les derniers
  // ajoutes — sinon le rang 3 (perdant de la demi-finale du vainqueur) ne
  // produirait jamais son propre quart de finale battu (rang 7).
  let frontiere = [
    { tour: nbTours, position: 1, cote: coteVainqueur },
    { tour: nbTours, position: 1, cote: cotePerdant },
  ];

  for (let tour = nbTours - 1; tour >= 1 && frontiere.length; tour -= 1) {
    const avancees = [];
    const nouveauxPerdants = [];
    frontiere.forEach((entree) => {
      const positionFeeder = entree.cote === 'joueur1' ? 2 * entree.position - 1 : 2 * entree.position;
      const feeder = parCoordonnee.get(`${tour}:${positionFeeder}`);
      if (!feeder || !feeder.vainqueur_id) return; // pas encore joue (ne devrait pas arriver une fois la finale tranchee)
      if (!feeder.joueur1_id || !feeder.joueur2_id) return; // exempt (bye) : pas de vrai perdant a classer ici
      const coteVainqueurFeeder = feeder.vainqueur_id === feeder.joueur1_id ? 'joueur1' : 'joueur2';
      const cotePerdantFeeder = coteVainqueurFeeder === 'joueur1' ? 'joueur2' : 'joueur1';
      classement.push(feeder[`${cotePerdantFeeder}_id`]);
      avancees.push({ tour, position: positionFeeder, cote: coteVainqueurFeeder });
      nouveauxPerdants.push({ tour, position: positionFeeder, cote: cotePerdantFeeder });
    });
    frontiere = avancees.concat(nouveauxPerdants);
  }

  return classement;
}

// Categorie entierement terminee (Haut ET Bas s'il existe) — regle partagee
// par /resultats, /documents (classement + classement general) et /tableaux
// (bouton "Terminer la categorie") : evite de dupliquer trois fois la meme
// verification bracket par bracket.
function categorieEntierementTerminee(tournoiId) {
  const tableauHaut = tableauxDb.obtenirTableau(tournoiId, 'haut');
  if (!tableauHaut) return false;
  const tableauBas = tableauxDb.obtenirTableau(tournoiId, 'bas');
  return bracketEstTermine(construireTours(tableauHaut).tours) && (!tableauBas || bracketEstTermine(construireTours(tableauBas).tours));
}

module.exports = {
  construireTours,
  tourActifNumero,
  bracketEstTermine,
  categorieEntierementTerminee,
  classerTableauParPosition,
};

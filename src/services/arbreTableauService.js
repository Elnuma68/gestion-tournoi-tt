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
};

// ============================================================================
// Service - Podium d'une categorie. Convention du club (demande explicite de
// l'organisateur) : le classement REEL 1er/2e/3e/4e appartient ENTIEREMENT
// au tableau Haut — 1er/2e via sa finale, 3e/4e ex-aequo (meme medaille de
// bronze, pas de "petite finale" pour les departager) via ses deux
// demi-finalistes battus. Le dernier du tableau Haut reste toujours au-dessus
// du premier du tableau Bas. Le tableau Bas est affiche a part, PUREMENT
// INDICATIF ("pour le fun") : sa propre finale, sans numero de classement ni
// icone de medaille. Chaque partie apparait des que SA PROPRE finale (Haut ou
// Bas) est jouee, independamment de l'autre — le Haut finit souvent bien
// avant le Bas. Regle metier partagee entre l'ecran salle
// (routes/affichageSalle.js) et la page Resultats (routes/resultats.js).
// ============================================================================

const tableauxDb = require('../db/requetes/tableaux');
const { construireTours } = require('./arbreTableauService');

// Identite d'un joueur d'un match — le vainqueur ou son adversaire, selon le
// cote demande.
function joueurDuMatch(match, cote) {
  const estJoueur1 = cote === 'joueur1';
  return {
    nom: estJoueur1 ? match.joueur1_nom : match.joueur2_nom,
    prenom: estJoueur1 ? match.joueur1_prenom : match.joueur2_prenom,
    classement: estJoueur1 ? match.joueur1_classement : match.joueur2_classement,
    club: estJoueur1 ? match.joueur1_club : match.joueur2_club,
  };
}

function perdantDuMatch(match) {
  return joueurDuMatch(match, match.vainqueur_id === match.joueur1_id ? 'joueur2' : 'joueur1');
}

function matchsDuTableau(tableau) {
  return construireTours(tableau).tours.flatMap((t) => t.matchs || []);
}

// 1er/2e/3e-4e — TOUT le classement reel de la categorie, uniquement a
// partir du tableau Haut. Null si le Haut n'existe pas ou que sa finale
// n'est pas encore jouee (la finale n'etant atteignable qu'une fois les deux
// demi-finales tranchees, celles-ci sont forcement deja jouees des que la
// finale l'est).
function calculerPodiumHaut(tournoi) {
  const tableauHaut = tableauxDb.obtenirTableau(tournoi.id, 'haut');
  if (!tableauHaut) return null;
  const nbTours = Math.log2(tableauHaut.taille);
  const matchs = matchsDuTableau(tableauHaut);
  const finale = matchs.find((m) => m.tour === nbTours);
  if (!finale || !finale.vainqueur_id) return null;

  const premier = joueurDuMatch(finale, finale.vainqueur_id === finale.joueur1_id ? 'joueur1' : 'joueur2');
  const second = joueurDuMatch(finale, finale.vainqueur_id === finale.joueur1_id ? 'joueur2' : 'joueur1');

  const demiFinales = nbTours >= 2 ? matchs.filter((m) => m.tour === nbTours - 1 && m.vainqueur_id) : [];
  const troisiemes = demiFinales.map((m) => perdantDuMatch(m));

  return { premier, second, troisiemes };
}

// Finale du tableau Bas — PUREMENT INDICATIVE, aucun numero de classement
// reel (le 1-4 de la categorie appartient entierement au Haut, cf.
// calculerPodiumHaut). Null si le Bas n'existe pas (categorie sans poules de
// 4) ou que sa finale n'est pas encore jouee.
function calculerPodiumBas(tournoi) {
  const tableauBas = tableauxDb.obtenirTableau(tournoi.id, 'bas');
  if (!tableauBas) return null;
  const finale = matchsDuTableau(tableauBas).find((m) => m.tour === Math.log2(tableauBas.taille));
  if (!finale || !finale.vainqueur_id) return null;

  return {
    premier: joueurDuMatch(finale, finale.vainqueur_id === finale.joueur1_id ? 'joueur1' : 'joueur2'),
    second: joueurDuMatch(finale, finale.vainqueur_id === finale.joueur1_id ? 'joueur2' : 'joueur1'),
  };
}

module.exports = { calculerPodiumHaut, calculerPodiumBas };

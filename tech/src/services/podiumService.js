// ============================================================================
// Service - Podium (1er/2e/3e/4e) d'un tableau final, des que SA finale est
// jouee — independant de l'autre tableau (le Haut peut finir bien avant le
// Bas, ou l'inverse). Le classement 1-4 REEL de la categorie appartient
// ENTIEREMENT au tableau Haut (demande explicite de l'organisateur, cf.
// arbreTableauService.classerTableauParPosition pour l'algorithme exact —
// reconstruction complete depuis la position dans l'arbre, aucun ex-aequo :
// le dernier du Haut reste toujours au-dessus du premier du Bas). Le
// tableau Bas est affiche a part, PUREMENT INDICATIF ("pour le fun") : les
// memes 4 places y sont calculees (meme algorithme), mais sans valeur de
// classement officielle — c'est a l'affichage (ecran salle, Resultats) de
// ne pas leur mettre d'icone de medaille. Regle metier partagee entre
// l'ecran salle (routes/affichageSalle.js) et la page Resultats
// (routes/resultats.js).
// ============================================================================

const tableauxDb = require('../db/requetes/tableaux');
const { construireTours, classerTableauParPosition } = require('./arbreTableauService');

// Identite d'un joueur, retrouvee en scannant les matchs (joueur1/joueur2)
// pour l'id demande — necessaire car classerTableauParPosition ne retourne
// que des ids, pas les infos d'affichage (nom, classement, club).
function infoJoueur(matchs, joueurId) {
  for (const m of matchs) {
    if (m.joueur1_id === joueurId) return { nom: m.joueur1_nom, prenom: m.joueur1_prenom, sexe: m.joueur1_sexe, classement: m.joueur1_classement, club: m.joueur1_club };
    if (m.joueur2_id === joueurId) return { nom: m.joueur2_nom, prenom: m.joueur2_prenom, sexe: m.joueur2_sexe, classement: m.joueur2_classement, club: m.joueur2_club };
  }
  return null;
}

// 1er/2e/3e/4e d'UN tableau (Haut ou Bas) — null si ce tableau n'existe pas
// ou que sa finale n'est pas encore jouee, ou qu'il est trop petit pour
// avoir un 3e/4e (moins de 2 tours).
function calculerPodiumTableau(tournoi, type) {
  const tableau = tableauxDb.obtenirTableau(tournoi.id, type);
  if (!tableau) return null;
  const nbTours = Math.log2(tableau.taille);
  const matchs = construireTours(tableau).tours.flatMap((t) => t.matchs || []);

  const classementIds = classerTableauParPosition(matchs, nbTours);
  if (classementIds.length < 4) return null;

  return {
    premier: infoJoueur(matchs, classementIds[0]),
    second: infoJoueur(matchs, classementIds[1]),
    troisieme: infoJoueur(matchs, classementIds[2]),
    quatrieme: infoJoueur(matchs, classementIds[3]),
  };
}

function calculerPodiumHaut(tournoi) {
  return calculerPodiumTableau(tournoi, 'haut');
}

function calculerPodiumBas(tournoi) {
  return calculerPodiumTableau(tournoi, 'bas');
}

module.exports = { calculerPodiumHaut, calculerPodiumBas };

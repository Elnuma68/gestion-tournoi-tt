// ============================================================================
// Service - Podium d'un tableau final (Haut ou Bas), des que SA PROPRE
// finale est jouee — independant de l'autre tableau (le Haut peut finir
// bien avant le Bas, ou l'inverse) : chacun affiche son podium des qu'il est
// pret, plutot que d'attendre que les deux soient termines. Regle metier
// partagee entre l'ecran salle (routes/affichageSalle.js) et la page
// Resultats (routes/resultats.js).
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

function finaleDuTableau(tableau) {
  const matchs = construireTours(tableau).tours.flatMap((t) => t.matchs || []);
  return matchs.find((m) => m.tour === Math.log2(tableau.taille));
}

// 1er/2e du tableau Haut — null si le Haut n'existe pas ou que sa finale
// n'est pas encore jouee.
function calculerPodiumHaut(tournoi) {
  const tableauHaut = tableauxDb.obtenirTableau(tournoi.id, 'haut');
  if (!tableauHaut) return null;
  const finale = finaleDuTableau(tableauHaut);
  if (!finale || !finale.vainqueur_id) return null;

  return {
    premier: joueurDuMatch(finale, finale.vainqueur_id === finale.joueur1_id ? 'joueur1' : 'joueur2'),
    second: joueurDuMatch(finale, finale.vainqueur_id === finale.joueur1_id ? 'joueur2' : 'joueur1'),
  };
}

// 3e ex-aequo (meme medaille de bronze : convention du club, pas de "petite
// finale" pour les departager) — les deux finalistes du tableau Bas. Null
// si le Bas n'existe pas (categorie sans poules de 4) ou que sa finale
// n'est pas encore jouee.
function calculerPodiumBas(tournoi) {
  const tableauBas = tableauxDb.obtenirTableau(tournoi.id, 'bas');
  if (!tableauBas) return null;
  const finale = finaleDuTableau(tableauBas);
  if (!finale || !finale.vainqueur_id) return null;

  return { troisiemes: [joueurDuMatch(finale, 'joueur1'), joueurDuMatch(finale, 'joueur2')] };
}

module.exports = { calculerPodiumHaut, calculerPodiumBas };

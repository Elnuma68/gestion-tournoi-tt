// ============================================================================
// Service - Podium d'une categorie dont le tableau final est ENTIEREMENT
// termine. Regle metier partagee entre l'ecran salle (routes/affichageSalle.js)
// et la page Resultats (routes/resultats.js) : 1er/2e determines par la
// finale du tableau Haut, 3e/4e ex-aequo (meme medaille de bronze : convention
// du club, pas de "petite finale" pour les departager) par les deux
// finalistes du tableau Bas s'il existe.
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

// Null si le Haut n'est pas encore termine, ou si le Bas existe mais n'est
// pas encore termine lui non plus (podium incomplet, pas encore a montrer).
function calculerPodium(tournoi) {
  const tableauHaut = tableauxDb.obtenirTableau(tournoi.id, 'haut');
  if (!tableauHaut) return null;
  const matchsHaut = construireTours(tableauHaut).tours.flatMap((t) => t.matchs || []);
  const finaleHaut = matchsHaut.find((m) => m.tour === Math.log2(tableauHaut.taille));
  if (!finaleHaut || !finaleHaut.vainqueur_id) return null;

  const premier = joueurDuMatch(finaleHaut, finaleHaut.vainqueur_id === finaleHaut.joueur1_id ? 'joueur1' : 'joueur2');
  const second = joueurDuMatch(finaleHaut, finaleHaut.vainqueur_id === finaleHaut.joueur1_id ? 'joueur2' : 'joueur1');

  let troisiemes = [];
  const tableauBas = tableauxDb.obtenirTableau(tournoi.id, 'bas');
  if (tableauBas) {
    const matchsBas = construireTours(tableauBas).tours.flatMap((t) => t.matchs || []);
    const finaleBas = matchsBas.find((m) => m.tour === Math.log2(tableauBas.taille));
    if (!finaleBas || !finaleBas.vainqueur_id) return null; // Bas pas encore termine : podium incomplet
    troisiemes = [joueurDuMatch(finaleBas, 'joueur1'), joueurDuMatch(finaleBas, 'joueur2')];
  }

  return { premier, second, troisiemes };
}

module.exports = { calculerPodium };

// ============================================================================
// Requetes SQL - Reinitialisation complete des donnees de saison
// (bouton "Vider toute la base de donnees sauf les clubs et les tournois")
// ============================================================================

const db = require('../connexion');

// Vide toutes les donnees de saison (joueurs, inscriptions, presences,
// poules, tableaux, resultats de points, documents d'engagement de club)
// tout en conservant les clubs ET la structure des tournois (saisons,
// competitions, phases, tournois, categories) — pour repartir sur une base
// vierge sans avoir a reconfigurer tout le calendrier.
//
// Ordre impose par les references SANS cascade vers joueurs
// (matchs_poule.joueur1_id/joueur2_id, matchs_tableau.*, positions_tableau.
// joueur_id, cf. schema.sql) : il faut vider les tableaux et les poules
// AVANT les joueurs, sinon la suppression des joueurs echoue (contrainte de
// cle etrangere). Une seule transaction : soit tout est vide, soit rien.
const viderDonneesSaufClubsEtTournois = db.transaction(() => {
  db.prepare('DELETE FROM tableaux').run(); // cascade : positions_tableau, matchs_tableau
  db.prepare('DELETE FROM poules').run(); // cascade : poule_joueurs, matchs_poule, affectations_table
  db.prepare('DELETE FROM resultats_points').run();
  db.prepare('DELETE FROM engagements_clubs').run(); // uniquement les lignes en base, pas les fichiers deposes sur disque
  db.prepare('DELETE FROM joueurs').run(); // cascade : inscriptions, presences

  // Les tournois restent (structure conservee), mais leur statut ('poules_en_cours',
  // 'tableau_final', ...) deviendrait mensonger une fois leurs donnees videes.
  // Idem pour l'instantane du dernier tirage (tirage_initial_json) : sans
  // poules, il n'y a plus de "proposition d'origine" a laquelle revenir.
  db.prepare("UPDATE tournois SET statut = 'preparation', tirage_initial_json = NULL").run();
});

// Reinitialise UN SEUL tournoi (une categorie d'un tour) a l'etat "avant
// tirage des poules" : supprime ses poules, son tableau final (Haut/Bas) et
// ses resultats de points, mais conserve tout le reste — joueurs,
// inscriptions, presences/emargement compris. Demande de l'organisateur :
// pouvoir retester le tirage d'une seule categorie (regenerer, ajuster) sans
// devoir vider toute la base des joueurs et re-emarger tout le monde a
// chaque essai.
const reinitialiserTournoi = db.transaction((tournoiId) => {
  db.prepare('DELETE FROM tableaux WHERE tournoi_id = ?').run(tournoiId); // cascade : positions_tableau, matchs_tableau
  db.prepare('DELETE FROM poules WHERE tournoi_id = ?').run(tournoiId); // cascade : poule_joueurs, matchs_poule, affectations_table
  db.prepare('DELETE FROM resultats_points WHERE tournoi_id = ?').run(tournoiId);
  db.prepare("UPDATE tournois SET statut = 'preparation', tirage_initial_json = NULL WHERE id = ?").run(tournoiId);
});

module.exports = { viderDonneesSaufClubsEtTournois, reinitialiserTournoi };

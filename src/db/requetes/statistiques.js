// ============================================================================
// Requetes SQL - Statistiques agregees pour le tableau de bord (accueil)
// ============================================================================

const db = require('../connexion');

function compterJoueurs() {
  return db.prepare('SELECT COUNT(*) AS total FROM joueurs').get().total;
}

function compterClubs() {
  return db.prepare('SELECT COUNT(*) AS total FROM clubs').get().total;
}

function compterSaisons() {
  return db.prepare('SELECT COUNT(*) AS total FROM saisons').get().total;
}

function compterCompetitions() {
  return db.prepare('SELECT COUNT(*) AS total FROM competitions').get().total;
}

// Inscrits + presents par tournoi (phase x categorie) d'une competition, en
// une seule requete groupee (evite le N+1 sur le tableau de bord). Les
// inscriptions sont au niveau competition+categorie (pas phase) : nb_inscrits
// est donc naturellement identique entre le 1er et le 2nd tour d'une meme
// categorie (report automatique), alors que nb_presents varie reellement
// selon l'emargement propre a chaque tour.
function statsInscriptionsParTournoi(competitionId) {
  return db
    .prepare(
      `SELECT t.id AS tournoi_id, t.statut,
              p.nom AS phase_nom, p.ordre AS phase_ordre,
              c.id AS categorie_id, c.nom AS categorie_nom, c.ordre AS categorie_ordre,
              COUNT(DISTINCT i.joueur_id) AS nb_inscrits,
              COUNT(DISTINCT CASE WHEN pr.present = 1 THEN pr.joueur_id END) AS nb_presents,
              COUNT(DISTINCT po.id) AS nb_poules
       FROM tournois t
       JOIN phases p ON p.id = t.phase_id
       JOIN categories c ON c.id = t.categorie_id
       LEFT JOIN inscriptions i ON i.competition_id = p.competition_id AND i.categorie_id = t.categorie_id
       LEFT JOIN presences pr ON pr.tournoi_id = t.id AND pr.joueur_id = i.joueur_id
       LEFT JOIN poules po ON po.tournoi_id = t.id
       WHERE p.competition_id = ?
       GROUP BY t.id
       ORDER BY c.ordre, p.ordre`
    )
    .all(competitionId);
}

module.exports = {
  compterJoueurs,
  compterClubs,
  compterSaisons,
  compterCompetitions,
  statsInscriptionsParTournoi,
};

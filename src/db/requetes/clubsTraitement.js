// ============================================================================
// Requetes SQL - Suivi "joueurs saisis" par club et par compétition (cf.
// vue Clubs) — coché manuellement par l'organisateur, indépendant du dépôt
// d'un engagement (cf. engagementsClubs.js).
// ============================================================================

const db = require('../connexion');

function listerTraitementsParCompetition(competitionId) {
  return db.prepare('SELECT club_id, traite FROM clubs_traitement WHERE competition_id = ?').all(competitionId);
}

function definirTraitement(clubId, competitionId, traite) {
  db.prepare(
    `INSERT INTO clubs_traitement (club_id, competition_id, traite)
     VALUES (?, ?, ?)
     ON CONFLICT (club_id, competition_id) DO UPDATE SET traite = excluded.traite`
  ).run(clubId, competitionId, traite ? 1 : 0);
}

module.exports = {
  listerTraitementsParCompetition,
  definirTraitement,
};

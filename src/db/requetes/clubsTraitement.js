// ============================================================================
// Requetes SQL - Suivi "joueurs saisis" par club et par compétition (cf.
// vue Clubs) — coché manuellement par l'organisateur, indépendant du dépôt
// d'un engagement (cf. engagementsClubs.js).
// ============================================================================

const db = require('../connexion');

function listerTraitementsParCompetition(competitionId) {
  return db.prepare('SELECT club_id, traite FROM clubs_traitement WHERE competition_id = ?').all(competitionId);
}

// Nombre de clubs concernés par cette compétition (au moins une inscription,
// même définition que clubsDb.listerClubsAvecInscriptionCompetition) et
// encore marqués "à traiter" — pour le tableau de bord.
function compterClubsATraiter(competitionId) {
  return db
    .prepare(
      `SELECT COUNT(DISTINCT cl.id) AS n
       FROM clubs cl
       JOIN joueurs j ON j.club_id = cl.id
       JOIN inscriptions i ON i.joueur_id = j.id
       LEFT JOIN clubs_traitement ct ON ct.club_id = cl.id AND ct.competition_id = i.competition_id
       WHERE i.competition_id = ?
         AND COALESCE(ct.traite, 0) = 0`
    )
    .get(competitionId).n;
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
  compterClubsATraiter,
  definirTraitement,
};

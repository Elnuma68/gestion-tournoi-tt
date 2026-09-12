// ============================================================================
// Requetes SQL - Suivi "joueurs saisis" par club et par TOUR (phase, cf.
// vue Clubs) — coché manuellement par l'organisateur, indépendant du dépôt
// d'un engagement (cf. engagementsClubs.js). Propre a chaque tour (comme
// les engagements) : un club redevient "a traiter" a chaque nouveau tour.
// ============================================================================

const db = require('../connexion');

function listerTraitementsParPhase(phaseId) {
  return db.prepare('SELECT club_id, traite FROM clubs_traitement WHERE phase_id = ?').all(phaseId);
}

// Nombre de clubs concernés par cette compétition (au moins une inscription,
// même définition que clubsDb.listerClubsAvecInscriptionCompetition — les
// inscriptions ne sont pas scopées par tour) et encore marqués "à traiter"
// POUR CE TOUR précis — pour le tableau de bord.
function compterClubsATraiter(phaseId, competitionId) {
  return db
    .prepare(
      `SELECT COUNT(DISTINCT cl.id) AS n
       FROM clubs cl
       JOIN joueurs j ON j.club_id = cl.id
       JOIN inscriptions i ON i.joueur_id = j.id
       LEFT JOIN clubs_traitement ct ON ct.club_id = cl.id AND ct.phase_id = ?
       WHERE i.competition_id = ?
         AND COALESCE(ct.traite, 0) = 0`
    )
    .get(phaseId, competitionId).n;
}

function definirTraitement(clubId, phaseId, traite) {
  db.prepare(
    `INSERT INTO clubs_traitement (club_id, phase_id, traite)
     VALUES (?, ?, ?)
     ON CONFLICT (club_id, phase_id) DO UPDATE SET traite = excluded.traite`
  ).run(clubId, phaseId, traite ? 1 : 0);
}

module.exports = {
  listerTraitementsParPhase,
  compterClubsATraiter,
  definirTraitement,
};

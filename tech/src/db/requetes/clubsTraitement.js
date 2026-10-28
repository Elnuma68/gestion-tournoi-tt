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

// Nombre de clubs concernés par ce TOUR précis (au moins une inscription à
// cette phase) et encore marqués "à traiter" POUR CE TOUR — pour le tableau
// de bord.
function compterClubsATraiter(phaseId) {
  return db
    .prepare(
      `SELECT COUNT(DISTINCT cl.id) AS n
       FROM clubs cl
       JOIN joueurs j ON j.club_id = cl.id
       JOIN inscriptions i ON i.joueur_id = j.id
       LEFT JOIN clubs_traitement ct ON ct.club_id = cl.id AND ct.phase_id = ?
       WHERE i.phase_id = ?
         AND COALESCE(ct.traite, 0) = 0`
    )
    .get(phaseId, phaseId).n;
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

// ============================================================================
// Requetes SQL - Points obtenus par les joueurs pour un tournoi (phase+categorie)
// ============================================================================

const db = require('../connexion');

function viderTournoi(tournoiId) {
  db.prepare('DELETE FROM resultats_points WHERE tournoi_id = ?').run(tournoiId);
}

const insererPoint = db.prepare(
  `INSERT INTO resultats_points (tournoi_id, joueur_id, rang, points, present)
   VALUES (?, ?, ?, ?, ?)`
);

// Remplace entierement les points d'un tournoi (recalcul complet, plus simple
// et plus sur qu'une mise a jour incrementale).
function enregistrerPoints(tournoiId, entrees) {
  const transaction = db.transaction(() => {
    viderTournoi(tournoiId);
    entrees.forEach((e) => {
      insererPoint.run(tournoiId, e.joueurId, e.rang, e.points, e.present ? 1 : 0);
    });
  });
  transaction();
}

function listerParTournoi(tournoiId) {
  return db
    .prepare(
      `SELECT rp.*, j.nom, j.prenom, j.sexe, j.classement, cl.nom AS club_nom
       FROM resultats_points rp
       JOIN joueurs j ON j.id = rp.joueur_id
       LEFT JOIN clubs cl ON cl.id = j.club_id
       WHERE rp.tournoi_id = ?
       ORDER BY (rp.rang IS NULL), rp.rang`
    )
    .all(tournoiId);
}

module.exports = {
  viderTournoi,
  enregistrerPoints,
  listerParTournoi,
};

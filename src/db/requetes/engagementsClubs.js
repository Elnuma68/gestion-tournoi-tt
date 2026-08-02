// ============================================================================
// Requetes SQL - Documents d'engagement deposes par club et par tour
// ============================================================================

const db = require('../connexion');

function obtenirEngagement(clubId, phaseId) {
  return db.prepare('SELECT * FROM engagements_clubs WHERE club_id = ? AND phase_id = ?').get(clubId, phaseId);
}

// Upsert : redeposer un fichier pour un club/tour deja pourvu remplace la
// ligne existante (pas d'historique de versions, cf. schema.sql).
function enregistrerEngagement({ clubId, phaseId, nomFichierOriginal, nomFichierStocke, typeMime, tailleOctets }) {
  db.prepare(
    `INSERT INTO engagements_clubs (club_id, phase_id, nom_fichier_original, nom_fichier_stocke, type_mime, taille_octets, date_depot)
     VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT (club_id, phase_id) DO UPDATE SET
       nom_fichier_original = excluded.nom_fichier_original,
       nom_fichier_stocke = excluded.nom_fichier_stocke,
       type_mime = excluded.type_mime,
       taille_octets = excluded.taille_octets,
       date_depot = excluded.date_depot`
  ).run(clubId, phaseId, nomFichierOriginal, nomFichierStocke, typeMime || null, tailleOctets || null);
}

function supprimerEngagement(clubId, phaseId) {
  db.prepare('DELETE FROM engagements_clubs WHERE club_id = ? AND phase_id = ?').run(clubId, phaseId);
}

function listerEngagementsParPhase(phaseId) {
  return db.prepare('SELECT * FROM engagements_clubs WHERE phase_id = ?').all(phaseId);
}

module.exports = {
  obtenirEngagement,
  enregistrerEngagement,
  supprimerEngagement,
  listerEngagementsParPhase,
};

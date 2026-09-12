// ============================================================================
// Requetes SQL - Tables de jeu rendues indisponibles (cf. schema.sql), par
// tour (phase_id).
// ============================================================================

const db = require('../connexion');

function listerIndisponibilitesParPhase(phaseId) {
  return db.prepare('SELECT * FROM tables_indisponibles WHERE phase_id = ?').all(phaseId);
}

// Idempotent : ecrase le motif d'une indisponibilite deja active pour cette
// table SANS toucher a `depuis` (ON CONFLICT DO UPDATE), le chrono affiche
// doit rester celui de la 1ere declaration d'indisponibilite.
function marquerIndisponible(phaseId, numeroTable, motif) {
  db.prepare(
    `INSERT INTO tables_indisponibles (phase_id, numero_table, motif)
     VALUES (?, ?, ?)
     ON CONFLICT (phase_id, numero_table) DO UPDATE SET motif = excluded.motif`
  ).run(phaseId, numeroTable, motif || null);
}

function remettreEnService(phaseId, numeroTable) {
  db.prepare('DELETE FROM tables_indisponibles WHERE phase_id = ? AND numero_table = ?').run(phaseId, numeroTable);
}

module.exports = {
  listerIndisponibilitesParPhase,
  marquerIndisponible,
  remettreEnService,
};

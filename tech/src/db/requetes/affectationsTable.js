// ============================================================================
// Requetes SQL - Attribution des poules aux tables de jeu (1 a 16)
// Partagees entre toutes les categories jouees le meme tour (phase).
// ============================================================================

const db = require('../connexion');

function listerAffectationsParPhase(phaseId) {
  return db
    .prepare(
      `SELECT at.*, p.numero AS poule_numero, t.id AS tournoi_id, c.nom AS categorie_nom, c.type AS categorie_type,
              (SELECT COUNT(*) FROM poule_joueurs pj WHERE pj.poule_id = p.id) AS taille_poule
       FROM affectations_table at
       JOIN poules p ON p.id = at.poule_id
       JOIN tournois t ON t.id = at.tournoi_id
       JOIN categories c ON c.id = t.categorie_id
       WHERE t.phase_id = ?
       ORDER BY at.numero_table`
    )
    .all(phaseId);
}

// Affectations d'UN tournoi (categorie) donne — utilise par la page
// resultats de poule pour afficher/gerer les tables directement depuis
// chaque carte de poule, sans passer par le menu Tables global.
function listerAffectationsParTournoi(tournoiId) {
  return db
    .prepare(
      `SELECT at.*, p.numero AS poule_numero,
              (SELECT COUNT(*) FROM poule_joueurs pj WHERE pj.poule_id = p.id) AS taille_poule
       FROM affectations_table at
       JOIN poules p ON p.id = at.poule_id
       WHERE at.tournoi_id = ?
       ORDER BY at.numero_table`
    )
    .all(tournoiId);
}

// Poules de la phase (toutes categories) qui n'ont encore aucune table assignee.
function listerPoulesNonAffecteesPhase(phaseId) {
  return db
    .prepare(
      `SELECT p.id, p.numero, p.valide, t.id AS tournoi_id, c.nom AS categorie_nom, c.type AS categorie_type,
              (SELECT COUNT(*) FROM poule_joueurs pj WHERE pj.poule_id = p.id) AS taille_poule
       FROM poules p
       JOIN tournois t ON t.id = p.tournoi_id
       JOIN categories c ON c.id = t.categorie_id
       WHERE t.phase_id = ?
         AND NOT EXISTS (SELECT 1 FROM affectations_table at WHERE at.poule_id = p.id)
       ORDER BY c.ordre, p.numero`
    )
    .all(phaseId);
}

function assignerTable(tournoiId, pouleId, numeroTable) {
  // assigne_le explicite (pas seulement le DEFAULT de schema.sql) : une base
  // deja existante avant l'ajout de cette colonne l'a recue par ALTER TABLE
  // SANS DEFAULT (SQLite l'interdit pour un DEFAULT non constant) — seul un
  // schema.sql tout neuf beneficie du DEFAULT a la creation.
  db.prepare(
    "INSERT OR IGNORE INTO affectations_table (tournoi_id, poule_id, numero_table, assigne_le) VALUES (?, ?, ?, datetime('now'))"
  ).run(tournoiId, pouleId, numeroTable);
}

function retirerAffectation(id) {
  db.prepare('DELETE FROM affectations_table WHERE id = ?').run(id);
}

// Libere TOUTES les tables d'une poule d'un coup (poule terminee : plus
// besoin de table, cf. routes/poules.js POST /:tournoiId/classement) — meme
// principe que matchsTableauDb.enregistrerScoreMatch qui remet numero_table
// a NULL des qu'un score est saisi. Sans effet si la poule n'avait aucune
// table.
function retirerAffectationsPoule(pouleId) {
  db.prepare('DELETE FROM affectations_table WHERE poule_id = ?').run(pouleId);
}

// Libere TOUTES les tables occupees par des poules d'un groupe (adultes/
// jeunes) d'une phase d'un coup (bouton "Libérer toutes les tables", menu
// Tables) — les poules elles-memes ne sont pas touchees, seule leur
// attribution de table est retiree (elles reapparaissent en "attente").
function retirerAffectationsParPhaseEtGroupe(phaseId, typeGroupe) {
  db.prepare(
    `DELETE FROM affectations_table
     WHERE id IN (
       SELECT at.id FROM affectations_table at
       JOIN tournois t ON t.id = at.tournoi_id
       JOIN categories c ON c.id = t.categorie_id
       WHERE t.phase_id = ? AND c.type = ?
     )`
  ).run(phaseId, typeGroupe);
}

module.exports = {
  listerAffectationsParPhase,
  listerAffectationsParTournoi,
  listerPoulesNonAffecteesPhase,
  assignerTable,
  retirerAffectation,
  retirerAffectationsPoule,
  retirerAffectationsParPhaseEtGroupe,
};

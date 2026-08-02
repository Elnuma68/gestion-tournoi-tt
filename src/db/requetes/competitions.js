// ============================================================================
// Requetes SQL - Competitions (ex. "Individuels departementaux")
// ============================================================================

const db = require('../connexion');

function listerCompetitions() {
  return db
    .prepare(
      `SELECT co.*, s.libelle AS saison_libelle
       FROM competitions co
       LEFT JOIN saisons s ON s.id = co.saison_id
       ORDER BY co.id DESC`
    )
    .all();
}

function obtenirCompetition(id) {
  return db.prepare('SELECT * FROM competitions WHERE id = ?').get(id);
}

function creerCompetition({ nom, saisonId }) {
  const resultat = db
    .prepare('INSERT INTO competitions (nom, saison_id) VALUES (?, ?)')
    .run(nom, saisonId || null);
  return resultat.lastInsertRowid;
}

function modifierCompetition(id, { nom }) {
  db.prepare('UPDATE competitions SET nom = ? WHERE id = ?').run(nom, id);
}

function supprimerCompetition(id) {
  db.prepare('DELETE FROM competitions WHERE id = ?').run(id);
}

module.exports = {
  listerCompetitions,
  obtenirCompetition,
  creerCompetition,
  modifierCompetition,
  supprimerCompetition,
};

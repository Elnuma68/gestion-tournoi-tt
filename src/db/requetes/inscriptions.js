// ============================================================================
// Requetes SQL - Inscriptions d'un joueur a une categorie d'une competition
// ============================================================================

const db = require('../connexion');

// Retourne { id, cree } : `cree` vaut false si l'inscription existait deja
// (INSERT OR IGNORE) — utilise par l'inscription en masse pour compter
// precisement le nombre de NOUVELLES inscriptions creees.
function inscrireJoueur({ competitionId, categorieId, joueurId }) {
  const resultat = db
    .prepare(
      `INSERT OR IGNORE INTO inscriptions (competition_id, categorie_id, joueur_id)
       VALUES (?, ?, ?)`
    )
    .run(competitionId, categorieId, joueurId);
  return { id: resultat.lastInsertRowid, cree: resultat.changes > 0 };
}

function desinscrireJoueur(inscriptionId) {
  db.prepare('DELETE FROM inscriptions WHERE id = ?').run(inscriptionId);
}

function listerInscriptionsCategorie(competitionId, categorieId) {
  return db
    .prepare('SELECT * FROM inscriptions WHERE competition_id = ? AND categorie_id = ?')
    .all(competitionId, categorieId);
}

function compterInscritsCategorie(competitionId, categorieId) {
  return db
    .prepare('SELECT COUNT(*) AS total FROM inscriptions WHERE competition_id = ? AND categorie_id = ?')
    .get(competitionId, categorieId).total;
}

// Toutes les inscriptions d'une competition (toutes categories confondues),
// avec le code/nom de categorie — utilise pour afficher, dans la base des
// joueurs, dans quelle(s) categorie(s) chaque joueur est deja inscrit.
function listerInscriptionsParCompetition(competitionId) {
  return db
    .prepare(
      `SELECT i.id AS inscription_id, i.joueur_id, i.categorie_id, c.code AS categorie_code, c.nom AS categorie_nom, c.type AS categorie_type
       FROM inscriptions i
       JOIN categories c ON c.id = i.categorie_id
       WHERE i.competition_id = ?`
    )
    .all(competitionId);
}

module.exports = {
  inscrireJoueur,
  desinscrireJoueur,
  listerInscriptionsCategorie,
  compterInscritsCategorie,
  listerInscriptionsParCompetition,
};

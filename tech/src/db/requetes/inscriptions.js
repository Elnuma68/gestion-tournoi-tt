// ============================================================================
// Requetes SQL - Inscriptions d'un joueur a une categorie d'un TOUR precis
// (phase_id) — jamais reportee automatiquement sur l'autre tour, cf.
// schema.sql.
// ============================================================================

const db = require('../connexion');

// Retourne { id, cree } : `cree` vaut false si l'inscription existait deja
// (INSERT OR IGNORE) — utilise par l'inscription en masse pour compter
// precisement le nombre de NOUVELLES inscriptions creees.
function inscrireJoueur({ competitionId, phaseId, categorieId, joueurId }) {
  const resultat = db
    .prepare(
      `INSERT OR IGNORE INTO inscriptions (competition_id, phase_id, categorie_id, joueur_id)
       VALUES (?, ?, ?, ?)`
    )
    .run(competitionId, phaseId, categorieId, joueurId);
  return { id: resultat.lastInsertRowid, cree: resultat.changes > 0 };
}

function obtenirInscription(id) {
  return db.prepare('SELECT id AS inscription_id, joueur_id, phase_id, categorie_id FROM inscriptions WHERE id = ?').get(id);
}

function desinscrireJoueur(inscriptionId) {
  db.prepare('DELETE FROM inscriptions WHERE id = ?').run(inscriptionId);
}

// Vrai si ce joueur a deja un match enregistre (poule OU tableau final) dans
// ce tournoi precis — garde-fou avant une desinscription automatique (import,
// desinscription en masse) : le classement/resultats se calculent a partir
// des inscriptions (cf. presencesDb.listerPresencesTournoi, qui part de
// `inscriptions`), desinscrire quelqu'un qui a deja reellement joue le
// ferait donc disparaitre a tort de ses propres resultats.
function joueurADejaJoueDansTournoi(joueurId, tournoiId) {
  const enPoule = db
    .prepare(
      `SELECT 1 FROM matchs_poule mp JOIN poules p ON p.id = mp.poule_id
       WHERE p.tournoi_id = ? AND (mp.joueur1_id = ? OR mp.joueur2_id = ?) LIMIT 1`
    )
    .get(tournoiId, joueurId, joueurId);
  if (enPoule) return true;
  const enTableau = db
    .prepare(
      `SELECT 1 FROM matchs_tableau mt JOIN tableaux t ON t.id = mt.tableau_id
       WHERE t.tournoi_id = ? AND (mt.joueur1_id = ? OR mt.joueur2_id = ?) LIMIT 1`
    )
    .get(tournoiId, joueurId, joueurId);
  return Boolean(enTableau);
}

// Toutes les inscriptions d'un TOUR (toutes categories confondues), avec le
// code/nom de categorie — utilise pour afficher, dans la base des joueurs,
// dans quelle(s) categorie(s) chaque joueur est deja inscrit POUR CE TOUR.
function listerInscriptionsParPhase(phaseId) {
  return db
    .prepare(
      `SELECT i.id AS inscription_id, i.joueur_id, i.categorie_id, c.code AS categorie_code, c.nom AS categorie_nom, c.type AS categorie_type
       FROM inscriptions i
       JOIN categories c ON c.id = i.categorie_id
       WHERE i.phase_id = ?`
    )
    .all(phaseId);
}

module.exports = {
  inscrireJoueur,
  obtenirInscription,
  desinscrireJoueur,
  listerInscriptionsParPhase,
  joueurADejaJoueDansTournoi,
};

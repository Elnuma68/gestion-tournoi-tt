// ============================================================================
// Requetes SQL - Phases (tours) d'une competition (1er tour, 2nd tour lie)
// ============================================================================

const db = require('../connexion');

const SELECT_DETAILLE = `
  SELECT p.*, co.nom AS competition_nom, co.saison_id
  FROM phases p
  JOIN competitions co ON co.id = p.competition_id
`;

function listerPhasesParCompetition(competitionId) {
  return db
    .prepare('SELECT * FROM phases WHERE competition_id = ? ORDER BY ordre, id')
    .all(competitionId);
}

function obtenirPhase(id) {
  return db.prepare('SELECT * FROM phases WHERE id = ?').get(id);
}

// Variante avec nom de competition + saison jointe — utilisee par la phase
// "active" (cookie phaseActifId), qui remplace desormais le tournoi actif :
// l'organisateur choisit un TOUR entier (1er/2nd), pas une categorie precise,
// puisque les ecrans (emargement/poules/tableaux) affichent maintenant
// toutes les categories d'un meme groupe (adultes ou jeunes) simultanement.
function obtenirPhaseDetaillee(id) {
  return db.prepare(`${SELECT_DETAILLE} WHERE p.id = ?`).get(id);
}

function listerToutesPhasesDetaillees() {
  return db.prepare(`${SELECT_DETAILLE} ORDER BY co.nom, p.ordre`).all();
}

// La phase dont phase_precedente_id pointe vers celle-ci (ex. depuis le 1er
// tour, retrouve le 2nd tour) — utilise pour le report des inscriptions.
function obtenirPhaseSuivante(phaseId) {
  return db.prepare('SELECT * FROM phases WHERE phase_precedente_id = ?').get(phaseId);
}

function creerPhase({ competitionId, nom, ordre, phasePrecedenteId, date, dateJeunes, lieu, nombreTables }) {
  const resultat = db
    .prepare(
      `INSERT INTO phases (competition_id, nom, ordre, phase_precedente_id, date, date_jeunes, lieu, nombre_tables)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(competitionId, nom, ordre || 0, phasePrecedenteId || null, date || null, dateJeunes || null, lieu || null, nombreTables || 16);
  return resultat.lastInsertRowid;
}

function modifierNombreTablesPhase(id, nombreTables) {
  db.prepare('UPDATE phases SET nombre_tables = ? WHERE id = ?').run(nombreTables, id);
}

function supprimerPhase(id) {
  db.prepare('DELETE FROM phases WHERE id = ?').run(id);
}

// Remonte la chaine des phases precedentes (2nd tour -> 1er tour -> null...)
function listerChainePhasesPrecedentes(phaseId) {
  const chaine = [];
  let phaseCourante = obtenirPhase(phaseId);
  while (phaseCourante && phaseCourante.phase_precedente_id) {
    phaseCourante = obtenirPhase(phaseCourante.phase_precedente_id);
    if (phaseCourante) chaine.push(phaseCourante);
  }
  return chaine;
}

module.exports = {
  listerPhasesParCompetition,
  obtenirPhase,
  obtenirPhaseDetaillee,
  listerToutesPhasesDetaillees,
  obtenirPhaseSuivante,
  creerPhase,
  modifierNombreTablesPhase,
  supprimerPhase,
  listerChainePhasesPrecedentes,
};

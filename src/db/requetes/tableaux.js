// ============================================================================
// Requetes SQL - Tableaux finaux (Haut/Bas) et positions de depart
// ============================================================================

const db = require('../connexion');

function listerTableauxParTournoi(tournoiId) {
  return db.prepare('SELECT * FROM tableaux WHERE tournoi_id = ?').all(tournoiId);
}

function obtenirTableau(tournoiId, typeBracket) {
  return db.prepare('SELECT * FROM tableaux WHERE tournoi_id = ? AND type_bracket = ?').get(tournoiId, typeBracket);
}

function obtenirTableauParId(id) {
  return db.prepare('SELECT * FROM tableaux WHERE id = ?').get(id);
}

function creerTableau(tournoiId, typeBracket, taille) {
  db.prepare('DELETE FROM tableaux WHERE tournoi_id = ? AND type_bracket = ?').run(tournoiId, typeBracket); // supprime un eventuel tableau precedent (cascade)
  const resultat = db
    .prepare('INSERT INTO tableaux (tournoi_id, type_bracket, taille) VALUES (?, ?, ?)')
    .run(tournoiId, typeBracket, taille);
  return resultat.lastInsertRowid;
}

const insererPosition = db.prepare(
  `INSERT INTO positions_tableau (tableau_id, slot, joueur_id, origine_poule_id, origine_rang)
   VALUES (?, ?, ?, ?, ?)`
);

function enregistrerPositions(tableauId, positions) {
  // positions : Array<{ slot, joueurId|null, originePouleId|null, origineRang|null }>
  const transaction = db.transaction(() => {
    positions.forEach((p) => {
      insererPosition.run(tableauId, p.slot, p.joueurId || null, p.originePouleId || null, p.origineRang || null);
    });
  });
  transaction();
}

function listerPositions(tableauId) {
  return db
    .prepare(
      `SELECT pt.*, j.nom, j.prenom, j.sexe, j.classement, j.club_id
       FROM positions_tableau pt
       LEFT JOIN joueurs j ON j.id = pt.joueur_id
       WHERE pt.tableau_id = ?
       ORDER BY pt.slot`
    )
    .all(tableauId);
}

// Un joueur a-t-il deja dispute au moins un match du tableau final de ce
// tournoi (Haut ou Bas, y compris un avant-tour) ? Utilise pour verrouiller
// la saisie du classement de poule des la premiere elimination jouee (cf.
// routes/poules.js) — au-dela, corriger une poule invaliderait un tableau
// deja entame.
function tournoiAUneEliminationJouee(tournoiId) {
  const ligne = db
    .prepare(
      `SELECT COUNT(*) AS n
       FROM matchs_tableau m
       JOIN tableaux t ON t.id = m.tableau_id
       WHERE t.tournoi_id = ? AND m.score1 IS NOT NULL`
    )
    .get(tournoiId);
  return ligne.n > 0;
}

// Retrouve dans quel tableau (Haut/Bas) un joueur occupe une place de depart,
// pour un tournoi donne — utilise par la recherche rapide de joueur
// (cf. rechercheJoueurService) pour indiquer "en tableau Haut/Bas". Cherche
// aussi parmi les avant-tours (tour 0) : un qualifie qui doit d'abord
// disputer un avant-tour n'a pas encore de slot fixe dans positions_tableau
// (il n'est reference que dans matchs_tableau tant que l'avant-tour n'est
// pas tranche), donc absent de la 1ere requete sans ce repli.
function trouverPositionJoueurTournoi(tournoiId, joueurId) {
  const direct = db
    .prepare(
      `SELECT t.type_bracket, pt.slot
       FROM positions_tableau pt
       JOIN tableaux t ON t.id = pt.tableau_id
       WHERE t.tournoi_id = ? AND pt.joueur_id = ?`
    )
    .get(tournoiId, joueurId);
  if (direct) return direct;

  return db
    .prepare(
      `SELECT t.type_bracket, NULL AS slot
       FROM matchs_tableau m
       JOIN tableaux t ON t.id = m.tableau_id
       WHERE t.tournoi_id = ? AND m.tour = 0 AND (m.joueur1_id = ? OR m.joueur2_id = ?)`
    )
    .get(tournoiId, joueurId, joueurId);
}

module.exports = {
  listerTableauxParTournoi,
  obtenirTableau,
  obtenirTableauParId,
  creerTableau,
  enregistrerPositions,
  listerPositions,
  tournoiAUneEliminationJouee,
  trouverPositionJoueurTournoi,
};

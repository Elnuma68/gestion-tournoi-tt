// ============================================================================
// Requetes SQL - Tableaux finaux (Haut/Bas) et positions de depart
// ============================================================================

const db = require('../connexion');

function obtenirTableau(tournoiId, typeBracket) {
  return db.prepare('SELECT * FROM tableaux WHERE tournoi_id = ? AND type_bracket = ?').get(tournoiId, typeBracket);
}

function creerTableau(tournoiId, typeBracket, taille) {
  db.prepare('DELETE FROM tableaux WHERE tournoi_id = ? AND type_bracket = ?').run(tournoiId, typeBracket); // supprime un eventuel tableau precedent (cascade)
  const resultat = db
    .prepare('INSERT INTO tableaux (tournoi_id, type_bracket, taille) VALUES (?, ?, ?)')
    .run(tournoiId, typeBracket, taille);
  return resultat.lastInsertRowid;
}

const insererPosition = db.prepare(
  `INSERT INTO positions_tableau (tableau_id, slot, joueur_id, origine_poule_id, origine_rang, en_attente)
   VALUES (?, ?, ?, ?, ?, ?)`
);

function enregistrerPositions(tableauId, positions) {
  // positions : Array<{ slot, joueurId|null, originePouleId|null, origineRang|null, enAttente? }>
  const transaction = db.transaction(() => {
    positions.forEach((p) => {
      insererPosition.run(tableauId, p.slot, p.joueurId || null, p.originePouleId || null, p.origineRang || null, p.enAttente ? 1 : 0);
    });
  });
  transaction();
}

// Complete UNIQUEMENT les positions encore en attente (cf. schema.sql) avec
// un resultat de poule desormais connu — jamais les positions deja
// resolues (qu'il s'agisse d'un vrai qualifie ou d'un exempt confirme),
// meme si le calcul reproduit exactement la meme valeur : c'est cette
// garde qui rend sortieService.completerTableauxHautBas sans risque a
// rappeler autant de fois que necessaire (une fois par poule qui termine),
// y compris pendant qu'un autre match du meme tableau est deja en cours de
// jeu ailleurs.
function completerPositions(tableauId, positions) {
  // positions : meme format que enregistrerPositions (cf.
  // sortieService.positionsAPersister) — Array<{ slot, joueurId|null,
  // originePouleId|null, origineRang|null, enAttente }>.
  const majPosition = db.prepare(
    `UPDATE positions_tableau
     SET joueur_id = ?, origine_poule_id = ?, origine_rang = ?, en_attente = 0
     WHERE tableau_id = ? AND slot = ? AND en_attente = 1`
  );
  const transaction = db.transaction(() => {
    positions.forEach((p) => {
      if (p.enAttente) return; // toujours pas connu : rien a completer
      majPosition.run(p.joueurId || null, p.originePouleId || null, p.origineRang || null, tableauId, p.slot);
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

// Le tableau final (Haut et/ou Bas) a-t-il deja ete genere pour ce tournoi,
// meme si aucun match n'a encore ete joue ? Plus large que
// tournoiAUneEliminationJouee ci-dessus (qui ne bloque qu'une fois un match
// REELLEMENT joue) : sert a avertir (pas a bloquer, cf. routes/poules.js)
// des qu'un changement de classement de poule risquerait de desynchroniser
// un tableau deja construit a partir de l'ancien classement, meme si ce
// tableau n'a pas encore ete entame.
function tournoiATableauGenere(tournoiId) {
  const ligne = db.prepare('SELECT COUNT(*) AS n FROM tableaux WHERE tournoi_id = ?').get(tournoiId);
  return ligne.n > 0;
}

// Cette poule a-t-elle deja fourni au moins un qualifie RESOLU (en_attente=0,
// cf. schema.sql) a une position du tableau final de ce tournoi ? Distinct
// de "cette poule est actuellement complete" (cf. classementPouleService) :
// apres un "Annuler ce classement" (poule_joueurs.rang remis a NULL), la
// poule redevient incomplete mais le tableau garde encore l'ANCIEN qualifie
// qu'elle avait fourni — un reclassement doit alors passer par la
// regeneration complete (cf. routes/poules.js POST /:tournoiId/classement),
// jamais par la simple completion incrementale (qui ignorerait une position
// deja resolue, cf. completerPositions). Ne couvre pas les avant-tours (rares,
// et sans colonne origine_poule_id sur matchs_tableau) : limitation connue,
// acceptee pour ce cas marginal.
function pouleDejaResolueDansTableau(tournoiId, pouleId) {
  const ligne = db
    .prepare(
      `SELECT COUNT(*) AS n
       FROM positions_tableau pt
       JOIN tableaux t ON t.id = pt.tableau_id
       WHERE t.tournoi_id = ? AND pt.origine_poule_id = ? AND pt.en_attente = 0`
    )
    .get(tournoiId, pouleId);
  return ligne.n > 0;
}

module.exports = {
  obtenirTableau,
  creerTableau,
  enregistrerPositions,
  completerPositions,
  listerPositions,
  pouleDejaResolueDansTableau,
  tournoiAUneEliminationJouee,
  tournoiATableauGenere,
};

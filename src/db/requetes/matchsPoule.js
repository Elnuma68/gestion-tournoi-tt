// ============================================================================
// Requetes SQL - Matchs de poule (phase de groupes, tous contre tous)
// ============================================================================

const db = require('../connexion');

const insererMatch = db.prepare(
  'INSERT INTO matchs_poule (poule_id, joueur1_id, joueur2_id) VALUES (?, ?, ?)'
);

// Ordre officiel des rencontres d'une poule (numeros de POSITION 1..N,
// 1-indexes), tel que defini par la feuille de match de la federation
// (cf. template/feuille_de_match_poules.pdf) — PAS un simple double-boucle
// naive (1v2, 1v3, 1v4...) : cet ordre groupe les rencontres par paires
// n'impliquant jamais deux fois le meme joueur consecutivement (1v4+2v3,
// puis 1v3+2v4, puis 1v2+3v4), pour equilibrer le repos entre les matchs. Le
// PREMIER match d'une poule de 4 est donc TOUJOURS entre les positions 1 et
// 4 (cf. tirageService.placerConflitsClubEnPremier, qui y place les deux
// joueurs du meme club quand le conflit est inevitable). Pour une poule de
// 3, il n'existe pas d'equivalent officiel documente : ordre naturel simple
// (1v2 en premier).
const ORDRE_RENCONTRES_4 = [[1, 4], [2, 3], [1, 3], [2, 4], [1, 2], [3, 4]];
const ORDRE_RENCONTRES_3 = [[1, 2], [1, 3], [2, 3]];

function ordreRencontres(nombreJoueurs) {
  if (nombreJoueurs === 4) return ORDRE_RENCONTRES_4;
  if (nombreJoueurs === 3) return ORDRE_RENCONTRES_3;
  // Repli pour une taille hors norme club (ne devrait pas arriver en
  // pratique, la validation impose 3 ou 4) : toutes les paires dans l'ordre
  // naturel.
  const paires = [];
  for (let i = 1; i <= nombreJoueurs; i += 1) {
    for (let j = i + 1; j <= nombreJoueurs; j += 1) paires.push([i, j]);
  }
  return paires;
}

// Genere tous les matchs "tous contre tous" d'une poule a partir de la liste
// ordonnee (par position) des identifiants de joueurs, dans l'ordre officiel
// des rencontres ci-dessus.
function genererMatchsPoule(pouleId, joueurIds) {
  const transaction = db.transaction(() => {
    ordreRencontres(joueurIds.length).forEach(([positionA, positionB]) => {
      const joueur1Id = joueurIds[positionA - 1];
      const joueur2Id = joueurIds[positionB - 1];
      if (joueur1Id === undefined || joueur2Id === undefined) return;
      insererMatch.run(pouleId, joueur1Id, joueur2Id);
    });
  });
  transaction();
}

function listerMatchsPoule(pouleId) {
  return db
    .prepare(
      `SELECT m.*, j1.nom AS joueur1_nom, j1.prenom AS joueur1_prenom,
              j2.nom AS joueur2_nom, j2.prenom AS joueur2_prenom
       FROM matchs_poule m
       JOIN joueurs j1 ON j1.id = m.joueur1_id
       JOIN joueurs j2 ON j2.id = m.joueur2_id
       WHERE m.poule_id = ?
       ORDER BY m.id`
    )
    .all(pouleId);
}

module.exports = {
  genererMatchsPoule,
  listerMatchsPoule,
};

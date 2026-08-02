// ============================================================================
// Migration - Repare l'ordre des matchs de poule generes AVANT la correction
// de l'ordre officiel des rencontres (cf. db/requetes/matchsPoule.js :
// 1v4 puis 2v3 en premier pour une poule de 4, pas 1v2 comme l'ancien code
// naif). Les poules deja validees mais dont AUCUN match n'a encore de score
// enregistre sont regenerees dans le bon ordre ; toute poule dont au moins un
// score existe deja n'est jamais touchee (resultats reels preserves).
// Idempotent : sans effet une fois que tous les matchs existants sont dans le
// bon ordre.
// ============================================================================

// Duplique volontairement le petit tableau d'ordre officiel de
// db/requetes/matchsPoule.js plutot que de le "require" ici : ce fichier est
// appele depuis connexion.js avant que `db` y soit exporte, et
// requetes/matchsPoule.js fait lui-meme `require('../connexion')` — un
// require circulaire a ce stade renverrait un module partiellement vide.
const ORDRE_RENCONTRES_4 = [[1, 4], [2, 3], [1, 3], [2, 4], [1, 2], [3, 4]];
const ORDRE_RENCONTRES_3 = [[1, 2], [1, 3], [2, 3]];

function ordreRencontres(nombreJoueurs) {
  if (nombreJoueurs === 4) return ORDRE_RENCONTRES_4;
  if (nombreJoueurs === 3) return ORDRE_RENCONTRES_3;
  const paires = [];
  for (let i = 1; i <= nombreJoueurs; i += 1) {
    for (let j = i + 1; j <= nombreJoueurs; j += 1) paires.push([i, j]);
  }
  return paires;
}

function reparerOrdreMatchsPoules(db) {
  const poulesAvecMatchs = db.prepare('SELECT DISTINCT poule_id FROM matchs_poule').all();

  poulesAvecMatchs.forEach(({ poule_id: pouleId }) => {
    const aDejaUnScore = db
      .prepare('SELECT COUNT(*) AS n FROM matchs_poule WHERE poule_id = ? AND score1 IS NOT NULL')
      .get(pouleId).n;
    if (aDejaUnScore > 0) return;

    const joueurs = db.prepare('SELECT joueur_id FROM poule_joueurs WHERE poule_id = ? ORDER BY position').all(pouleId);
    const joueurIds = joueurs.map((j) => j.joueur_id);

    const transaction = db.transaction(() => {
      db.prepare('DELETE FROM matchs_poule WHERE poule_id = ?').run(pouleId);
      ordreRencontres(joueurIds.length).forEach(([positionA, positionB]) => {
        const joueur1Id = joueurIds[positionA - 1];
        const joueur2Id = joueurIds[positionB - 1];
        if (joueur1Id === undefined || joueur2Id === undefined) return;
        db.prepare('INSERT INTO matchs_poule (poule_id, joueur1_id, joueur2_id) VALUES (?, ?, ?)').run(pouleId, joueur1Id, joueur2Id);
      });
    });
    transaction();
  });
}

module.exports = { reparerOrdreMatchsPoules };

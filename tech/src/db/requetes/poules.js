// ============================================================================
// Requetes SQL - Poules et composition des poules (joueurs affectes)
// ============================================================================

const db = require('../connexion');

function listerPoulesTournoi(tournoiId) {
  return db.prepare('SELECT * FROM poules WHERE tournoi_id = ? ORDER BY numero').all(tournoiId);
}

function creerPoule(tournoiId, numero) {
  const resultat = db.prepare('INSERT INTO poules (tournoi_id, numero) VALUES (?, ?)').run(tournoiId, numero);
  return resultat.lastInsertRowid;
}

// Supprime toutes les poules (et par cascade leurs joueurs/matchs) d'un
// tournoi : utilise pour regenerer un tirage au sort tant qu'il n'est pas valide.
// Les tableaux finaux d'une validation precedente (annulee depuis) partent en
// premier : positions_tableau.origine_poule_id reference les poules sans
// cascade, la suppression des poules echouerait sinon (cle etrangere).
const supprimerPoulesTournoi = db.transaction((tournoiId) => {
  db.prepare('DELETE FROM tableaux WHERE tournoi_id = ?').run(tournoiId);
  db.prepare('DELETE FROM poules WHERE tournoi_id = ?').run(tournoiId);
});

function ajouterJoueurPoule(pouleId, joueurId, position) {
  db.prepare('INSERT INTO poule_joueurs (poule_id, joueur_id, position) VALUES (?, ?, ?)').run(
    pouleId,
    joueurId,
    position
  );
}

function listerJoueursPoule(pouleId) {
  return db
    .prepare(
      `SELECT j.*, cl.nom AS club_nom, pj.position, pj.rang
       FROM poule_joueurs pj
       JOIN joueurs j ON j.id = pj.joueur_id
       LEFT JOIN clubs cl ON cl.id = j.club_id
       WHERE pj.poule_id = ?
       ORDER BY pj.position`
    )
    .all(pouleId);
}

// Joueurs d'une poule, avec leur statut de presence courant (peut avoir ete
// modifie APRES le tirage : un joueur present au moment du tirage peut
// s'averer absent le jour meme — `absent` sert alors a le classer forfait
// sans avoir a regenerer le tirage, cf. classementPouleService/sortieService).
function listerJoueursPouleAvecPresence(pouleId, tournoiId) {
  return db
    .prepare(
      `SELECT j.*, cl.nom AS club_nom, pj.position, pj.rang,
              COALESCE(pr.present, 0) = 0 AS absent,
              COALESCE(pr.potentiellement_absent, 0) AS potentiellement_absent
       FROM poule_joueurs pj
       JOIN joueurs j ON j.id = pj.joueur_id
       LEFT JOIN clubs cl ON cl.id = j.club_id
       LEFT JOIN presences pr ON pr.joueur_id = j.id AND pr.tournoi_id = ?
       WHERE pj.poule_id = ?
       ORDER BY pj.position`
    )
    .all(tournoiId, pouleId)
    .map((j) => ({ ...j, absent: Boolean(j.absent) }));
}

// Toutes les poules d'un tournoi avec leurs joueurs, en une seule structure
// (evite le probleme des N+1 requetes sur les pages d'affichage).
function listerPoulesAvecJoueurs(tournoiId) {
  const poules = listerPoulesTournoi(tournoiId);
  return poules.map((poule) => ({ ...poule, joueurs: listerJoueursPoule(poule.id) }));
}

// Variante avec statut de presence courant (resultats, tableaux, PDF).
function listerPoulesAvecJoueursEtPresence(tournoiId) {
  const poules = listerPoulesTournoi(tournoiId);
  return poules.map((poule) => ({ ...poule, joueurs: listerJoueursPouleAvecPresence(poule.id, tournoiId) }));
}

// Renumerote une poule pour que les positions restent CONTIGUES 1..N (sans
// trou), dans l'ordre actuel — indispensable pour la feuille de match PDF
// (numeros de joueur 1..4 et ordre officiel des parties, cf. matchsPoule.js)
// qui suppose des positions propres. A appeler apres tout depart d'un joueur
// d'une poule (deplacement ou retrait), sinon un depart laisse un trou
// (ex. 1, 2, 3, 5).
function renumeroterPoule(pouleId) {
  const joueurs = db.prepare('SELECT id FROM poule_joueurs WHERE poule_id = ? ORDER BY position').all(pouleId);
  const maj = db.prepare('UPDATE poule_joueurs SET position = ? WHERE id = ?');
  joueurs.forEach((j, index) => maj.run(index + 1, j.id));
}

// Deplace un joueur d'une poule vers une autre (redistribution manuelle :
// echange = deux appels successifs, ajustement 3<->4 = un seul appel).
// Le joueur est ajoute en fin de la poule cible (position = max+1), puis la
// poule source est renumerotee pour ne pas laisser de trou.
function deplacerJoueurVersPoule(joueurId, pouleSourceId, pouleCibleId) {
  const transaction = db.transaction(() => {
    const maxPosition = db
      .prepare('SELECT COALESCE(MAX(position), 0) AS max FROM poule_joueurs WHERE poule_id = ?')
      .get(pouleCibleId).max;

    db.prepare('UPDATE poule_joueurs SET poule_id = ?, position = ? WHERE poule_id = ? AND joueur_id = ?').run(
      pouleCibleId,
      maxPosition + 1,
      pouleSourceId,
      joueurId
    );

    renumeroterPoule(pouleSourceId);
  });
  transaction();
}

// Echange la position d'un joueur avec son voisin immediat (haut = position
// -1, bas = position +1) — corrige manuellement l'ordre de force propose par
// le tirage automatique (position 1 = joueur le plus fort, cf.
// tirageService.trierPoulesParClassement), important pour l'impression des
// feuilles de poule. Sans effet si le joueur est deja en bout (1ere/derniere
// position).
function deplacerPositionPoule(pouleId, joueurId, direction) {
  const transaction = db.transaction(() => {
    const lignes = db.prepare('SELECT id, joueur_id, position FROM poule_joueurs WHERE poule_id = ? ORDER BY position').all(pouleId);
    const index = lignes.findIndex((l) => l.joueur_id === Number(joueurId));
    if (index === -1) return;

    const indexVoisin = direction === 'haut' ? index - 1 : index + 1;
    if (indexVoisin < 0 || indexVoisin >= lignes.length) return;

    const ligne = lignes[index];
    const voisin = lignes[indexVoisin];
    const maj = db.prepare('UPDATE poule_joueurs SET position = ? WHERE id = ?');
    maj.run(voisin.position, ligne.id);
    maj.run(ligne.position, voisin.id);
  });
  transaction();
}

// Retire un joueur de sa/ses poule(s) NON VALIDEES d'un tournoi (brouillon
// encore modifiable). Utilise quand un joueur est marque "absent"
// (confirmation definitive, cf. presencesDb.definirAbsent) : contrairement
// au tag "potentiellement absent" qui garde sa place au cas ou, on la
// libere vraiment. Les poules deja validees ne sont jamais touchees ici (le
// forfait post-validation reste gere par le mecanisme existant present=0,
// cf. listerJoueursPouleAvecPresence).
function retirerJoueurDesPoulesNonValidees(tournoiId, joueurId) {
  const transaction = db.transaction(() => {
    const poulesTouchees = db
      .prepare(
        `SELECT DISTINCT poule_id FROM poule_joueurs
         WHERE joueur_id = ?
           AND poule_id IN (SELECT id FROM poules WHERE tournoi_id = ? AND valide = 0)`
      )
      .all(joueurId, tournoiId);

    db.prepare(
      `DELETE FROM poule_joueurs
       WHERE joueur_id = ?
         AND poule_id IN (SELECT id FROM poules WHERE tournoi_id = ? AND valide = 0)`
    ).run(joueurId, tournoiId);

    poulesTouchees.forEach((p) => renumeroterPoule(p.poule_id));
  });
  transaction();
}

// Fixe le classement final (1er/2e/3e/...) de TOUS les joueurs presents d'une
// poule en une seule fois, a partir d'un ordre complet (cf.
// carte_poule_resultats.ejs : liste unique reordonnable via ▲/▼, plutot
// qu'un bouton de rang par joueur et par place — plus rapide a utiliser).
// `ordreJoueurIds` est l'ordre final voulu (1er en premier) ; le rang de
// chaque joueur est simplement sa position + 1 dans ce tableau.
function definirClassementPoule(pouleId, ordreJoueurIds) {
  const transaction = db.transaction(() => {
    const maj = db.prepare('UPDATE poule_joueurs SET rang = ? WHERE poule_id = ? AND joueur_id = ?');
    ordreJoueurIds.forEach((joueurId, index) => maj.run(index + 1, pouleId, joueurId));
    db.prepare("UPDATE poules SET classee_le = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = ?").run(pouleId);
  });
  transaction();
}

// Efface le classement d'une poule (tous les rangs remis a NULL) : fait
// redevenir "En cours" une poule marquee "Terminee" par erreur (mauvaise
// poule validee par erreur, cf. carte_poule_resultats.ejs) — demande
// explicite de l'organisateur. La table associee n'est pas re-attribuee
// automatiquement (elle a deja ete liberee a la validation) : le bouton
// "Demarrer" redevient simplement disponible, comme pour toute poule non
// terminee.
function annulerClassementPoule(pouleId) {
  db.prepare('UPDATE poule_joueurs SET rang = NULL WHERE poule_id = ?').run(pouleId);
  db.prepare('UPDATE poules SET classee_le = NULL WHERE id = ?').run(pouleId);
}

// Dernieres poules classees d'un groupe, de la plus recente a la plus ancienne
// — cf. page Pilotage.
function listerDernieresPoulesClassees(phaseId, typeGroupe, limite) {
  return db
    .prepare(
      `SELECT p.id, p.numero, p.tournoi_id, p.classee_le, c.nom AS categorie_nom
       FROM poules p
       JOIN tournois t ON t.id = p.tournoi_id
       JOIN categories c ON c.id = t.categorie_id
       WHERE t.phase_id = ? AND c.type = ? AND p.classee_le IS NOT NULL
       ORDER BY p.classee_le DESC, p.id DESC
       LIMIT ?`
    )
    .all(phaseId, typeGroupe, limite);
}

// Retrouve la poule (du tournoi donne) qui contient actuellement ce joueur —
// utilise par la redistribution manuelle pour deduire la poule source sans
// avoir a la faire remonter depuis le formulaire (un seul bouton "deplacer"
// partage entre toutes les poules de la categorie, cf. routes/poules.js).
// pj.rang inclus (cf. rechercheJoueurService) : un rang deja saisi pour CE
// joueur signifie que sa participation a la poule est terminee (table
// probablement liberee), utile pour distinguer "en attente d'une table" de
// "n'en a plus besoin".
function trouverPouleDuJoueur(tournoiId, joueurId) {
  return db
    .prepare(
      `SELECT p.*, pj.rang AS rang_joueur FROM poules p
       JOIN poule_joueurs pj ON pj.poule_id = p.id
       WHERE p.tournoi_id = ? AND pj.joueur_id = ?`
    )
    .get(tournoiId, joueurId);
}

// Prochain numero de poule disponible pour un tournoi (utilise pour la
// creation d'une nouvelle poule vide lors d'une redistribution manuelle).
function prochainNumeroPoule(tournoiId) {
  const max = db.prepare('SELECT COALESCE(MAX(numero), 0) AS max FROM poules WHERE tournoi_id = ?').get(tournoiId).max;
  return max + 1;
}

function tirageEstValide(tournoiId) {
  const poules = listerPoulesTournoi(tournoiId);
  return poules.length > 0 && poules.every((p) => p.valide === 1);
}

function validerPoulesTournoi(tournoiId) {
  db.prepare('UPDATE poules SET valide = 1 WHERE tournoi_id = ?').run(tournoiId);
}

// Annule une validation de tirage (cf. routes/poules.js POST
// /:tournoiId/annuler-validation) : contrairement a supprimerPoulesTournoi,
// la composition (poules + joueurs + positions) est CONSERVEE — seuls les
// matchs generes a la validation sont supprimes et le drapeau "valide" est
// leve, pour revenir exactement a l'ecran de preparation du tirage (ou la
// redistribution manuelle et la regeneration completes redeviennent
// possibles). N'est appele par la route qu'apres avoir verifie qu'AUCUNE
// poule n'a de classement deja saisi (cf. classementPouleService), pour ne
// jamais faire perdre un resultat reellement rentre.
function annulerValidationPoulesTournoi(tournoiId) {
  const transaction = db.transaction(() => {
    const poules = db.prepare('SELECT id FROM poules WHERE tournoi_id = ?').all(tournoiId);
    const supprimerMatchs = db.prepare('DELETE FROM matchs_poule WHERE poule_id = ?');
    poules.forEach((p) => supprimerMatchs.run(p.id));
    db.prepare('DELETE FROM tableaux WHERE tournoi_id = ?').run(tournoiId); // squelette cree a la validation
    db.prepare('UPDATE poules SET valide = 0 WHERE tournoi_id = ?').run(tournoiId);
  });
  transaction();
}

module.exports = {
  listerDernieresPoulesClassees,
  listerPoulesTournoi,
  creerPoule,
  supprimerPoulesTournoi,
  ajouterJoueurPoule,
  listerJoueursPoule,
  listerJoueursPouleAvecPresence,
  listerPoulesAvecJoueurs,
  listerPoulesAvecJoueursEtPresence,
  deplacerJoueurVersPoule,
  deplacerPositionPoule,
  definirClassementPoule,
  annulerClassementPoule,
  trouverPouleDuJoueur,
  prochainNumeroPoule,
  retirerJoueurDesPoulesNonValidees,
  tirageEstValide,
  validerPoulesTournoi,
  annulerValidationPoulesTournoi,
};

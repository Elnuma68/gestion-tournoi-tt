// ============================================================================
// Requetes SQL - Presences par tournoi (phase+categorie)
//
// Trois signaux distincts :
//   - potentiellement_absent : tag pose en amont (avant le jour J), incertain,
//     sans retirer le joueur de sa poule — sert juste a avertir l'organisateur
//     (ex. 2 joueurs tagues dans la meme poule).
//   - absent : confirmation DEFINITIVE qu'il ne viendra pas (par opposition a
//     "potentiellement" : on en est sur). Retire le joueur de sa poule non
//     encore validee (cf. routes/emargement.js) plutot que de garder sa
//     place au cas ou.
//   - present : confirmation de presence le jour J (emargement). Utilise pour
//     filtrer qui est tire au sort dans les poules ET, si modifie APRES le
//     tirage (poule deja validee), pour detecter un forfait (le joueur reste
//     dans sa poule mais est classe dernier, cf. classementPouleService).
// ============================================================================

const db = require('../connexion');

// Presences + inscrits d'UN tournoi (vue par categorie classique).
function listerPresencesTournoi(tournoiId, competitionId, categorieId) {
  return db
    .prepare(
      `SELECT j.*, cl.nom AS club_nom,
              COALESCE(pr.present, 0) AS present,
              COALESCE(pr.potentiellement_absent, 0) AS potentiellement_absent,
              COALESCE(pr.absent, 0) AS absent
       FROM inscriptions i
       JOIN joueurs j ON j.id = i.joueur_id
       LEFT JOIN clubs cl ON cl.id = j.club_id
       LEFT JOIN presences pr ON pr.tournoi_id = ? AND pr.joueur_id = i.joueur_id
       WHERE i.competition_id = ? AND i.categorie_id = ?
       ORDER BY j.classement ASC, j.nom`
    )
    .all(tournoiId, competitionId, categorieId);
}

// Variante triee par club (ordre alphabetique) puis nom de famille au sein du
// club — utilisee uniquement pour la liste d'emargement PDF (feuille papier
// tenue par club le jour J), contrairement a listerPresencesTournoi
// (classement federal) qui reste utilisee ailleurs (ensemencement, calculs de
// points...).
function listerPresencesTournoiParClub(tournoiId, competitionId, categorieId) {
  return db
    .prepare(
      `SELECT j.*, cl.nom AS club_nom,
              COALESCE(pr.present, 0) AS present,
              COALESCE(pr.potentiellement_absent, 0) AS potentiellement_absent,
              COALESCE(pr.absent, 0) AS absent
       FROM inscriptions i
       JOIN joueurs j ON j.id = i.joueur_id
       LEFT JOIN clubs cl ON cl.id = j.club_id
       LEFT JOIN presences pr ON pr.tournoi_id = ? AND pr.joueur_id = i.joueur_id
       WHERE i.competition_id = ? AND i.categorie_id = ?
       ORDER BY CASE WHEN cl.nom IS NULL THEN 1 ELSE 0 END, cl.nom ASC, j.nom ASC, j.prenom ASC`
    )
    .all(tournoiId, competitionId, categorieId);
}

// Presences de TOUTES les categories d'une meme phase (vue par groupe
// d'emargement : adultes ou jeunes, cf. categorie_type, ne se jouent pas le
// meme jour — un seul pointage pour toutes les categories du groupe).
function listerPresencesPhase(phaseId) {
  return db
    .prepare(
      `SELECT i.joueur_id, j.nom, j.prenom, j.sexe, j.classement, j.groupe_familial, cl.id AS club_id, cl.nom AS club_nom,
              c.id AS categorie_id, c.nom AS categorie_nom, c.type AS categorie_type, c.ordre AS categorie_ordre,
              t.id AS tournoi_id,
              COALESCE(pr.present, 0) AS present,
              COALESCE(pr.potentiellement_absent, 0) AS potentiellement_absent,
              COALESCE(pr.absent, 0) AS absent
       FROM tournois t
       JOIN categories c ON c.id = t.categorie_id
       JOIN phases p ON p.id = t.phase_id
       JOIN inscriptions i ON i.categorie_id = t.categorie_id AND i.competition_id = p.competition_id
       JOIN joueurs j ON j.id = i.joueur_id
       LEFT JOIN clubs cl ON cl.id = j.club_id
       LEFT JOIN presences pr ON pr.tournoi_id = t.id AND pr.joueur_id = i.joueur_id
       WHERE t.phase_id = ?
       ORDER BY c.ordre, j.nom, j.prenom`
    )
    .all(phaseId);
}

function definirPresence(tournoiId, joueurId, present) {
  db.prepare(
    `INSERT INTO presences (tournoi_id, joueur_id, present)
     VALUES (?, ?, ?)
     ON CONFLICT (tournoi_id, joueur_id) DO UPDATE SET present = excluded.present`
  ).run(tournoiId, joueurId, present ? 1 : 0);
}

// Marque plusieurs joueurs presents en une seule transaction (bouton "Tout
// marquer present", cf. routes/emargement.js) — evite une ecriture separee
// par joueur au clic.
const definirPresenceMasse = db.transaction((tournoiId, joueurIds) => {
  joueurIds.forEach((joueurId) => definirPresence(tournoiId, joueurId, true));
});

// Taguer un joueur "potentiellement absent" ne doit JAMAIS le sortir du
// comptage des presents : c'est un simple avertissement pose en amont, le
// joueur reste tire au sort et visible dans sa poule (juste distingue par une
// couleur, cf. vue poules) tant qu'il n'est pas confirme DEFINITIVEMENT absent
// (cf. definirAbsent). On force donc present=1 quand on pose le tag (sauf si
// deja absent, qui reste prioritaire), sans jamais le repasser a 0 quand on
// retire le tag (l'organisateur peut l'avoir decoche "present" lui-meme entre
// temps, on ne veut pas ecraser ce choix manuel).
function definirPotentiellementAbsent(tournoiId, joueurId, valeur) {
  db.prepare(
    `INSERT INTO presences (tournoi_id, joueur_id, potentiellement_absent, present)
     VALUES (?, ?, ?, ?)
     ON CONFLICT (tournoi_id, joueur_id) DO UPDATE SET
       potentiellement_absent = excluded.potentiellement_absent,
       present = CASE WHEN excluded.potentiellement_absent = 1 AND absent = 0 THEN 1 ELSE present END`
  ).run(tournoiId, joueurId, valeur ? 1 : 0, valeur ? 1 : 0);
}

// Absence DEFINITIVE (par opposition a potentiellement_absent, incertain).
// Force present=0 et efface un eventuel tag potentiellement_absent devenu
// obsolete (on est passe de "peut-etre" a "certain"). Le retrait effectif de
// sa poule (si non validee) est gere cote route (poulesDb).
function definirAbsent(tournoiId, joueurId, valeur) {
  db.prepare(
    `INSERT INTO presences (tournoi_id, joueur_id, absent, present, potentiellement_absent)
     VALUES (?, ?, ?, 0, 0)
     ON CONFLICT (tournoi_id, joueur_id) DO UPDATE SET
       absent = excluded.absent,
       present = CASE WHEN excluded.absent = 1 THEN 0 ELSE present END,
       potentiellement_absent = CASE WHEN excluded.absent = 1 THEN 0 ELSE potentiellement_absent END`
  ).run(tournoiId, joueurId, valeur ? 1 : 0);
}

// Etat courant des 3 signaux pour UN joueur d'UN tournoi — utilise par la
// sauvegarde immediate au clic (émargement) pour renvoyer au client l'etat
// exact apres ecriture (une action peut en affecter une autre, cf.
// definirPotentiellementAbsent/definirAbsent, donc le client ne peut pas se
// contenter de deviner le resultat, il doit le relire).
function obtenirPresenceJoueur(tournoiId, joueurId) {
  const ligne = db
    .prepare('SELECT present, potentiellement_absent, absent FROM presences WHERE tournoi_id = ? AND joueur_id = ?')
    .get(tournoiId, joueurId);
  return {
    present: Boolean(ligne && ligne.present),
    potentiellementAbsent: Boolean(ligne && ligne.potentiellement_absent),
    absent: Boolean(ligne && ligne.absent),
  };
}

// Etat de presence d'un tournoi, sous forme de Map joueur_id -> boolean.
function obtenirPresenceMapTournoi(tournoiId) {
  const lignes = db.prepare('SELECT joueur_id, present FROM presences WHERE tournoi_id = ?').all(tournoiId);
  return new Map(lignes.map((l) => [l.joueur_id, Boolean(l.present)]));
}

// Joueurs tagues "potentiellement absents" pour un tournoi (ids).
function listerJoueursPotentiellementAbsents(tournoiId) {
  const lignes = db
    .prepare('SELECT joueur_id FROM presences WHERE tournoi_id = ? AND potentiellement_absent = 1')
    .all(tournoiId);
  return lignes.map((l) => l.joueur_id);
}

function listerJoueursPresents(tournoiId, competitionId, categorieId) {
  return listerPresencesTournoi(tournoiId, competitionId, categorieId).filter((j) => j.present);
}

module.exports = {
  listerPresencesTournoi,
  listerPresencesTournoiParClub,
  listerPresencesPhase,
  definirPresence,
  definirPresenceMasse,
  definirPotentiellementAbsent,
  definirAbsent,
  obtenirPresenceJoueur,
  obtenirPresenceMapTournoi,
  listerJoueursPotentiellementAbsents,
  listerJoueursPresents,
};

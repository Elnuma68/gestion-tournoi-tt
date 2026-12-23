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
//
// Cote emargement/liste.ejs, un seul des 3 signaux doit apparaitre "actif" a
// la fois (l'organisateur voit 3 pastilles qui doivent se comporter comme un
// choix unique) : poser l'un des 3 efface donc TOUJOURS les 2 autres (cf.
// chaque fonction ci-dessous). SAUF present, qui reste force a 1 en interne
// tant que potentiellement_absent est actif (le joueur doit continuer a etre
// tire au sort malgre le doute) — ce forcage est invisible cote affichage,
// qui priorise potentiellement_absent sur present (cf. la condition
// "!j.potentiellement_absent" sur la pastille Present d'emargement/liste.ejs).
// ============================================================================

const db = require('../connexion');
const { BONUS_CLASSEMENT_FEMININ } = require('../classementsValides');

// Presences + inscrits d'UN tournoi (vue par categorie classique).
function listerPresencesTournoi(tournoiId, phaseId, categorieId) {
  return db
    .prepare(
      `SELECT j.*, cl.nom AS club_nom,
              COALESCE(pr.present, 0) AS present,
              COALESCE(pr.potentiellement_absent, 0) AS potentiellement_absent,
              COALESCE(pr.absent, 0) AS absent,
              COALESCE(pr.forfait, 0) AS forfait
       FROM inscriptions i
       JOIN joueurs j ON j.id = i.joueur_id
       LEFT JOIN clubs cl ON cl.id = j.club_id
       LEFT JOIN presences pr ON pr.tournoi_id = ? AND pr.joueur_id = i.joueur_id
       WHERE i.phase_id = ? AND i.categorie_id = ?
       ORDER BY j.classement + CASE j.sexe WHEN 'F' THEN ${BONUS_CLASSEMENT_FEMININ} ELSE 0 END ASC, j.nom`
    )
    .all(tournoiId, phaseId, categorieId);
}

// Variante triee par club (ordre alphabetique) puis nom de famille au sein du
// club — utilisee uniquement pour la liste d'emargement PDF (feuille papier
// tenue par club le jour J), contrairement a listerPresencesTournoi
// (classement federal) qui reste utilisee ailleurs (ensemencement, calculs de
// points...).
function listerPresencesTournoiParClub(tournoiId, phaseId, categorieId) {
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
       WHERE i.phase_id = ? AND i.categorie_id = ?
       ORDER BY CASE WHEN cl.nom IS NULL THEN 1 ELSE 0 END, cl.nom ASC, j.nom ASC, j.prenom ASC`
    )
    .all(tournoiId, phaseId, categorieId);
}

// Presences de TOUTES les categories d'une meme phase (vue par groupe
// d'emargement : adultes ou jeunes, cf. categorie_type, ne se jouent pas le
// meme jour — un seul pointage pour toutes les categories du groupe).
function listerPresencesPhase(phaseId) {
  return db
    .prepare(
      `SELECT i.joueur_id, j.numero_licence, j.nom, j.prenom, j.sexe, j.classement, j.groupe_familial, cl.id AS club_id, cl.nom AS club_nom,
              c.id AS categorie_id, c.nom AS categorie_nom, c.type AS categorie_type, c.ordre AS categorie_ordre,
              t.id AS tournoi_id,
              COALESCE(pr.present, 0) AS present,
              COALESCE(pr.potentiellement_absent, 0) AS potentiellement_absent,
              COALESCE(pr.absent, 0) AS absent
       FROM tournois t
       JOIN categories c ON c.id = t.categorie_id
       JOIN phases p ON p.id = t.phase_id
       JOIN inscriptions i ON i.categorie_id = t.categorie_id AND i.phase_id = t.phase_id
       JOIN joueurs j ON j.id = i.joueur_id
       LEFT JOIN clubs cl ON cl.id = j.club_id
       LEFT JOIN presences pr ON pr.tournoi_id = t.id AND pr.joueur_id = i.joueur_id
       WHERE t.phase_id = ?
       ORDER BY c.ordre, j.nom, j.prenom`
    )
    .all(phaseId);
}

// Confirmer "présent" tranche définitivement le statut : efface un éventuel
// tag "potentiellement absent" (résolu : l'organisateur vient de confirmer
// que ce n'était pas fondé) et une éventuelle marque "absent" (résolu :
// finalement là) — sans ça, cliquer "Présent" sur un joueur déjà tagué
// laissait les deux pastilles allumées en même temps (signalé par
// l'organisateur : impression de saisie qui "ne marche pas").
function definirPresence(tournoiId, joueurId, present) {
  db.prepare(
    `INSERT INTO presences (tournoi_id, joueur_id, present)
     VALUES (?, ?, ?)
     ON CONFLICT (tournoi_id, joueur_id) DO UPDATE SET
       present = excluded.present,
       potentiellement_absent = CASE WHEN excluded.present = 1 THEN 0 ELSE potentiellement_absent END,
       absent = CASE WHEN excluded.present = 1 THEN 0 ELSE absent END`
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
// Poser le tag efface aussi une eventuelle marque "absent" devenue obsolete
// (meme raisonnement que definirAbsent/definirPresence : un seul des 3
// signaux doit rester visible a la fois cote emargement — cf. entete de
// fichier). present reste force a 1 sans condition sur l'ancien "absent" :
// les deux colonnes sont mises a jour dans la MEME instruction, donc se
// baser sur l'ancienne valeur d'"absent" ici serait incoherent avec le 0
// qu'on vient de lui assigner juste en dessous.
function definirPotentiellementAbsent(tournoiId, joueurId, valeur) {
  db.prepare(
    `INSERT INTO presences (tournoi_id, joueur_id, potentiellement_absent, present, absent)
     VALUES (?, ?, ?, ?, 0)
     ON CONFLICT (tournoi_id, joueur_id) DO UPDATE SET
       potentiellement_absent = excluded.potentiellement_absent,
       present = CASE WHEN excluded.potentiellement_absent = 1 THEN 1 ELSE present END,
       absent = CASE WHEN excluded.potentiellement_absent = 1 THEN 0 ELSE absent END`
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

function listerJoueursPresents(tournoiId, phaseId, categorieId) {
  return listerPresencesTournoi(tournoiId, phaseId, categorieId).filter((j) => j.present);
}

// Forfait EN COURS DE TABLEAU FINAL (cf. routes/tableaux.js POST
// /:tournoiId/forfait) — distinct de definirAbsent (jamais venu du tout) :
// un joueur forfait reste "present" (il a bien joue une partie du tournoi),
// juste marque pour etre pousse derriere le dernier classe (cf.
// pointsService.classerParCriteres). N'efface jamais les autres signaux
// (contrairement a present/absent/potentiellement_absent, qui restent
// mutuellement exclusifs) : le forfait est un fait qui s'ajoute a un joueur
// deja present, pas un statut de presence alternatif.
function definirForfait(tournoiId, joueurId, valeur) {
  db.prepare(
    `INSERT INTO presences (tournoi_id, joueur_id, forfait)
     VALUES (?, ?, ?)
     ON CONFLICT (tournoi_id, joueur_id) DO UPDATE SET forfait = excluded.forfait`
  ).run(tournoiId, joueurId, valeur ? 1 : 0);
}

module.exports = {
  listerPresencesTournoi,
  listerPresencesTournoiParClub,
  listerPresencesPhase,
  definirPresence,
  definirPresenceMasse,
  definirPotentiellementAbsent,
  definirAbsent,
  definirForfait,
  listerJoueursPresents,
};

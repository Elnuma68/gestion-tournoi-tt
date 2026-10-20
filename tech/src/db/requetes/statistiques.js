// ============================================================================
// Requetes SQL - Statistiques agregees pour le tableau de bord (accueil)
// ============================================================================

const db = require('../connexion');

function compterJoueurs() {
  return db.prepare('SELECT COUNT(*) AS total FROM joueurs').get().total;
}

function compterClubs() {
  return db.prepare('SELECT COUNT(*) AS total FROM clubs').get().total;
}

// Moyenne d'inscrits par catégorie REELLEMENT utilisee (competition x
// categorie ayant au moins une inscription) — pour le tableau de bord.
// Une categorie sans aucune inscription n'entre pas dans la moyenne : sinon,
// en debut de saison quand seules quelques categories sont deja inscrites,
// la moyenne serait ecrasee par toutes les categories encore vides plutot
// que de refleter le remplissage reel de celles qui le sont.
function moyenneJoueursParCategorie() {
  const lignes = db
    .prepare(
      `SELECT COUNT(*) AS total
       FROM inscriptions
       GROUP BY competition_id, categorie_id`
    )
    .all();
  if (!lignes.length) return 0;
  const total = lignes.reduce((somme, l) => somme + l.total, 0);
  return Math.round(total / lignes.length);
}

// Inscrits + presents par tournoi (phase x categorie) d'une competition, en
// une seule requete groupee (evite le N+1 sur le tableau de bord). Les
// inscriptions sont au niveau competition+categorie (pas phase) : nb_inscrits
// est donc naturellement identique entre le 1er et le 2nd tour d'une meme
// categorie (report automatique), alors que nb_presents varie reellement
// selon l'emargement propre a chaque tour.
function statsInscriptionsParTournoi(competitionId) {
  return db
    .prepare(
      `SELECT t.id AS tournoi_id, t.statut,
              p.nom AS phase_nom, p.ordre AS phase_ordre,
              c.id AS categorie_id, c.nom AS categorie_nom, c.ordre AS categorie_ordre,
              COUNT(DISTINCT i.joueur_id) AS nb_inscrits,
              COUNT(DISTINCT CASE WHEN pr.present = 1 THEN pr.joueur_id END) AS nb_presents,
              COUNT(DISTINCT po.id) AS nb_poules
       FROM tournois t
       JOIN phases p ON p.id = t.phase_id
       JOIN categories c ON c.id = t.categorie_id
       LEFT JOIN inscriptions i ON i.competition_id = p.competition_id AND i.categorie_id = t.categorie_id
       LEFT JOIN presences pr ON pr.tournoi_id = t.id AND pr.joueur_id = i.joueur_id
       LEFT JOIN poules po ON po.tournoi_id = t.id
       WHERE p.competition_id = ?
       GROUP BY t.id
       ORDER BY c.ordre, p.ordre`
    )
    .all(competitionId);
}

// Nombre de joueurs par club, TOUTE LA BASE (independamment de tout tournoi/
// emargement) — pour le club le plus represente en base, cf. page
// Statistiques. Tries du plus represente au moins represente. club_id
// (nullable, "Sans club") permet de recouper avec compterInscritsParClub
// ci-dessous sans risquer une collision sur un nom de club dupliquee.
function compterJoueursParClub() {
  return db
    .prepare(
      `SELECT cl.id AS club_id, COALESCE(cl.nom, 'Sans club') AS club_nom, COUNT(*) AS total
       FROM joueurs j
       LEFT JOIN clubs cl ON cl.id = j.club_id
       GROUP BY cl.id
       ORDER BY total DESC, club_nom ASC`
    )
    .all();
}

// Nombre de joueurs INSCRITS (a au moins une categorie) par club, au sein
// d'une competition donnee (tous groupes/tours confondus, l'inscription
// etant au niveau competition+categorie) — complement de
// compterJoueursParClub ci-dessus pour situer en un coup d'oeil, club par
// club, combien de l'effectif total a deja ete inscrit a la competition du
// tournoi actif (cf. routes/statistiques.js).
function compterInscritsParClub(competitionId) {
  return db
    .prepare(
      `SELECT cl.id AS club_id, COUNT(DISTINCT i.joueur_id) AS total
       FROM inscriptions i
       JOIN joueurs j ON j.id = i.joueur_id
       LEFT JOIN clubs cl ON cl.id = j.club_id
       WHERE i.competition_id = ?
       GROUP BY cl.id`
    )
    .all(competitionId);
}

// Repartition hommes/femmes, TOUTE LA BASE.
function compterJoueursParSexe() {
  const lignes = db.prepare('SELECT sexe, COUNT(*) AS total FROM joueurs GROUP BY sexe').all();
  const parSexe = { H: 0, F: 0 };
  lignes.forEach((l) => {
    if (l.sexe === 'H' || l.sexe === 'F') parSexe[l.sexe] = l.total;
  });
  return parSexe;
}

module.exports = {
  compterJoueurs,
  compterClubs,
  moyenneJoueursParCategorie,
  statsInscriptionsParTournoi,
  compterJoueursParClub,
  compterInscritsParClub,
  compterJoueursParSexe,
};

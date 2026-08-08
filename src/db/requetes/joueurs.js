// ============================================================================
// Requetes SQL - Joueurs
// ============================================================================

const db = require('../connexion');
const { CLASSEMENT_NC } = require('../classementsValides');

const SELECT_DETAILLE = `
  SELECT j.*, cl.nom AS club_nom
  FROM joueurs j
  LEFT JOIN clubs cl ON cl.id = j.club_id
`;

function listerJoueurs() {
  return db.prepare(`${SELECT_DETAILLE} ORDER BY j.nom, j.prenom`).all();
}

function obtenirJoueur(id) {
  return db.prepare(`${SELECT_DETAILLE} WHERE j.id = ?`).get(id);
}

// Numero de licence FFTT : identifiant unique et fiable d'un joueur (deux
// joueurs peuvent parfaitement partager le meme nom + prenom).
function obtenirJoueurParNumeroLicence(numeroLicence) {
  return db.prepare(`${SELECT_DETAILLE} WHERE j.numero_licence = ?`).get(numeroLicence);
}

function creerJoueur({ numeroLicence, nom, prenom, sexe, classement, clubId, groupeFamilial, anneeNaissance }) {
  const resultat = db
    .prepare(
      `INSERT INTO joueurs (numero_licence, nom, prenom, sexe, classement, club_id, groupe_familial, annee_naissance)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(numeroLicence, nom, prenom, sexe, classement || CLASSEMENT_NC, clubId || null, groupeFamilial || null, anneeNaissance || null);
  return resultat.lastInsertRowid;
}

function modifierJoueur(id, { numeroLicence, nom, prenom, sexe, classement, clubId, groupeFamilial, anneeNaissance }) {
  db.prepare(
    `UPDATE joueurs SET numero_licence = ?, nom = ?, prenom = ?, sexe = ?, classement = ?, club_id = ?, groupe_familial = ?, annee_naissance = ?
     WHERE id = ?`
  ).run(numeroLicence, nom, prenom, sexe, classement || CLASSEMENT_NC, clubId || null, groupeFamilial || null, anneeNaissance || null, id);
}

function supprimerJoueur(id) {
  db.prepare('DELETE FROM joueurs WHERE id = ?').run(id);
}

// Supprime TOUS les joueurs (bouton "Vider la base des joueurs", en debut de
// saison avant un nouvel import). Les inscriptions/presences/poule_joueurs/
// resultats_points partent en cascade (ON DELETE CASCADE, cf. schema.sql) ;
// en revanche un joueur encore reference dans un tableau final (matchs_tableau,
// positions_tableau, aucun cascade defini volontairement pour ne jamais
// effacer silencieusement un resultat deja saisi) fait echouer TOUTE la
// suppression (un seul DELETE, donc SQLite annule tout si une seule ligne
// viole la contrainte) — a la charge de l'appelant de l'expliquer clairement.
function viderBaseJoueurs() {
  db.prepare('DELETE FROM joueurs').run();
}

// Joueurs inscrits a une categorie donnee d'une competition, avec leur statut
// d'inscription (utilise pour l'ecran d'inscription et l'emargement).
function listerJoueursInscritsCategorie(competitionId, categorieId) {
  return db
    .prepare(
      `SELECT j.*, cl.nom AS club_nom, i.id AS inscription_id
       FROM inscriptions i
       JOIN joueurs j ON j.id = i.joueur_id
       LEFT JOIN clubs cl ON cl.id = j.club_id
       WHERE i.competition_id = ? AND i.categorie_id = ?
       ORDER BY j.classement ASC, j.nom`
    )
    .all(competitionId, categorieId);
}

module.exports = {
  listerJoueurs,
  obtenirJoueur,
  obtenirJoueurParNumeroLicence,
  creerJoueur,
  modifierJoueur,
  supprimerJoueur,
  viderBaseJoueurs,
  listerJoueursInscritsCategorie,
};

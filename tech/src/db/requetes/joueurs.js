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

module.exports = {
  listerJoueurs,
  obtenirJoueur,
  obtenirJoueurParNumeroLicence,
  creerJoueur,
  modifierJoueur,
  supprimerJoueur,
};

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
// joueurs peuvent parfaitement partager le meme nom + prenom). Une fiche
// enregistree sans ses zeros de gauche (avant qu'ils ne soient completes, cf.
// texteService.formaterNumeroLicence) est reconnue aussi ; la correspondance
// exacte reste prioritaire si les deux existent.
function obtenirJoueurParNumeroLicence(numeroLicence) {
  const sansZeros = /^\d+$/.test(numeroLicence) ? numeroLicence.replace(/^0+(?=\d)/, '') : numeroLicence;
  return db
    .prepare(
      `${SELECT_DETAILLE}
       WHERE j.numero_licence = ? OR (j.numero_licence NOT GLOB '*[^0-9]*' AND ltrim(j.numero_licence, '0') = ?)
       ORDER BY j.numero_licence = ? DESC LIMIT 1`
    )
    .get(numeroLicence, sansZeros, numeroLicence);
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

function definirGroupeFamilial(id, groupeFamilial) {
  db.prepare('UPDATE joueurs SET groupe_familial = ? WHERE id = ?').run(groupeFamilial, id);
}

function prochainGroupeFamilial() {
  return db.prepare('SELECT COALESCE(MAX(groupe_familial), 0) + 1 AS n FROM joueurs').get().n;
}

function supprimerJoueur(id) {
  db.prepare('DELETE FROM joueurs WHERE id = ?').run(id);
}

// Annees de naissance reellement presentes en base, les plus recentes
// d'abord — alimente le selecteur "Annee de naissance" de /joueurs (grille
// d'annees cliquables, cf. liste.ejs) : evite de proposer des annees sans
// aucun joueur, et surtout evite la saisie libre au clavier (source de
// coquilles, ex. "3201" au lieu de "2013" si un re-rendu de la page
// intervient pendant la frappe).
function listerAnneesNaissanceDistinctes() {
  return db
    .prepare('SELECT DISTINCT annee_naissance FROM joueurs WHERE annee_naissance IS NOT NULL ORDER BY annee_naissance DESC')
    .all()
    .map((r) => r.annee_naissance);
}

module.exports = {
  listerJoueurs,
  obtenirJoueur,
  obtenirJoueurParNumeroLicence,
  creerJoueur,
  modifierJoueur,
  definirGroupeFamilial,
  prochainGroupeFamilial,
  supprimerJoueur,
  listerAnneesNaissanceDistinctes,
};

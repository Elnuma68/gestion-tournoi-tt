// ============================================================================
// Requetes SQL - Saisons sportives (01/09/annee_debut au 31/08/annee_debut+1)
// ============================================================================

const db = require('../connexion');

function listerSaisons() {
  return db.prepare('SELECT * FROM saisons ORDER BY annee_debut DESC').all();
}

function obtenirSaison(id) {
  return db.prepare('SELECT * FROM saisons WHERE id = ?').get(id);
}

function obtenirSaisonParAnnee(anneeDebut) {
  return db.prepare('SELECT * FROM saisons WHERE annee_debut = ?').get(anneeDebut);
}

function creerSaison({ libelle, anneeDebut, dateDebut, dateFin }) {
  const resultat = db
    .prepare('INSERT INTO saisons (libelle, annee_debut, date_debut, date_fin) VALUES (?, ?, ?, ?)')
    .run(libelle, anneeDebut, dateDebut, dateFin);
  return resultat.lastInsertRowid;
}

module.exports = {
  listerSaisons,
  obtenirSaison,
  obtenirSaisonParAnnee,
  creerSaison,
};

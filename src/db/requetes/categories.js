// ============================================================================
// Requetes SQL - Categories fixes du club (4 adultes + 4 jeunes), unisexes
// ============================================================================

const db = require('../connexion');

function listerCategories() {
  return db.prepare('SELECT * FROM categories ORDER BY ordre, nom').all();
}

function obtenirCategorie(id) {
  return db.prepare('SELECT * FROM categories WHERE id = ?').get(id);
}

function creerCategorie({ code, nom, ordre, type, borneForte, borneFaible, seuilJoueurs }) {
  const resultat = db
    .prepare(
      `INSERT INTO categories (code, nom, ordre, type, borne_forte, borne_faible, seuil_joueurs)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(code, nom, ordre || 0, type, borneForte, borneFaible, seuilJoueurs || null);
  return resultat.lastInsertRowid;
}

function modifierCategorie(id, { code, nom, ordre, type, borneForte, borneFaible, seuilJoueurs }) {
  db.prepare(
    `UPDATE categories
     SET code = ?, nom = ?, ordre = ?, type = ?, borne_forte = ?, borne_faible = ?, seuil_joueurs = ?
     WHERE id = ?`
  ).run(code, nom, ordre || 0, type, borneForte, borneFaible, seuilJoueurs || null, id);
}

function supprimerCategorie(id) {
  db.prepare('DELETE FROM categories WHERE id = ?').run(id);
}

module.exports = {
  listerCategories,
  obtenirCategorie,
  creerCategorie,
  modifierCategorie,
  supprimerCategorie,
};

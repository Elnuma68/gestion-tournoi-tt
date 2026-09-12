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

function creerCategorie({ code, nom, ordre, type, borneForte, borneFaible }) {
  const resultat = db
    .prepare(
      `INSERT INTO categories (code, nom, ordre, type, borne_forte, borne_faible)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(code, nom, ordre || 0, type, borneForte, borneFaible);
  return resultat.lastInsertRowid;
}

function modifierCategorie(id, { code, nom, ordre, type, borneForte, borneFaible }) {
  db.prepare(
    `UPDATE categories
     SET code = ?, nom = ?, ordre = ?, type = ?, borne_forte = ?, borne_faible = ?
     WHERE id = ?`
  ).run(code, nom, ordre || 0, type, borneForte, borneFaible, id);
}

function supprimerCategorie(id) {
  db.prepare('DELETE FROM categories WHERE id = ?').run(id);
}

// Change uniquement l'ordre d'affichage des onglets (cf. definirOrdreCategorie
// dans routes/parametrage.js, boutons monter/descendre) — distinct de
// modifierCategorie qui reecrit tous les champs du formulaire d'edition.
function definirOrdre(id, ordre) {
  db.prepare('UPDATE categories SET ordre = ? WHERE id = ?').run(ordre, id);
}

module.exports = {
  listerCategories,
  obtenirCategorie,
  creerCategorie,
  modifierCategorie,
  supprimerCategorie,
  definirOrdre,
};

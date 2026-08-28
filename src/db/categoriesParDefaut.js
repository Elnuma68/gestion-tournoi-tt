// ============================================================================
// Donnees de reference - Les 8 categories fixes du club, unisexes
// (4 adultes par classement + 4 jeunes par age).
//
// Convention du club : plus petit classement = plus fort. Echelle fermee a
// 17 valeurs (95=NC le plus faible, 15 le plus fort, cf. classementsValides.js).
// borne_forte/borne_faible : classement pour les categories adultes, age
// (en annees, "age atteint pendant la saison") pour les categories jeunes.
// Les bornes des categories jeunes sont des valeurs par defaut a verifier /
// ajuster dans le parametrage (chaque annee, la FFTT peut les faire evoluer).
//
// Semees automatiquement au demarrage de l'application (connexion.js) : sans
// elles, la generation d'une saison ne peut creer aucun tournoi.
// ============================================================================

const categoriesParDefaut = [
  // --- Adultes (classement), unisexes ---
  { code: '95-90-85', nom: '95 - 90 - 85', ordre: 1, type: 'classement', borneForte: 85, borneFaible: 95 },
  { code: '80-75-70', nom: '80 - 75 - 70', ordre: 2, type: 'classement', borneForte: 70, borneFaible: 80 },
  { code: '65-60', nom: '65 - 60', ordre: 3, type: 'classement', borneForte: 60, borneFaible: 65 },
  { code: '55-50', nom: '55 - 50', ordre: 4, type: 'classement', borneForte: 15, borneFaible: 55 },
  // --- Jeunes (age, en annees revolues pendant la saison), unisexes ---
  // Poussins n'a pas de borne basse (categorie d'entree : "9 ans et moins"),
  // seul l'age minimum absolu du club (cf. categorieService.AGE_MINIMUM)
  // la limite reellement.
  { code: 'POUSSINS', nom: 'Poussin(e)s', ordre: 5, type: 'age', borneForte: null, borneFaible: 10 },
  { code: 'BENJAMINS', nom: 'Benjamin(e)s', ordre: 6, type: 'age', borneForte: 11, borneFaible: 12 },
  { code: 'MINIMES', nom: 'Minimes', ordre: 7, type: 'age', borneForte: 13, borneFaible: 14 },
  { code: 'CADETS', nom: 'Cadet(te)s', ordre: 8, type: 'age', borneForte: 15, borneFaible: 16 },
];

// Insere les categories manquantes (INSERT OR IGNORE : n'ecrase jamais des
// bornes deja ajustees par l'organisateur dans le parametrage).
function semerCategoriesParDefaut(db) {
  const insererCategorie = db.prepare(
    `INSERT OR IGNORE INTO categories (code, nom, ordre, type, borne_forte, borne_faible)
     VALUES (@code, @nom, @ordre, @type, @borneForte, @borneFaible)`
  );

  const transaction = db.transaction((categories) => {
    for (const categorie of categories) {
      insererCategorie.run(categorie);
    }
  });

  transaction(categoriesParDefaut);
}

module.exports = { categoriesParDefaut, semerCategoriesParDefaut };

// ============================================================================
// Initialise la base de donnees : applique le schema et seme les 8
// categories par defaut. En pratique, ceci se produit desormais
// automatiquement a chaque demarrage de l'application (src/db/connexion.js)
// — ce script reste utile pour initialiser la base explicitement sans
// lancer le serveur (ex. avant un premier `npm start`).
// Usage : npm run init-db
// ============================================================================

require('../src/db/connexion');

console.log('Base de donnees initialisee (schema + 8 categories par defaut).');

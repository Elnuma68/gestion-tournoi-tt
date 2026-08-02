// ============================================================================
// Racine "reelle" du projet/executable (et non le snapshot pkg en lecture
// seule) — cf. connexion.js. Extrait a part pour etre reutilise par tout
// service ayant besoin d'un dossier a cote de l'executable (sauvegardes,
// documents de club, ...), sans dupliquer le ternaire process.pkg.
// ============================================================================

const path = require('path');

const dossierBase = process.pkg ? path.dirname(process.execPath) : path.join(__dirname, '..', '..');
const dossierDonnees = path.join(dossierBase, 'data');
const cheminBase = path.join(dossierDonnees, 'tournoi.sqlite');

module.exports = { dossierBase, dossierDonnees, cheminBase };

// ============================================================================
// Racine "reelle" du projet/executable (et non le snapshot pkg en lecture
// seule) — cf. connexion.js. Extrait a part pour etre reutilise par tout
// service ayant besoin d'un dossier a cote de l'executable (sauvegardes,
// documents de club, ...), sans dupliquer le ternaire process.pkg.
//
// GESTION_TOURNOI_DOSSIER_BASE (variable d'environnement, prioritaire sur le
// ternaire process.pkg ci-dessous) : permet a GestionTournoi.bat (lanceur de
// secours "node server.js" pour les PC ou l'exe ne fonctionne pas) de pointer
// EXPLICITEMENT vers dist/, exactement comme le ferait l'exe empaquete — sans
// cette variable, `node server.js` lance depuis la racine du projet utilisait
// data/tournoi.sqlite (la base de DEVELOPPEMENT, jetable) au lieu de
// dist/data/tournoi.sqlite (la vraie base de l'utilisateur), ce qui donnait
// l'impression trompeuse d'une "ancienne version" ou de joueurs disparus —
// en realite un fichier totalement different, jamais touche.
const path = require('path');

const dossierBase = process.env.GESTION_TOURNOI_DOSSIER_BASE
  ? path.resolve(process.env.GESTION_TOURNOI_DOSSIER_BASE)
  : process.pkg
  ? path.dirname(process.execPath)
  : path.join(__dirname, '..', '..');
const dossierDonnees = path.join(dossierBase, 'data');
const cheminBase = path.join(dossierDonnees, 'tournoi.sqlite');
// Dossier "restitution" : documents que l'organisateur choisit de conserver
// (ex. export groupe des classements) — a cote de l'executable, comme
// dossierDonnees, pour survivre a une mise a jour de l'application.
const dossierRestitution = path.join(dossierBase, 'restitution');

module.exports = { dossierBase, dossierDonnees, cheminBase, dossierRestitution };

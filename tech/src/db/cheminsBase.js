// ============================================================================
// Racine "reelle" du projet/executable (et non le snapshot pkg en lecture
// seule) — cf. connexion.js. Extrait a part pour etre reutilise par tout
// service ayant besoin d'un dossier a cote de l'executable (sauvegardes,
// documents de club, ...), sans dupliquer le ternaire process.pkg.
//
// Structure du dossier AGR livre a l'utilisateur final : GestionTournoi.exe
// et GestionTournoi.bat a la racine, tech/ (tout le code, jamais touche par
// l'utilisateur) et data/ (la vraie base + documents deposes + sauvegardes)
// cote a cote. process.execPath pointe vers l'exe A LA RACINE d'AGR, d'ou
// dossierBase = AGR/ et dossierDonnees = AGR/data/ pour l'exe empaquete.
//
// GESTION_TOURNOI_DOSSIER_BASE (variable d'environnement, prioritaire sur le
// ternaire process.pkg ci-dessous) : permet a GestionTournoi.bat (lanceur de
// secours "node server.js" pour les PC ou l'exe ne fonctionne pas, execute
// depuis tech/) de pointer EXPLICITEMENT vers AGR/data/, exactement comme le
// ferait l'exe empaquete — sans cette variable, "node server.js" lance
// depuis tech/ utiliserait tech/data/tournoi.sqlite (la base de
// DEVELOPPEMENT, jetable) au lieu de AGR/data/tournoi.sqlite (la vraie base
// de l'utilisateur), ce qui donnait l'impression trompeuse d'une "ancienne
// version" ou de joueurs disparus — en realite un fichier totalement
// different, jamais touche.
const path = require('path');

const dossierBase = process.env.GESTION_TOURNOI_DOSSIER_BASE
  ? path.resolve(process.env.GESTION_TOURNOI_DOSSIER_BASE)
  : process.pkg
  ? path.dirname(process.execPath)
  : path.join(__dirname, '..', '..');
const dossierDonnees = path.join(dossierBase, 'data');
const cheminBase = path.join(dossierDonnees, 'tournoi.sqlite');
// Dossier "restitution" : documents que l'organisateur choisit de conserver
// (ex. export groupe des classements) — SOUS dossierDonnees (jamais a la
// racine d'AGR, a cote de data/) pour que toute la donnee utilisateur reste
// regroupee au meme endroit.
const dossierRestitution = path.join(dossierDonnees, 'restitution');

module.exports = { dossierBase, dossierDonnees, cheminBase, dossierRestitution };

// ============================================================================
// Racine "reelle" du projet/executable (et non le snapshot pkg en lecture
// seule) — cf. connexion.js. Extrait a part pour etre reutilise par tout
// service ayant besoin d'un dossier a cote de l'executable (sauvegardes,
// documents de club, ...), sans dupliquer le ternaire process.pkg.
//
// Structure du dossier AGR livre a l'utilisateur final : GestionTournoi.exe
// et GestionTournoi.bat a la racine, tech/ (tout le code, jamais touche par
// l'utilisateur) et data/ (SEULEMENT ce que l'utilisateur final consulte
// couramment : sauvegardes, documents deposes par les clubs, exports) cote
// a cote. process.execPath pointe vers l'exe A LA RACINE d'AGR, d'ou
// dossierBase = AGR/ pour l'exe empaquete.
//
// La base SQLite active, elle, n'est PAS dans dossierDonnees (AGR/data/) :
// elle vit sous tech/ (jamais ouvert par l'utilisateur final), pour reduire
// le risque de suppression/deplacement accidentel en rangeant ou consultant
// ses sauvegardes dans data/ — data/ ne contient plus que ce qui est fait
// pour etre parcouru. cheminBase pointe donc vers 2 emplacements bien
// distincts selon le mode :
//   - mode production (exe empaquete, OU lanceur de secours .bat qui pose
//     la meme variable d'environnement) : AGR/tech/base/tournoi.sqlite ;
//   - mode developpement simple ("node server.js" sans aucun des deux) :
//     tech/data/tournoi.sqlite, INCHANGE — une base jetable, totalement
//     distincte de la vraie base, pour ne jamais risquer de la corrompre en
//     testant du code en cours de developpement.
//
// GESTION_TOURNOI_DOSSIER_BASE (variable d'environnement, prioritaire sur le
// ternaire process.pkg ci-dessous) : permet a GestionTournoi.bat (lanceur de
// secours "node server.js" pour les PC ou l'exe ne fonctionne pas, execute
// depuis tech/) de pointer EXPLICITEMENT vers AGR/, exactement comme le
// ferait l'exe empaquete — sans cette variable, "node server.js" lance
// depuis tech/ utiliserait la base de DEVELOPPEMENT (jetable) au lieu de la
// vraie base de l'utilisateur, ce qui donnait l'impression trompeuse d'une
// "ancienne version" ou de joueurs disparus — en realite un fichier
// totalement different, jamais touche.
const path = require('path');

// Vrai des que ce processus tourne "en conditions reelles" (exe empaquete
// OU lanceur de secours qui pointe explicitement vers AGR/) plutot qu'en
// simple session de developpement — determine ou vit la vraie base (cf.
// cheminBase plus bas).
const modeProduction = Boolean(process.env.GESTION_TOURNOI_DOSSIER_BASE) || Boolean(process.pkg);

// Mode demonstration (GestionTournoi-Demo.bat, "npm run demo") : joueurs
// fictifs pour repeter avant le tournoi. Tout vit dans un dossier demo/ a part
// (base, sauvegardes, documents, exports) et le fichier porte un autre nom :
// meme avec un dossier mal regle, la vraie base n'est jamais ouverte.
const modeDemo = process.argv.includes('--demo');

const dossierBase = process.env.GESTION_TOURNOI_DOSSIER_BASE
  ? path.resolve(process.env.GESTION_TOURNOI_DOSSIER_BASE)
  : process.pkg
  ? path.join(path.dirname(process.execPath), ...(modeDemo ? ['demo'] : []))
  : path.join(__dirname, '..', '..', ...(modeDemo ? ['demo'] : []));

// Donnees VISIBLES/navigables par l'utilisateur final (sauvegardes,
// documents de club, exports) : AGR/data/ en production, tech/data/ en
// developpement.
const dossierDonnees = path.join(dossierBase, 'data');

const cheminBase = modeDemo
  ? path.join(dossierBase, 'base', 'tournoi_demo.sqlite')
  : modeProduction
  ? path.join(dossierBase, 'tech', 'base', 'tournoi.sqlite')
  : path.join(dossierDonnees, 'tournoi.sqlite');

// Dossier "restitution" : documents que l'organisateur choisit de conserver
// (ex. export groupe des classements) — SOUS dossierDonnees (jamais a la
// racine d'AGR, a cote de data/) pour que toute la donnee navigable reste
// regroupee au meme endroit.
const dossierRestitution = path.join(dossierDonnees, 'restitution');

module.exports = { modeDemo, dossierBase, dossierDonnees, cheminBase, dossierRestitution };

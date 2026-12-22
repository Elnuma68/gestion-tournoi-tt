// Version affichee en bas de chaque page. package.json donne la version de
// l'application ; scripts/construire-exe.js y ajoute, dans l'exe seulement,
// un numero propre a chaque fabrication (cf. version-exe.json).
const fs = require('fs');
const path = require('path');
const { version } = require('../../package.json');

const CHEMIN_VERSION_EXE = path.join(__dirname, '..', '..', 'version-exe.json');

const deuxChiffres = (n) => String(n).padStart(2, '0');

// Date et heure de fabrication (heure du PC) : unique et croissant, sans
// compteur a conserver ni fichier suivi par git a modifier.
function composerNumeroExe(date) {
  const jour = [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(deuxChiffres).join('');
  const heure = [date.getHours(), date.getMinutes(), date.getSeconds()].map(deuxChiffres).join('');
  return `${version}-${jour}.${heure}`;
}

function lireVersion() {
  // Hors exe (npm start, GestionTournoi.bat), un fichier laisse par une
  // fabrication interrompue ne doit pas donner son numero au code courant.
  if (!process.pkg) return version;
  return JSON.parse(fs.readFileSync(CHEMIN_VERSION_EXE, 'utf8')).version;
}

module.exports = { version, CHEMIN_VERSION_EXE, composerNumeroExe, lireVersion };

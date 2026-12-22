// Fabrique GestionTournoi.exe avec un numero de version unique.
// Usage : npm run build:exe
const fs = require('fs');
const path = require('path');
const { exec } = require('@yao-pkg/pkg');
const { CHEMIN_VERSION_EXE, composerNumeroExe } = require('../src/services/versionService');

async function construire() {
  const racine = path.join(__dirname, '..');
  const numero = composerNumeroExe(new Date());
  fs.writeFileSync(CHEMIN_VERSION_EXE, JSON.stringify({ version: numero }));
  try {
    // Arguments supplementaires transmis a pkg (ex. npm run build:exe -- --debug).
    await exec([racine, '--output', path.join(racine, '..', 'GestionTournoi.exe'), ...process.argv.slice(2)]);
  } finally {
    fs.rmSync(CHEMIN_VERSION_EXE, { force: true });
  }
  console.log(`\nGestionTournoi.exe fabrique : version ${numero}`);
}

construire().catch((erreur) => {
  console.error(erreur);
  process.exit(1);
});

// Fabrique GestionTournoi.exe avec un numero de version unique.
// Usage : npm run build:exe
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { exec } = require('@yao-pkg/pkg');
const { pkg: configPkg } = require('../package.json');
const { CHEMIN_VERSION_EXE, composerNumeroExe } = require('../src/services/versionService');

const RACINE = path.join(__dirname, '..');
const DOSSIER_SQLITE = path.join(RACINE, 'node_modules', 'better-sqlite3');
const MODULE_SQLITE = path.join(DOSSIER_SQLITE, 'build', 'Release', 'better_sqlite3.node');

// better-sqlite3 est compile pour une seule version majeure de Node. L'exe
// embarque la sienne (node18), pas forcement celle du PC : sans ce module
// adapte, l'exe se fabrique sans erreur mais s'arrete des le demarrage (pkg
// ne sait pas le telecharger lui-meme sous Windows).
function installerModuleSqlite() {
  const [, versionNode, systeme, architecture] = configPkg.targets[0].match(/^node(\d+)-(\w+)-(\w+)$/);
  execFileSync(
    process.execPath,
    [
      require.resolve('prebuild-install/bin.js'),
      ...['--runtime', 'node', '--target', `${versionNode}.0.0`],
      ...['--platform', systeme === 'win' ? 'win32' : systeme, '--arch', architecture],
    ],
    { cwd: DOSSIER_SQLITE, stdio: 'inherit' }
  );
}

async function construire() {
  const numero = composerNumeroExe(new Date());
  const moduleDuPc = fs.readFileSync(MODULE_SQLITE);
  try {
    installerModuleSqlite();
    fs.writeFileSync(CHEMIN_VERSION_EXE, JSON.stringify({ version: numero }));
    await exec([RACINE, '--no-native-build', '--output', path.join(RACINE, '..', 'GestionTournoi.exe')]);
  } finally {
    // npm start et npm test ont besoin du module d'origine.
    fs.writeFileSync(MODULE_SQLITE, moduleDuPc);
    fs.rmSync(CHEMIN_VERSION_EXE, { force: true });
  }
  console.log(`\nGestionTournoi.exe fabrique : version ${numero}`);
}

construire().catch((erreur) => {
  console.error(erreur);
  process.exit(1);
});

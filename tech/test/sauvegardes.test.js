const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const Database = require('better-sqlite3');
const { dossier, creerJoueursPresents, servir } = require('./preparation');
const sauvegardeService = require('../src/services/sauvegardeService');
const copieSauvegardeService = require('../src/services/copieSauvegardeService');

const locales = path.join(dossier, 'data', 'sauvegardes');

function creerSupport(t) {
  const support = fs.mkdtempSync(path.join(os.tmpdir(), 'support-test-'));
  t.after(() => {
    copieSauvegardeService.oublierDossier();
    fs.rmSync(support, { recursive: true, force: true });
  });
  return support;
}

// Dans un autre processus : la restauration ferme la base.
function lancer(base, script) {
  return execFileSync(process.execPath, ['-e', script], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, GESTION_TOURNOI_DOSSIER_BASE: base },
    encoding: 'utf8',
  });
}

function nombreClubs(fichier) {
  const base = new Database(fichier, { readonly: true });
  try {
    return base.prepare('SELECT COUNT(*) AS n FROM clubs').get().n;
  } finally {
    base.close();
  }
}

test('la base est sauvegardee avant migration, puis avant restauration', (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'restauration-test-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const sauvegardes = path.join(base, 'data', 'sauvegardes');
  const active = path.join(base, 'tech', 'base', 'tournoi.sqlite');

  lancer(base, "require('./src/db/connexion').exec('ALTER TABLE clubs DROP COLUMN referent')");
  assert.ok(!fs.existsSync(sauvegardes), 'rien a sauvegarder au premier lancement');

  lancer(base, "require('./src/db/connexion').exec(\"INSERT INTO clubs (nom) VALUES ('AGR')\")");
  const [demarrage] = fs.readdirSync(sauvegardes);
  const ancienne = new Database(path.join(sauvegardes, demarrage), { readonly: true });
  const colonnes = ancienne.prepare('PRAGMA table_info(clubs)').all().map((c) => c.name);
  ancienne.close();
  assert.ok(!colonnes.includes('referent'), 'prise avant la migration');
  const avant = nombreClubs(active);

  lancer(base, `require('./src/services/sauvegardeService').restaurerSauvegarde('${demarrage}')`);
  assert.equal(nombreClubs(active), avant - 1);
  const miseDeCote = fs.readdirSync(sauvegardes).find((n) => n.startsWith('avant-restauration_'));
  assert.equal(nombreClubs(path.join(sauvegardes, miseDeCote)), avant);
});

test('chaque sauvegarde est copiee, complete, sur le second support', async (t) => {
  creerJoueursPresents(7);
  const support = creerSupport(t);
  await servir('/parametrage', require('../src/routes/parametrage'), {}, async (envoyer) => {
    assert.equal((await envoyer('/parametrage/sauvegardes/second-support', { dossier: `"${support}"` })).status, 302);
    assert.equal((await envoyer('/parametrage/sauvegardes')).status, 302, 'deux sauvegardes dans la meme seconde');
  });
  await sauvegardeService.creerSauvegardeAutomatique();

  const copies = path.join(support, 'sauvegardes_tournoi');
  const noms = fs.readdirSync(copies).sort();
  assert.equal(noms.length, 3);
  assert.deepEqual(noms, fs.readdirSync(locales).sort());
  const copie = new Database(path.join(copies, noms.find((n) => n.startsWith('auto_'))), { readonly: true });
  assert.equal(copie.prepare('SELECT COUNT(*) AS n FROM joueurs').get().n, 7);
  copie.close();
  assert.equal(sauvegardeService.obtenirAlerte(), null);
});

test('un support debranche est signale sans perdre la sauvegarde locale', async (t) => {
  const support = creerSupport(t);
  assert.equal(copieSauvegardeService.definirDossier(support), null);
  fs.rmSync(support, { recursive: true });

  const nom = await sauvegardeService.creerSauvegardeAutomatique();
  assert.ok(fs.existsSync(path.join(locales, nom)));
  assert.match(sauvegardeService.obtenirAlerte(), /support absent/);
  assert.ok(!fs.existsSync(support), 'le dossier absent ne doit pas etre recree');

  fs.mkdirSync(support);
  await sauvegardeService.creerSauvegardeAutomatique();
  assert.equal(sauvegardeService.obtenirAlerte(), null);
});

test('un dossier inexistant ou incomplet est refuse', async () => {
  await servir('/parametrage', require('../src/routes/parametrage'), {}, async (envoyer) => {
    for (const saisie of ['', 'sauvegardes', path.join(dossier, 'inexistant')]) {
      assert.equal((await envoyer('/parametrage/sauvegardes/second-support', { dossier: saisie })).status, 400);
    }
  });
  assert.equal(copieSauvegardeService.obtenirEtat().dossier, null);
});

test('les anciennes sauvegardes automatiques sont effacees des deux cotes, jamais les manuelles', async (t) => {
  const support = creerSupport(t);
  const copies = path.join(support, 'sauvegardes_tournoi');
  fs.mkdirSync(copies);
  copieSauvegardeService.definirDossier(support);
  for (const d of [locales, copies]) {
    fs.mkdirSync(d, { recursive: true });
    fs.readdirSync(d).forEach((n) => fs.unlinkSync(path.join(d, n)));
    for (const prefixe of ['auto', 'demarrage', 'tournoi']) {
      for (let i = 10; i < 25; i += 1) fs.writeFileSync(path.join(d, `${prefixe}_202001${i}-080000.sqlite`), '');
    }
    fs.writeFileSync(path.join(d, 'photo.jpg'), '');
  }

  const nom = await sauvegardeService.creerSauvegardeAutomatique();
  for (const d of [locales, copies]) {
    const noms = fs.readdirSync(d);
    const nombre = (prefixe) => noms.filter((n) => n.startsWith(prefixe)).length;
    assert.deepEqual([nombre('auto_'), nombre('demarrage_'), nombre('tournoi_')], [10, 5, 15]);
    assert.ok(noms.includes(nom) && noms.includes('photo.jpg'));
  }
});

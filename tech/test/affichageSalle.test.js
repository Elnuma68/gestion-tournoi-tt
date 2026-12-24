const test = require('node:test');
const assert = require('node:assert/strict');
const { db, tournoi, TOURNOI_ID, creerJoueursPresents, servir } = require('./preparation');

const phaseActif = db.prepare('SELECT * FROM phases WHERE id = ?').get(tournoi.phase_id);
const locals = { cheminActuel: '/', anneeCopyright: 2026, versionApp: 'test', modeDemo: false, protectionActive: false, groupesParCompetitionNav: [], tablesLibresNav: null, alerteSauvegarde: null, phaseActif, groupeActif: 'adultes' };
const routes = { '/poules': require('../src/routes/poules'), '/affichage': require('../src/routes/affichageSalle') };

// Poules affichees, page par page.
async function pages(nombreJoueurs, nombrePoules, action = async () => {}) {
  creerJoueursPresents(nombreJoueurs);
  let resultat;
  await servir(routes, null, locals, async (envoyer, lire) => {
    await envoyer(`/poules/${TOURNOI_ID}/generer`, { nombrePoules });
    await envoyer(`/poules/${TOURNOI_ID}/valider`);
    const html = await lire('/affichage');
    resultat = html.split('class="es-grille-poules"').slice(1).map((page) => ({
      grille: page.match(/colonnes-poules: (\d+); --es-rangees-poules: (\d+)/).slice(1).map(Number),
      numeros: [...page.matchAll(/es-carte-poule-nom">Poule (\d+)</g)].map((m) => Number(m[1])),
    }));
    await action(envoyer, lire);
  });
  return resultat;
}

test("ecran salle : une grande categorie s'etale sur des pages qui tiennent a l'ecran", async () => {
  const affichees = await pages(74, 19);
  const total = db.prepare('SELECT COUNT(*) AS n FROM poules').get().n;
  assert.ok(total > 12);
  assert.equal(affichees.length, 2);
  assert.deepEqual(affichees.flatMap((p) => p.numeros), Array.from({ length: total }, (_, i) => i + 1));
  affichees.forEach(({ grille: [colonnes, rangees], numeros }) => {
    assert.ok(numeros.length <= colonnes * rangees);
    assert.ok(rangees <= 3);
  });
});

test('ecran salle : une petite categorie reste sur une seule page', async () => {
  const affichees = await pages(24, 6);
  assert.equal(affichees.length, 1);
});

test("classement d'une poule : la saisie demande une verification", async () => {
  await pages(8, 2, async (envoyer, lire) => {
    const html = await lire('/poules');
    const formulaires = html.match(/<form[^>]*class="form-valider-classement"[^>]*>/g);
    assert.ok(formulaires.length > 0);
    formulaires.forEach((f) => {
      assert.match(f, /hx-confirm="/);
      assert.match(f, /data-jamais-classee/);
      assert.match(f, /data-ordre-initial="\d+(,\d+)+"/);
    });
  });
});

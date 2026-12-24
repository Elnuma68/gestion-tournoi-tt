// Refait toutes les images du guide illustre (page Aide) : deroule un tournoi
// de demonstration et photographie les ecrans, avec des reperes numerotes.
// A relancer quand un ecran du guide change.
//
//   1. npm run demo            (sur une demonstration remise a zero)
//   2. node scripts/captures-guide.js
//
// Playwright n'est pas une dependance de l'application : l'installer a part.
// Joueurs fictifs uniquement : le script refuse toute autre base.
const path = require('path');
const { chromium } = require('playwright');

const ADRESSE = 'http://localhost:3002';
const DOSSIER = path.join(__dirname, '..', 'src', 'public', 'img', 'guide');

async function main() {
  const navigateur = await chromium.launch({ args: ['--lang=fr-FR'], env: { ...process.env, LANGUAGE: 'fr' } });
  const contexte = await navigateur.newContext({
    viewport: { width: 1280, height: 820 },
    deviceScaleFactor: 1.5,
    locale: 'fr-FR',
    colorScheme: 'light',
    reducedMotion: 'reduce',
  });
  const page = await contexte.newPage();

  const ouvrir = async (chemin) => {
    await page.goto(ADRESSE + chemin);
    if (chemin !== '/affichage' && !(await page.locator('.bandeau-demo').count())) throw new Error("Ce n'est pas la demonstration : arret.");
    await page.addStyleTag({ content: '.bandeau-demo, .es-bandeau-demo { display: none !important; }' });
  };
  const envoyer = async (chemin, form = {}) => {
    const reponse = await contexte.request.post(ADRESSE + chemin, { form, headers: { 'HX-Request': 'true' } });
    if (!reponse.ok()) throw new Error(`${chemin} : ${await reponse.text()}`);
  };
  const choisirTournoi = (phase, groupe) => envoyer(`/tournoi-actif/${phase}/${groupe}`);
  // Clique, puis attend la fin des echanges htmx.
  const cliquer = async (cible) => {
    await page.locator(cible).first().click();
    await page.waitForLoadState('networkidle');
  };

  // reperes : elements a entourer, numerotes dans l'ordre. zone : elements a
  // cadrer (tout ce qui est visible par defaut).
  async function capturer(nom, reperes = [], { zone, marge = 14, hauteurMax = 760 } = {}) {
    await page.waitForTimeout(300);
    await page.evaluate((selecteurs) => {
      document.querySelectorAll('.repere-guide').forEach((e) => e.remove());
      const hote = document.querySelector('dialog[open]') || document.body;
      selecteurs.forEach((selecteur, i) => {
        const element = [...document.querySelectorAll(selecteur)].find((e) => e.getClientRects().length);
        if (!element) throw new Error(`Repere introuvable : ${selecteur}`);
        const r = element.getBoundingClientRect();
        const cadre = document.createElement('div');
        cadre.className = 'repere-guide';
        cadre.style.cssText = `position:fixed;z-index:9999;pointer-events:none;left:${r.left - 5}px;top:${r.top - 5}px;width:${r.width + 10}px;height:${r.height + 10}px;border:3px solid #d9480f;border-radius:10px;box-sizing:border-box`;
        const pastille = document.createElement('span');
        pastille.textContent = i + 1;
        pastille.style.cssText = `position:absolute;${r.left < 34 ? 'right' : 'left'}:-33px;top:calc(50% - 14px);width:28px;height:28px;border-radius:50%;background:#d9480f;color:#fff;font:700 16px/28px sans-serif;text-align:center;box-shadow:0 0 0 2px #fff`;
        cadre.append(pastille);
        hote.append(cadre);
      });
    }, reperes);
    const taille = page.viewportSize();
    let clip = { x: 0, y: 0, ...taille };
    if (zone) {
      const boites = await Promise.all(zone.map((s) => page.locator(s).first().boundingBox()));
      const x = Math.max(0, Math.min(...boites.map((b) => b.x)) - marge);
      const y = Math.max(0, Math.min(...boites.map((b) => b.y)) - marge);
      const droite = Math.min(taille.width, Math.max(...boites.map((b) => b.x + b.width)) + marge);
      const bas = Math.min(taille.height, y + hauteurMax, Math.max(...boites.map((b) => b.y + b.height)) + marge);
      clip = { x, y, width: droite - x, height: bas - y };
    }
    await page.screenshot({ path: path.join(DOSSIER, `${nom}.jpg`), type: 'jpeg', quality: 80, clip });
    await page.evaluate(() => document.querySelectorAll('.repere-guide').forEach((e) => e.remove()));
    console.log(nom);
  }
  // Amene un element sous l'en-tete fixe.
  const placerEnHaut = (selecteur, decalage = 125) =>
    page.evaluate(([s, d]) => {
      const element = [...document.querySelectorAll(s)].find((e) => e.getClientRects().length);
      window.scrollBy({ top: element.getBoundingClientRect().top - d, behavior: 'instant' });
    }, [selecteur, decalage]);

  // --- Se reperer ---------------------------------------------------------
  await choisirTournoi(1, 'adultes');
  await ouvrir('/');
  await capturer('reperes', ['.nav-principale', '.selecteur-rapide', '.recherche-joueur', '.nav-outils .bouton'], { zone: ['.entete'], marge: 0 });

  // --- Preparer -----------------------------------------------------------
  await ouvrir('/parametrage');
  await page.locator('#saisons > summary').click();
  await page.fill('#dateTour1', '2027-11-20');
  await page.fill('#lieuTour1', 'Salle des sports');
  await page.addStyleTag({ content: '#saisons h3 { visibility: hidden; }' }); // sinon coupe par le cadrage
  await placerEnHaut('#saisons form.formulaire', 160);
  await capturer('saison', ['#dateTour1', '#lieuTour1', '#nombreTablesTour1'], { zone: ['#saisons form.formulaire'], marge: 34, hauteurMax: 376 });

  await ouvrir('/joueurs');
  for (let i = 0; i < 4; i += 1) await page.locator('table tbody input[type=checkbox]').nth(i).check();
  await capturer('joueurs', ['a[href="/joueurs/import"]', 'table tbody input[type=checkbox]', 'button.succes[form="form-inscription-masse"]']);

  // --- Jour J -------------------------------------------------------------
  await ouvrir('/emargement');
  for (let i = 0; i < 5; i += 1) await cliquer(`.table-emargement tbody tr:nth-child(${i + 1}) .pastille-present`);
  await cliquer('.table-emargement tbody tr:nth-child(6) .pastille-potentiel');
  await cliquer('.table-emargement tbody tr:nth-child(7) .pastille-absent');
  await ouvrir('/emargement');
  await capturer('emargement', ['#recherche-emargement', '.table-emargement tbody tr:nth-child(1) .statut-toggle', 'form[action="/emargement/tout-present"] button']);

  await cliquer('.table-emargement tbody tr:nth-child(6) .pastille-present');
  await envoyer('/emargement/tout-present');
  await ouvrir('/poules');
  await page.evaluate(() => window.scrollTo(0, 130));
  await capturer('tirage-choix', ['form[action="/poules/1/generer"] input[type=radio]', 'form[action="/poules/1/generer"] button[type=submit]'], { zone: ['#bloc-poule-1'] });
  await cliquer('form[action="/poules/1/generer"] button[type=submit]');
  await placerEnHaut('form[action="/poules/1/valider"]', 150);
  await capturer('tirage-valider', ['.joueur-poule[draggable]', 'form[action="/poules/1/valider"] button']);

  for (const [tournoi, nombrePoules] of [[2, 6], [3, 4], [4, 3]]) await envoyer(`/poules/${tournoi}/generer`, { nombrePoules });
  for (const tournoi of [1, 2, 3, 4]) await envoyer(`/poules/${tournoi}/valider`);
  await ouvrir('/poules');
  await placerEnHaut('#bloc-poule-1', 125);
  await capturer('feuilles', ['#bloc-poule-1 a[href*="feuilles"]'], { zone: ['#bloc-poule-1'], hauteurMax: 330 });

  await ouvrir('/pilotage');
  await placerEnHaut('.pilotage-colonnes');
  await capturer('pilotage-lancer', ['form[action="/pilotage/remplir"] button', '#table-1 footer .bouton']);
  await cliquer('form[action="/pilotage/remplir"] button');
  await ouvrir('/pilotage');
  await placerEnHaut('.pilotage-colonnes');
  await capturer('pilotage-poules', ['#table-1 [data-ouvrir^="dialog-classement"]', '#table-1 [data-ouvrir^="dialog-indispo"]', 'aside .carte']);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await ouvrir('/affichage');
  await page.waitForTimeout(1000);
  await capturer('ecran-salle');
  await page.setViewportSize({ width: 1280, height: 820 });

  await ouvrir('/pilotage');
  await page.locator('#table-1 [data-ouvrir^="dialog-classement"]').click();
  for (const i of [1, 0, 3]) await page.locator('dialog[open] [data-toucher]').nth(i).click();
  await capturer('classement', ['dialog[open] .liste-classement-poule', 'dialog[open] .form-valider-classement button[type=submit]'], { zone: ['dialog[open]'], marge: 26 });

  const classerPoules = async (nombre) => {
    for (let i = 0; i < nombre; i += 1) {
      const formulaire = await page.evaluate(() => {
        const f = document.querySelector('dialog[id^="dialog-classement"] .form-valider-classement');
        if (!f) return null;
        return { chemin: f.getAttribute('action'), pouleId: f.pouleId.value, ordre: [...f.querySelectorAll('[data-joueur-id]')].map((e) => e.dataset.joueurId).join() };
      });
      if (!formulaire) return;
      await envoyer(formulaire.chemin, { pouleId: formulaire.pouleId, ordre: formulaire.ordre });
      await ouvrir('/pilotage');
    }
  };
  await classerPoules(7);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.addStyleTag({ content: 'h1, .pilotage-colonnes { visibility: hidden; }' }); // sinon coupes par le cadrage
  await capturer('pilotage-reste', ['.pilotage-prets', '.pilotage-jetons', '.pilotage-suivi-tableau .pilotage-tours', '.pilotage-suivi-nom .onglet-oeil'], { zone: ['.pilotage-prets', '.pilotage-avancement'], marge: 34 });
  await classerPoules(99);
  await envoyer('/pilotage/remplir');
  await ouvrir('/pilotage');
  await placerEnHaut('.pilotage-colonnes');
  await capturer('pilotage-matchs', ['#table-1 .pilotage-bouton-vainqueur', '#table-1 .pilotage-forfait', 'aside .carte']);

  const gagner = async () => {
    const chemins = await page.evaluate(() => [...new Set([...document.querySelectorAll('form[action$="/gagnant"]')].map((f) => f.getAttribute('action')))]);
    for (const chemin of chemins) await envoyer(chemin, { gagnant: 'joueur1' });
    await ouvrir('/pilotage');
    return chemins.length;
  };
  await gagner();
  await ouvrir('/tableaux');
  await placerEnHaut('.onglets-categories', 120);
  await capturer('tableaux', ['[data-groupe="bracket-1"] [data-cible="bas"]', 'a[href$="/imprimer"]']);
  await ouvrir('/pilotage');
  while (await gagner()) await envoyer('/pilotage/remplir');

  // --- Apres --------------------------------------------------------------
  await ouvrir('/resultats');
  await capturer('resultats', ['a[href*="classement"]']);
  await ouvrir('/documents');
  await capturer('documents', ['form[action="/documents/export-tout"] button', 'main table tbody tr td:nth-child(2)', 'main a[href*="presences-tresoriere"]'], { zone: ['main'], hauteurMax: 700 });
  await ouvrir('/parametrage');
  await page.locator('#sauvegardes > summary').click();
  await placerEnHaut('#sauvegardes', 125);
  await capturer('sauvegardes', ['form[action="/parametrage/sauvegardes"] button', 'form[action="/parametrage/sauvegardes/second-support"]'], { zone: ['#sauvegardes'], hauteurMax: 420 });

  // --- 2nd tour -----------------------------------------------------------
  await choisirTournoi(2, 'adultes');
  await ouvrir('/joueurs/reprise');
  await page.locator('.case-reprise').nth(0).check();
  await page.locator('.case-reprise').nth(2).check();
  await capturer('reprise', ['#form-reprise table', '#form-reprise button[type=submit]']);
  await page.evaluate(() => document.querySelectorAll('.case-reprise').forEach((c) => { c.checked = true; }));
  await cliquer('#form-reprise button[type=submit]');
  await ouvrir('/joueurs');
  // Deux adultes de la 1re categorie qui n'etaient pas au 1er tour.
  await page.evaluate(() => [...document.querySelectorAll('table tbody tr')]
    .filter((ligne) => {
      const cellules = [...ligne.cells].map((c) => c.textContent.trim());
      return Number(cellules[6]) < 2000 && cellules[8] === '95 - 90 - 85' && !ligne.querySelector('.badge');
    })
    .slice(0, 2)
    .forEach((ligne) => { ligne.querySelector('input[type=checkbox]').checked = true; }));
  await cliquer('button.succes[form="form-inscription-masse"]');
  await envoyer('/emargement/tout-present');
  await ouvrir('/poules');
  await cliquer('form[action$="/generer"] button[type=submit]');
  await placerEnHaut('.serpent', 125);
  await page.locator('.serpent-a-placer input.serpent-rang').first().fill('3');
  await page.locator('.serpent-a-placer input.serpent-rang').first().press('Enter');
  await placerEnHaut('.serpent', 125);
  await capturer('serpent', ['.serpent-attente', '.serpent-liste .serpent-nouveau', '.serpent-apercu']);

  await navigateur.close();
}

main().catch((erreur) => {
  console.error(erreur);
  process.exit(1);
});

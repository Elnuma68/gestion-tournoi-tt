const test = require('node:test');
const assert = require('node:assert/strict');
const { db, tournoi, TOURNOI_ID, creerJoueursPresents, servir } = require('./preparation');
const { construireDonneesPilotage } = require('../src/services/pilotageService');
const protectionService = require('../src/services/protectionService');

const phase = db.prepare('SELECT * FROM phases WHERE id = ?').get(tournoi.phase_id);
const locals = { phaseActif: { ...phase, competition_nom: 'Test' }, groupeActif: 'adultes', versionApp: 'test', anneeCopyright: 2026 };
const routeurs = Object.fromEntries(['pilotage', 'poules', 'tables', 'tableaux', 'emargement'].map((r) => [`/${r}`, require(`../src/routes/${r}`)]));
const RETOUR = { retour: '/pilotage' };

const donnees = () => construireDonneesPilotage(phase, 'classement');
const enAttente = (type) => donnees().attenteParCategorie.flatMap((c) => c[type]);
const joueursPoule = (id) => db.prepare('SELECT joueur_id FROM poule_joueurs WHERE poule_id = ? ORDER BY position').all(id).map((l) => l.joueur_id);

async function avecTournoi(nombre, nombrePoules, action) {
  creerJoueursPresents(nombre);
  await servir(routeurs, null, locals, async (envoyer, lire) => {
    const agir = async (chemin, corps) => {
      const reponse = await envoyer(chemin, { ...RETOUR, ...corps });
      assert.equal(reponse.status, 302);
      return decodeURIComponent(reponse.headers.get('location'));
    };
    const classer = (id, ordre = joueursPoule(id)) => agir(`/poules/${TOURNOI_ID}/classement`, { pouleId: id, ordre: ordre.join(',') });
    await envoyer(`/poules/${TOURNOI_ID}/generer`, { nombrePoules });
    await action({ envoyer, lire, agir, classer });
  });
}
const valider = (envoyer) => envoyer(`/poules/${TOURNOI_ID}/valider`);

test('un tournoi se joue entierement depuis la page Pilotage', async () => {
  await avecTournoi(16, 4, async ({ envoyer, lire, agir, classer }) => {
    // Tirage en brouillon : rien a demarrer, mais une alerte.
    assert.equal(donnees().nbEnAttente, 0);
    assert.match(donnees().alertes[0].texte, /tirage pas encore validé/);
    await valider(envoyer);
    assert.equal(donnees().alertes.length, 0);

    for (const poule of enAttente('poules')) {
      assert.equal(await agir('/tables/assigner', { tournoiId: TOURNOI_ID, pouleId: poule.id }), '/pilotage');
      assert.ok((await lire('/pilotage')).includes(`dialog-classement-${poule.id}`));
      assert.equal(donnees().tablesLibres.length, 15);
      assert.equal(await classer(poule.id), '/pilotage');
      assert.equal(donnees().tablesLibres.length, 16, 'la table est liberee');
    }

    let joues = 0;
    for (let matchs = enAttente('matchs'); matchs.length; matchs = enAttente('matchs')) {
      const chemin = `/tableaux/${TOURNOI_ID}/matchs/${matchs[0].id}`;
      assert.equal(await agir(`${chemin}/table`, { numeroTable: 7 }), '/pilotage');
      assert.equal(donnees().grille[6].matchs[0].id, matchs[0].id);
      assert.ok((await lire('/pilotage')).includes(`action="${chemin}/gagnant"`));
      assert.equal(await agir(`${chemin}/gagnant`, { gagnant: 'joueur1' }), '/pilotage');
      assert.equal(donnees().derniersResultats[0].id, matchs[0].id);
      joues += 1;
    }
    assert.equal(joues, 14, '7 matchs dans chaque tableau de 8');
    assert.equal(donnees().tablesLibres.length, 16);
    assert.equal(donnees().derniersResultats.length, 10);
  });
});

test('un resultat ne se remplace pas, et son annulation libere le match suivant', async () => {
  await avecTournoi(8, 2, async ({ envoyer, agir, classer }) => {
    await valider(envoyer);
    for (const poule of enAttente('poules')) await classer(poule.id);
    const demies = enAttente('matchs').filter((m) => m.type_bracket === 'haut');
    const url = (m) => `/tableaux/${TOURNOI_ID}/matchs/${m.id}`;
    for (const m of demies) await agir(`${url(m)}/gagnant`, { gagnant: 'joueur1' });
    const finale = enAttente('matchs').find((m) => m.type_bracket === 'haut');
    await agir(`${url(finale)}/table`, { numeroTable: 3 });

    assert.equal(await agir(`${url(demies[0])}/gagnant`, { gagnant: 'joueur1' }), '/pilotage', 'double-clic sans effet');
    assert.equal((await envoyer(`${url(demies[0])}/gagnant`, { gagnant: 'joueur2' })).status, 400);
    assert.equal(donnees().grille[2].matchs.length, 1);

    assert.equal(await agir(`${url(demies[0])}/annuler`), '/pilotage');
    assert.equal(donnees().tablesLibres.length, 16);
    assert.ok(enAttente('matchs').some((m) => m.id === demies[0].id));
  });
});

test('un classement annule se ressaisit, mot de passe compris, et les refus sont expliques', async () => {
  await avecTournoi(8, 2, async ({ envoyer, lire, agir, classer }) => {
    await valider(envoyer);
    const [poule, autre] = enAttente('poules');
    await classer(poule.id);
    assert.equal(donnees().derniersResultats[0].annulable, true);
    await agir(`/poules/${TOURNOI_ID}/classement/${poule.id}/annuler`);
    assert.equal(donnees().derniersResultats.length, 0);
    // Ses qualifies ont quitte le tableau : la poule redevient a classer.
    assert.deepEqual(donnees().alertes, []);
    assert.ok(enAttente('poules').some((p) => p.id === poule.id));

    protectionService.activer('secret');
    try {
      assert.doesNotMatch(await lire('/pilotage'), /data-protege hx-confirm="Cette poule a deja/);
      assert.equal(await classer(poule.id), '/pilotage');
      // Corriger une poule deja classee regenere le tableau : mot de passe.
      assert.match(await classer(poule.id), /^\/pilotage\?erreur=.*mot de passe/);
      const ordre = joueursPoule(poule.id).reverse();
      await agir(`/poules/${TOURNOI_ID}/classement`, { pouleId: poule.id, ordre: ordre.join(','), motDePasseProtection: 'secret' });
      assert.equal(donnees().alertes.length, 0);
    } finally {
      protectionService.desactiver();
    }

    const incertain = joueursPoule(autre.id)[0];
    await agir('/emargement/statut', { tournoiId: TOURNOI_ID, joueurId: incertain, champ: 'potentiel', valeur: 1 });
    assert.match(donnees().alertes[0].texte, /présence à confirmer/);
    assert.match(await classer(autre.id), /^\/pilotage\?erreur=/);
  });
});

test('les tables qui durent et les tables indisponibles occupees sont signalees', async () => {
  await avecTournoi(7, 2, async ({ envoyer, agir }) => {
    await valider(envoyer);
    const [a, b] = enAttente('poules').sort((x, y) => x.taille_poule - y.taille_poule);
    await agir('/tables/assigner', { tournoiId: TOURNOI_ID, pouleId: a.id, numeroTable: 1 });
    assert.match(await agir('/tables/assigner', { tournoiId: TOURNOI_ID, pouleId: b.id, numeroTable: 1 }), /^\/pilotage\?erreur=La table 1/);
    await agir('/tables/assigner', { tournoiId: TOURNOI_ID, pouleId: b.id, numeroTable: 2 });
    db.prepare("UPDATE affectations_table SET assigne_le = datetime('now', '-100 minutes')").run();
    // 100 min : trop long pour la poule de 3, normal pour celle de 4.
    assert.deepEqual(donnees().alertes.map((x) => x.lien), ['#table-1']);
    assert.match(donnees().alertes[0].texte, /1 h 40/);

    await agir('/tables/2/indisponible', { motif: 'soleil' });
    assert.ok(donnees().alertes.some((x) => /Table 2 indisponible/.test(x.texte)));
    await agir('/tables/2/disponible');
    assert.equal(donnees().alertes.length, 1);
  });
});

test('remplir les tables libres sert poules puis matchs, sans partage ni table indisponible', async () => {
  await avecTournoi(16, 4, async ({ envoyer, agir, classer }) => {
    await valider(envoyer);
    for (let n = 4; n <= 16; n += 1) await agir(`/tables/${n}/indisponible`, {}); // reste 3 tables pour 4 poules
    try {
      await agir('/pilotage/remplir');
      const occupees = donnees().grille.filter((t) => t.poules.length);
      assert.deepEqual(occupees.map((t) => [t.numero, t.poules.length]), [[1, 1], [2, 1], [3, 1]]);
      assert.equal(enAttente('poules').length, 1);
      for (const { poule } of donnees().poulesAClasser) await classer(poule.id);
      await agir('/pilotage/remplir');
      assert.equal(donnees().grille.filter((t) => t.matchs.length === 1).length, 3);
    } finally {
      for (let n = 4; n <= 16; n += 1) await agir(`/tables/${n}/disponible`, {});
    }
  });
});

test('un forfait se declare depuis le match, une seule fois', async () => {
  await avecTournoi(8, 2, async ({ envoyer, lire, agir, classer }) => {
    await valider(envoyer);
    for (const poule of enAttente('poules')) await classer(poule.id);
    const match = enAttente('matchs').find((m) => m.type_bracket === 'haut');
    assert.ok((await lire('/pilotage')).includes(`action="/tableaux/${TOURNOI_ID}/forfait"`));
    const forfait = { joueurId: match.joueur1_id, matchId: match.id };
    assert.equal(await agir(`/tableaux/${TOURNOI_ID}/forfait`, forfait), '/pilotage');
    assert.equal(donnees().derniersResultats[0].forfait_joueur_id, match.joueur1_id);
    assert.equal((await envoyer(`/tableaux/${TOURNOI_ID}/forfait`, forfait)).status, 400);
  });
});

test('le reste a jouer est exact des la validation du tirage, poules et tableaux meles', async () => {
  // Avant-tours, places vides face a face et poules de 3 compris.
  for (const [nombre, nombrePoules] of [[9, 3], [10, 3], [17, 5], [33, 9]]) {
    await avecTournoi(nombre, nombrePoules, async ({ envoyer, agir, classer }) => {
      await valider(envoyer);
      const suivi = () => donnees().avancement[0];
      const total = (champ) => suivi().tableaux.reduce((n, t) => n + t[champ], 0);
      const absent = joueursPoule(enAttente('poules')[0].id)[0];
      await agir('/emargement/statut', { tournoiId: TOURNOI_ID, joueurId: absent, champ: 'absent', valeur: 1 });
      const prevus = total('total');
      assert.equal(suivi().poulesRestantes, nombrePoules);

      let joues = 0;
      const jouerMatchsPrets = async (limite) => {
        for (let prets = donnees().matchsPrets; prets.length && limite > 0; prets = donnees().matchsPrets, limite -= 1) {
          await agir(`/tableaux/${TOURNOI_ID}/matchs/${prets[0].id}/gagnant`, { gagnant: 'joueur1' });
          joues += 1;
          assert.equal(total('total'), prevus, `${nombre} joueurs : le total ne bouge pas`);
          assert.equal(suivi().matchsRestants, prevus - joues);
        }
      };
      for (const { poule } of donnees().poulesAClasser) {
        await classer(poule.id, joueursPoule(poule.id).filter((id) => id !== absent));
        await jouerMatchsPrets(1); // les tableaux n'attendent pas la fin des poules
      }
      await jouerMatchsPrets(Infinity);
      assert.equal(joues, prevus);
      assert.equal(suivi().termine, true);
    });
  }
});

test('un match de tableau est annonce des que ses deux joueurs sont connus', async () => {
  await avecTournoi(16, 4, async ({ envoyer, lire, agir, classer }) => {
    await valider(envoyer);
    assert.doesNotMatch(await lire('/pilotage'), /class="pilotage-prets"/);
    const poules = enAttente('poules');
    let classees = 0;
    while (!donnees().matchsPrets.length) await classer(poules[classees++].id);
    assert.ok(classees < 4, 'sans attendre la derniere poule');
    const [premier] = donnees().matchsPrets;
    assert.equal(premier.nouveau, true);
    assert.match(await lire('/pilotage'), /peu(t|vent) démarrer/);
    assert.deepEqual(donnees().avancement[0].poules.map((p) => p.etat).sort(), [...Array(4 - classees).fill('attente'), ...Array(classees).fill('finie')]);

    db.prepare("UPDATE poules SET classee_le = strftime('%Y-%m-%d %H:%M:%f', 'now', '-20 minutes') WHERE classee_le IS NOT NULL").run();
    assert.deepEqual([donnees().matchsPrets[0].nouveau, donnees().matchsPrets[0].attente], [false, '20 min']);
    while (classees < 4) await classer(poules[classees++].id);
    const prets = donnees().matchsPrets;
    assert.equal(prets[0].nouveau, true, 'le dernier arrive en tete');
    assert.equal(prets.at(-1).nouveau, false);

    await agir(`/tableaux/${TOURNOI_ID}/matchs/${prets[0].id}/table`);
    assert.equal(donnees().matchsPrets.length, prets.length - 1);
    assert.equal(donnees().avancement[0].tableaux.reduce((n, t) => n + t.enCours, 0), 1);
  });
});

test('une categorie masquee n\'est plus proposee, mais ses matchs prets restent signales', async () => {
  await avecTournoi(16, 4, async ({ envoyer, lire, agir, classer }) => {
    await valider(envoyer);
    for (const poule of enAttente('poules').slice(0, 3)) await classer(poule.id);
    const prets = donnees().matchsPrets.length;
    assert.ok(prets > 0);
    const basculer = (id) => agir(`/poules/${id}/navigation/basculer`);
    try {
      assert.equal(await basculer(TOURNOI_ID), '/pilotage');
      assert.deepEqual([donnees().matchsPrets.length, donnees().nbEnAttente, donnees().avancement[0].masquee], [0, 0, true]);
      const page = await lire('/pilotage');
      assert.match(page, /class="pilotage-masquees"/);
      assert.match(page, new RegExp(`${prets} matchs? prêts?<`));
      await agir('/pilotage/remplir');
      assert.equal(donnees().tablesLibres.length, 16, 'rien n\'est lance dans une categorie masquee');

      const autres = db.prepare("SELECT t.id FROM tournois t JOIN categories c ON c.id = t.categorie_id WHERE t.phase_id = ? AND c.type = 'classement' AND t.id != ?").all(phase.id, TOURNOI_ID);
      for (const { id } of autres.slice(1)) await basculer(id);
      assert.equal(donnees().masquable, false);
      assert.match(await basculer(autres[0].id), /^\/pilotage\?erreur=Au moins une/);

      await basculer(TOURNOI_ID);
      assert.equal(donnees().matchsPrets.length, prets);
    } finally {
      db.prepare('UPDATE tournois SET masque_navigation = 0').run();
    }
  });
});

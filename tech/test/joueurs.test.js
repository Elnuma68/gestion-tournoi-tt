const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');
const { db, tournoi, creerJoueursPresents, servir } = require('./preparation');
const joueursDb = require('../src/db/requetes/joueurs');
const clubsDb = require('../src/db/requetes/clubs');
const { rechercherJoueurs } = require('../src/services/rechercheJoueurService');
const { parserFichierJoueurs, calculerDiffImport } = require('../src/services/joueursImportService');
const engagementsClubsService = require('../src/services/engagementsClubsService');
const { obtenirPhaseDetaillee } = require('../src/db/requetes/phases');

const locals = { cheminActuel: '/joueurs', anneeCopyright: 2026, versionApp: 'test', modeDemo: false, protectionActive: false, groupesParCompetitionNav: [], tablesLibresNav: null, alerteSauvegarde: null, phaseActif: obtenirPhaseDetaillee(tournoi.phase_id), groupeActif: 'adultes' };
const categories = require('../src/db/requetes/categories').listerCategories();
const saison = require('../src/db/requetes/saisons').listerSaisons()[0];
const fiche = (champs) => ({ numeroLicence: '7000001', nom: 'Martin', prenom: 'Léa', sexe: 'F', classement: '60', ...champs });
const surJoueurs = (action) => servir('/joueurs', require('../src/routes/joueurs'), locals, action);
const classeur = (lignes) => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(lignes), 'Joueurs');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
};
const importer = async (envoyer, contenu, nom = 'joueurs.xlsx') => {
  const corps = new FormData();
  corps.append('fichier', new Blob([contenu]), nom);
  return envoyer.fichier('/joueurs/import', corps);
};

test('la recherche ignore les accents et l\'ordre des mots', () => {
  const [id] = creerJoueursPresents(2);
  db.prepare("UPDATE joueurs SET nom = 'ÉTIENNE', prenom = 'Hélène' WHERE id = ?").run(id);
  const chercher = (texte) => rechercherJoueurs(tournoi.phase_id, texte).map((j) => j.nom);
  ['étienne', 'etienne', 'Hélène Étienne', 'helene eti'].forEach((texte) => assert.deepEqual(chercher(texte), ['ÉTIENNE'], texte));
  assert.deepEqual(chercher('zzz'), []);
});

test('une licence sans ses zeros designe le meme joueur', async () => {
  creerJoueursPresents(1);
  await surJoueurs(async (envoyer) => {
    await envoyer('/joueurs', fiche({ numeroLicence: '343862' }));
    assert.equal(joueursDb.obtenirJoueurParNumeroLicence('0343862').numero_licence, '0343862');

    // Fiche ancienne, enregistree avant que les zeros ne soient completes.
    db.prepare("UPDATE joueurs SET numero_licence = '343862' WHERE numero_licence = '0343862'").run();
    const page = await (await envoyer('/joueurs', fiche({ numeroLicence: '0343862', classement: '55' }))).text();
    assert.match(page, /appartient déjà à Martin/);
    await envoyer('/joueurs', fiche({ numeroLicence: '0343862', classement: '55', licenceConfirmee: '0343862' }));
    const fiches = db.prepare("SELECT numero_licence, classement FROM joueurs WHERE nom = 'Martin'").all();
    assert.deepEqual(fiches, [{ numero_licence: '0343862', classement: 55 }]);
  });
});

test('un joueur n\'est inscrit que par le bouton qui le dit, et les filtres sont conserves', async () => {
  creerJoueursPresents(1);
  const inscriptions = () => db.prepare("SELECT COUNT(*) AS n FROM inscriptions i JOIN joueurs j ON j.id = i.joueur_id WHERE j.nom = 'Martin'").get().n;
  const clubId = clubsDb.obtenirOuCreerClubParNom('TT Essai');
  await surJoueurs(async (envoyer, lire) => {
    const retour = 'recherche=mar&tri=club&ordre=desc';
    const reponse = await envoyer('/joueurs', fiche({ clubId, retour, action: 'enregistrer' }));
    assert.match(reponse.headers.get('location'), /^\/joueurs\?recherche=mar&tri=club&ordre=desc&enregistre=\d+$/);
    assert.equal(inscriptions(), 0);

    const autre = await envoyer('/joueurs', fiche({ numeroLicence: '7000002', clubId, action: 'autre' }));
    const page = await lire(autre.headers.get('location'));
    assert.match(page, /Martin Léa : fiche enregistrée\./);
    assert.match(page, new RegExp(`<option value="${clubId}" selected>`));
    assert.equal(inscriptions(), 0);

    const inscrit = await envoyer('/joueurs', fiche({ numeroLicence: '7000003', action: 'inscrire' }));
    assert.match(await lire(inscrit.headers.get('location')), /fiche enregistrée et joueur inscrit/);
    assert.equal(inscriptions(), 1);
  });
});

test('la famille se choisit par le nom d\'un parent', async () => {
  const [a] = creerJoueursPresents(2);
  const groupe = (licence) => joueursDb.obtenirJoueurParNumeroLicence(licence).groupe_familial;
  await surJoueurs(async (envoyer) => {
    await envoyer('/joueurs', fiche({ parent: 'Joueur1 Test (1000001)' }));
    assert.ok(groupe('7000001'));
    assert.equal(groupe('7000001'), joueursDb.obtenirJoueur(a).groupe_familial);

    const id = joueursDb.obtenirJoueurParNumeroLicence('7000001').id;
    await envoyer(`/joueurs/${id}`, fiche({ classement: '55' }));
    assert.ok(groupe('7000001'), 'modifier la fiche ne change pas la famille');
    assert.match(await (await envoyer(`/joueurs/${id}`, fiche({ parent: 'Inconnu' }))).text(), /Aucun joueur ne correspond/);
    await envoyer(`/joueurs/${id}`, fiche({ quitterFamille: 'on' }));
    assert.equal(groupe('7000001'), null);
  });
});

test('import : titres de colonnes courants, dates completes et numeros de ligne du tableur', () => {
  const { lignes, erreurs } = parserFichierJoueurs(
    classeur([
      ['Licenciés du club'],
      ['N° licence', 'NOM', 'Prénom', 'Sexe', 'Clt', 'Date de naissance'],
      [343862, 'DUPONT', 'MARIE', 'Femme', 65, 33212],
      [],
      ['7000002', 'DURAND', 'Paul', 'M', 'NC', '12/03/1990'],
      ['7000003', 'LEROY', 'Anne', 'X', 65, 1990],
    ]),
    'adultes', saison, categories
  );
  assert.deepEqual(lignes.map((l) => [l.numeroLicence, l.prenom, l.sexe, l.anneeNaissance]), [['0343862', 'Marie', 'F', 1990], ['7000002', 'Paul', 'H', 1990]]);
  assert.equal(erreurs.length, 1);
  assert.match(erreurs[0], /^Ligne 6 /);
});

test('import CSV : les accents sont lus en UTF-8 comme en encodage Windows', () => {
  const csv = 'Licence;Nom;Prénom;Sexe;Club\n7000001;LEFÈVRE;Zoé;F;TT Séléstat\n';
  [Buffer.from(csv, 'utf8'), Buffer.from(`\uFEFF${csv}`, 'utf8'), Buffer.from(csv, 'latin1')].forEach((contenu) => {
    const { lignes, erreurs } = parserFichierJoueurs(contenu, 'adultes', saison, categories);
    assert.deepEqual(erreurs, []);
    assert.deepEqual([lignes[0].nom, lignes[0].prenom, lignes[0].club], ['LEFÈVRE', 'Zoé', 'TT Séléstat']);
  });
});

test('import : les lignes correctes passent sans attendre les autres, et arrivent cochees', async () => {
  const [present] = creerJoueursPresents(1);
  await surJoueurs(async (envoyer, lire) => {
    const page = await (await importer(envoyer, classeur([
      ['Licence', 'Nom', 'Prénom', 'Sexe'],
      ['7000001', 'MARTIN', 'Léa', 'F'],
      ['7000002', 'DURAND', 'Paul', '?'],
    ]))).text();
    assert.match(page, /1 ligne\(s\) à corriger/);
    assert.doesNotMatch(page, /absent\(s\) du fichier/, 'aucune desinscription tant que le fichier est a corriger');
    assert.equal(joueursDb.obtenirJoueurParNumeroLicence('7000001'), undefined, 'rien avant la confirmation');

    const reponse = await envoyer('/joueurs/import/confirmer', { jeton: /name="jeton" value="([^"]+)"/.exec(page)[1] });
    const liste = await lire(reponse.headers.get('location'));
    const cases = liste.match(/class="case-joueur"[^>]*>/g);
    assert.equal(cases.length, 1);
    assert.match(cases[0], /checked/);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM inscriptions WHERE joueur_id != ?').get(present).n, 0, "l'import n'inscrit personne");
  });
});

test('import : une information absente du fichier ne vide pas la fiche', async () => {
  creerJoueursPresents(0);
  const clubId = clubsDb.obtenirOuCreerClubParNom('TT Essai');
  joueursDb.creerJoueur({ numeroLicence: '7000001', nom: 'MARTIN', prenom: 'Léa', sexe: 'F', classement: 60, clubId, groupeFamilial: 4, anneeNaissance: 1990 });
  await surJoueurs((envoyer) => importer(envoyer, classeur([['Licence', 'Nom', 'Prénom', 'Sexe'], [7000001, 'MARTIN', 'Lea', 'F']])));
  const { prenom, classement, club_id: club, groupe_familial: famille, annee_naissance: annee } = joueursDb.obtenirJoueurParNumeroLicence('7000001');
  assert.deepEqual([prenom, classement, club, famille, annee], ['Lea', 60, clubId, 4, 1990]);
});

test('import : deux fiches anciennes du meme numero, la bonne est mise a jour', () => {
  const diff = calculerDiffImport([{ id: 1, numero_licence: '0343862' }, { id: 2, numero_licence: '343862' }], [], [{ numeroLicence: '0343862' }]);
  assert.deepEqual(diff.aModifier.map((l) => l.id), [1]);
});

test('clubs : pas de doublon a une majuscule pres, et fusion des anciens', async () => {
  creerJoueursPresents(0);
  const garde = clubsDb.creerClub('TT Montfleury');
  assert.equal(clubsDb.obtenirOuCreerClubParNom('  tt  montfleury '), garde);
  const enTrop = clubsDb.creerClub('tt montfleury');
  assert.ok(clubsDb.listerClubsEnDouble().some((g) => g.length === 2));

  const joueurId = joueursDb.creerJoueur({ numeroLicence: '7000001', nom: 'MARTIN', prenom: 'Léa', sexe: 'F', clubId: enTrop });
  const deposer = (clubId, nom) => {
    const chemin = engagementsClubsService.cheminComplet(clubId, nom);
    fs.mkdirSync(path.dirname(chemin), { recursive: true });
    fs.writeFileSync(chemin, 'x');
    require('../src/db/requetes/engagementsClubs').enregistrerEngagement({ clubId, phaseId: tournoi.phase_id, groupe: 'adultes', nomFichierOriginal: nom, nomFichierStocke: nom });
  };
  deposer(enTrop, '1_a.pdf');
  deposer(garde, '2_b.pdf');
  await servir('/clubs', require('../src/routes/clubs'), locals, async (envoyer) => {
    const fusionner = () => envoyer('/clubs/fusionner', { sourceId: enTrop, cibleId: garde });
    assert.match(await (await fusionner()).text(), /ont chacun un document/);
    assert.ok(clubsDb.obtenirClub(enTrop));

    require('../src/db/requetes/engagementsClubs').supprimerEngagement(garde, tournoi.phase_id, 'adultes');
    assert.equal((await fusionner()).status, 302);
    assert.equal(clubsDb.obtenirClub(enTrop), undefined);
    assert.equal(joueursDb.obtenirJoueur(joueurId).club_id, garde);
    assert.ok(fs.existsSync(engagementsClubsService.cheminComplet(garde, '1_a.pdf')), 'le document a suivi');
    assert.match(await (await envoyer('/clubs', { nom: 'TT MONTFLEURY' })).text(), /existe déjà/);
  });
});

test('classement bloque apres un tirage valide, sauf correction volontaire', async () => {
  const ids = creerJoueursPresents(8); // classes 90
  const phases = require('../src/db/requetes/phases');
  const tour2 = phases.obtenirPhaseDetaillee(phases.obtenirPhaseSuivante(tournoi.phase_id).id);
  const id = ids[0];
  const { numero_licence: numeroLicence, nom, prenom } = joueursDb.obtenirJoueur(id);
  const saisie = (champs) => ({ numeroLicence, nom, prenom, sexe: 'H', ...champs });
  const classement = () => joueursDb.obtenirJoueur(id).classement;
  const codes = () => db.prepare('SELECT i.phase_id AS phase, c.nom FROM inscriptions i JOIN categories c ON c.id = i.categorie_id WHERE joueur_id = ? ORDER BY 1').all(id).map((i) => i.nom);

  // Avant tout tirage : libre, et l'inscription suit la categorie.
  await surJoueurs(async (envoyer) => {
    await envoyer(`/joueurs/${id}`, saisie({ classement: '80' }));
    assert.deepEqual([classement(), codes()], [80, ['80 - 75 - 70']]);
    await envoyer(`/joueurs/${id}`, saisie({ classement: '90' }));
    assert.deepEqual([classement(), codes()], [90, ['95 - 90 - 85']]);
  });
  await servir('/poules', require('../src/routes/poules'), locals, async (envoyer) => {
    await envoyer(`/poules/${tournoi.id}/generer`, { nombrePoules: 2 });
    await envoyer(`/poules/${tournoi.id}/valider`);
  });
  db.prepare('INSERT INTO inscriptions (competition_id, phase_id, categorie_id, joueur_id) VALUES (?, ?, ?, ?)').run(tour2.competition_id, tour2.id, tournoi.categorie_id, id);

  await servir('/joueurs', require('../src/routes/joueurs'), { ...locals, phaseActif: tour2 }, async (envoyer, lire) => {
    assert.match(await lire(`/joueurs/${id}/modifier`), /name="classement" required disabled/);
    // Liste grisee : rien n'est transmis, le reste de la fiche s'enregistre.
    await envoyer(`/joueurs/${id}`, saisie({ prenom: 'Autre' }));
    assert.deepEqual([joueursDb.obtenirJoueur(id).prenom, classement()], ['Autre', 90]);
    for (const change of [{ classement: '80' }, { sexe: 'F' }]) {
      assert.match(await (await envoyer(`/joueurs/${id}`, saisie(change))).text(), /est bloqué depuis le/);
    }
    assert.deepEqual([classement(), joueursDb.obtenirJoueur(id).sexe], [90, 'H']);

    // Import : le classement du fichier est ignore et signale.
    const reponse = await importer(envoyer, classeur([['Licence', 'Nom', 'Prénom', 'Sexe', 'Classement'], ...ids.map((x) => { const j = joueursDb.obtenirJoueur(x); return [j.numero_licence, j.nom, j.prenom, 'H', x === id ? 80 : 90]; })]));
    assert.equal(classement(), 90);
    const page = await lire(reponse.headers.get('location'));
    assert.match(page, /1 classement\(s\) non modifié\(s\)/);

    // Correction : le 1er tour garde sa categorie, le 2nd suit la nouvelle.
    await envoyer(`/joueurs/${id}`, saisie({ classement: '80', corrigerClassement: 'on' }));
    assert.deepEqual([classement(), codes()], [80, ['95 - 90 - 85', '80 - 75 - 70']]);
  });
});

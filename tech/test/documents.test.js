// Page Documents : exports groupes, classeur Excel, presents par club.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { db, dossier, tournoi, TOURNOI_ID, creerJoueursPresents, servir } = require('./preparation');
const XLSX = require('xlsx');
const presencesClubsService = require('../src/services/presencesClubsService');
const exportExcelService = require('../src/services/exportExcelService');
const pdfService = require('../src/services/pdfService');
const phasesDb = require('../src/db/requetes/phases');
const tableauxDb = require('../src/db/requetes/tableaux');
const matchsTableauDb = require('../src/db/requetes/matchsTableau');

const phaseActif = db.prepare('SELECT * FROM phases WHERE id = ?').get(tournoi.phase_id);
const competitionId = phaseActif.competition_id;
const clubId = (nom) => Number(db.prepare('INSERT INTO clubs (nom) VALUES (?)').run(nom).lastInsertRowid);

test('les presents sont comptes par club et par tour, absents exclus', () => {
  const [a, b, c, d] = creerJoueursPresents(4);
  const [alpha, beta] = [clubId('Alpha'), clubId('Beta')];
  db.prepare('UPDATE joueurs SET club_id = ? WHERE id IN (?, ?, ?)').run(alpha, a, b, c);
  db.prepare('UPDATE joueurs SET club_id = ? WHERE id = ?').run(beta, d);
  db.prepare('UPDATE presences SET present = 0, absent = 1 WHERE joueur_id = ?').run(c);

  const phases = phasesDb.listerPhasesParCompetition(competitionId);
  const lignes = presencesClubsService.listerLignes(phases);
  const effectifs = presencesClubsService.compterPresents(phases, lignes);
  assert.deepEqual(effectifs.clubs.map((l) => [l.club, l.total]), [['Alpha', 2], ['Beta', 1]]);
  assert.equal(effectifs.total, 3);

  const { toursJoues, clubs } = presencesClubsService.listerPresentsParClub(phases, lignes);
  assert.deepEqual(toursJoues, ['1er tour'], 'un tour pas encore emarge est omis');
  assert.deepEqual(clubs.map((l) => [l.club, l.joueurs.map((j) => j.nom)]), [['Alpha', ['Joueur1', 'Joueur2']], ['Beta', ['Joueur4']]]);

  const classeur = XLSX.read(exportExcelService.genererClasseur(competitionId));
  assert.deepEqual(classeur.SheetNames, ['Inscrits', 'Présents par club', 'Classements', 'Classement cumulé']);
  assert.equal(XLSX.utils.sheet_to_json(classeur.Sheets.Inscrits).length, 4, 'les absents restent dans les inscrits');
});

test('les inscrits d\'un tour, une page par club ou un seul club', async () => {
  const [a, b, c] = creerJoueursPresents(3);
  const [gamma, delta] = [clubId('Gamma'), clubId('Delta')];
  db.prepare('UPDATE joueurs SET club_id = ? WHERE id IN (?, ?)').run(gamma, a, b);
  db.prepare('UPDATE joueurs SET club_id = ? WHERE id = ?').run(delta, c);
  db.prepare('UPDATE presences SET present = 0, absent = 1 WHERE joueur_id = ?').run(b);

  const effectifs = (clubs) => clubs.map((l) => [l.club, l.joueurs.length]);
  const clubs = presencesClubsService.grouperInscritsParClub(phaseActif);
  assert.deepEqual(effectifs(clubs.filter((l) => ['Gamma', 'Delta'].includes(l.club))), [['Delta', 1], ['Gamma', 2]], 'un absent reste inscrit');
  assert.deepEqual(effectifs(presencesClubsService.grouperInscritsParClub(phaseActif, delta)), [['Delta', 1]]);

  await servir('/documents', require('../src/routes/documents'), { phaseActif, groupeActif: 'adultes' }, async (envoyer, lire) => {
    assert.match(await lire(`/documents/inscrits/${phaseActif.id}?clubId=${delta}`), /^%PDF/);
  });
});

test('tout exporter : un sous-dossier par categorie, sans classement avant la fin', async () => {
  creerJoueursPresents(4);
  await servir('/documents', require('../src/routes/documents'), { phaseActif, groupeActif: 'adultes' }, async (envoyer) => {
    const reponse = await envoyer('/documents/export-tout');
    const retour = new URL(reponse.headers.get('location'), 'http://x').searchParams;
    const { nom } = db.prepare('SELECT nom FROM categories WHERE id = ?').get(tournoi.categorie_id);
    assert.equal(retour.get('enCours'), nom);
    const fichiers = fs.readdirSync(retour.get('dossier'), { recursive: true }).filter((f) => f.endsWith('.pdf'));
    assert.equal(fichiers.length, Number(retour.get('nombre')));
    assert.ok(fichiers.every((f) => path.dirname(f) === nom), 'seule la categorie qui a des inscrits est exportee');
    assert.ok(!fichiers.some((f) => f.includes('Classement')));
    assert.ok(retour.get('dossier').startsWith(path.join(dossier, 'data', 'restitution')));
  });
});

test('un nom de fichier dit de quel document, categorie et tour il s\'agit', () => {
  const nom = pdfService.nomFichierDocument('Classement', { categorie_nom: '95 - 90 - 85', phase_nom: '1er tour', phase_date: '2026-10-10' });
  assert.equal(nom, 'Classement - 95-90-85 - 1er tour - 10-10-2026.pdf');
});

test('"Lancer et imprimer" donne une table differente a chaque match coche', async () => {
  const [a, b, c, d] = creerJoueursPresents(4);
  const tableauId = tableauxDb.creerTableau(TOURNOI_ID, 'haut', 4);
  const creer = (position, j1, j2) =>
    Number(
      db
        .prepare('INSERT INTO matchs_tableau (tableau_id, tour, position_dans_tour, joueur1_id, joueur2_id) VALUES (?, 1, ?, ?, ?)')
        .run(tableauId, position, j1, j2).lastInsertRowid
    );
  const matchs = [creer(1, a, b), creer(2, c, d)];
  await servir('/tableaux', require('../src/routes/tableaux'), {}, async (envoyer) => {
    const reponse = await envoyer(`/tableaux/${TOURNOI_ID}/imprimer`, [...matchs.map((id) => ['matchIds', id]), ['lancer', '1']]);
    assert.equal(reponse.status, 200);
    assert.equal(reponse.headers.get('content-type'), 'application/pdf');
    await reponse.arrayBuffer();
    const tables = matchs.map((id) => matchsTableauDb.obtenirMatch(id).numero_table);
    assert.ok(tables.every(Boolean));
    assert.notEqual(tables[0], tables[1]);
    const actifs = matchsTableauDb.listerJoueursActifsTournoi(TOURNOI_ID);
    assert.equal(actifs.length, 4);
    assert.ok(actifs.every((j) => 'club_nom' in j && j.classement), 'classement et club pour la liste des forfaits');
  });
});

// Resultats et donnees qui pouvaient etre fausses ou perdues sans message
// (points "importants" de l'audit).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { db, dossier, tournoi, TOURNOI_ID, creerJoueursPresents, servir } = require('./preparation');

const tournoisDb = require('../src/db/requetes/tournois');
const classementTournoiService = require('../src/services/classementTournoiService');

const locals = {
  phaseActif: db.prepare('SELECT * FROM phases WHERE id = ?').get(tournoi.phase_id),
  groupeActif: 'adultes',
  // Attendus par l'en-tete et le pied de page (cf. server.js).
  tablesLibresNav: null, groupesParCompetitionNav: [], protectionActive: false, versionApp: 'test', anneeCopyright: 2026,
};
const une = (sql, ...params) => db.prepare(sql).get(...params);

function application() {
  const routeur = require('express').Router();
  ['poules', 'tableaux', 'joueurs', 'clubs'].forEach((nom) => routeur.use(`/${nom}`, require(`../src/routes/${nom}`)));
  return routeur;
}

const avecApplication = (action) => servir('/', application(), locals, action);

const listerPoules = (tournoiId) => db.prepare('SELECT id FROM poules WHERE tournoi_id = ? ORDER BY numero').all(tournoiId).map((p) => p.id);
const classerPoule = (envoyer, pouleId, tournoiId = TOURNOI_ID) => {
  const ordre = db.prepare('SELECT joueur_id FROM poule_joueurs WHERE poule_id = ? ORDER BY position').all(pouleId).map((l) => l.joueur_id);
  return envoyer(`/poules/${tournoiId}/classement`, { pouleId, ordre: ordre.join(',') });
};

const matchJouable = (tournoiId) =>
  une(
    `SELECT m.*, t.type_bracket FROM matchs_tableau m JOIN tableaux t ON t.id = m.tableau_id
     WHERE t.tournoi_id = ? AND m.vainqueur_id IS NULL AND m.joueur1_id IS NOT NULL AND m.joueur2_id IS NOT NULL
     ORDER BY t.type_bracket DESC, m.tour, m.id`,
    tournoiId
  );

async function preparerPoules(envoyer, nombrePoules, tournoiId = TOURNOI_ID) {
  await envoyer(`/poules/${tournoiId}/generer`, { nombrePoules });
  await envoyer(`/poules/${tournoiId}/valider`);
}

async function classerToutesLesPoules(envoyer, tournoiId = TOURNOI_ID) {
  for (const id of listerPoules(tournoiId)) await classerPoule(envoyer, id, tournoiId);
}

async function jouerTableaux(envoyer, tournoiId = TOURNOI_ID) {
  for (let m = matchJouable(tournoiId); m; m = matchJouable(tournoiId)) {
    await envoyer(`/tableaux/${tournoiId}/matchs/${m.id}/gagnant`, { gagnant: 'joueur1' });
  }
}

test('annuler un forfait rend sa place au joueur', async () => {
  creerJoueursPresents(8);
  await avecApplication(async (envoyer) => {
    await preparerPoules(envoyer, 2);
    await classerToutesLesPoules(envoyer);
    const match = matchJouable(TOURNOI_ID);
    const forfait = () => une('SELECT forfait FROM presences WHERE joueur_id = ?', match.joueur1_id).forfait;

    await envoyer(`/tableaux/${TOURNOI_ID}/forfait`, { joueurId: match.joueur1_id });
    assert.equal(forfait(), 1);
    await envoyer(`/tableaux/${TOURNOI_ID}/matchs/${match.id}/annuler`);
    assert.equal(forfait(), 0);
    assert.equal(une('SELECT forfait_joueur_id AS f FROM matchs_tableau WHERE id = ?', match.id).f, null);

    await jouerTableaux(envoyer);
    const premier = classementTournoiService.calculerEtEnregistrerClassement(tournoisDb.obtenirTournoi(TOURNOI_ID))[0];
    assert.equal(premier.joueur.id, match.joueur1_id, 'il gagne tous ses matchs : premier');
  });
});

test("annuler un match leve aussi le forfait declare au tour suivant", async () => {
  creerJoueursPresents(8);
  await avecApplication(async (envoyer) => {
    await preparerPoules(envoyer, 2);
    await classerToutesLesPoules(envoyer);
    const demi1 = matchJouable(TOURNOI_ID);
    await envoyer(`/tableaux/${TOURNOI_ID}/matchs/${demi1.id}/gagnant`, { gagnant: 'joueur1' });
    const demi2 = matchJouable(TOURNOI_ID);
    assert.equal(demi2.tableau_id, demi1.tableau_id);
    await envoyer(`/tableaux/${TOURNOI_ID}/matchs/${demi2.id}/gagnant`, { gagnant: 'joueur1' });
    await envoyer(`/tableaux/${TOURNOI_ID}/forfait`, { joueurId: demi2.joueur1_id });
    await envoyer(`/tableaux/${TOURNOI_ID}/matchs/${demi1.id}/annuler`);
    assert.equal(une('SELECT COUNT(*) AS n FROM presences WHERE forfait = 1').n, 0);
  });
});

test('un resultat deja saisi ne change pas depuis une page perimee', async () => {
  creerJoueursPresents(8);
  await avecApplication(async (envoyer) => {
    await preparerPoules(envoyer, 2);
    await classerToutesLesPoules(envoyer);
    const match = matchJouable(TOURNOI_ID);
    const gagner = (gagnant) => envoyer(`/tableaux/${TOURNOI_ID}/matchs/${match.id}/gagnant`, { gagnant });
    const vainqueur = () => une('SELECT vainqueur_id AS v FROM matchs_tableau WHERE id = ?', match.id).v;

    assert.equal((await gagner('joueur1')).status, 302);
    assert.equal((await gagner('joueur1')).status, 302, 'un double clic est sans effet');
    assert.equal((await gagner('joueur2')).status, 400);
    assert.equal(vainqueur(), match.joueur1_id);

    await envoyer(`/tableaux/${TOURNOI_ID}/matchs/${match.id}/annuler`);
    assert.equal((await gagner('joueur2')).status, 302);
    assert.equal(vainqueur(), match.joueur2_id);
  });
});

test('valider un tirage deja valide ne touche pas aux scores', async () => {
  creerJoueursPresents(8);
  await avecApplication(async (envoyer) => {
    await preparerPoules(envoyer, 2);
    await classerToutesLesPoules(envoyer);
    await jouerTableaux(envoyer);
    const scores = () => une('SELECT COUNT(*) AS n FROM matchs_tableau WHERE score1 IS NOT NULL').n;
    const avant = scores();
    assert.ok(avant > 0);

    assert.equal((await envoyer(`/poules/${TOURNOI_ID}/valider`)).status, 400);
    const joueurId = une('SELECT joueur_id AS id FROM poule_joueurs').id;
    assert.equal((await envoyer(`/poules/${TOURNOI_ID}/deplacer`, { joueurId, pouleCibleId: 'nouvelle' })).status, 400);
    assert.equal(scores(), avant);
  });
});

test('une poule annulee peut etre reclassee apres un match de tableau', async () => {
  creerJoueursPresents(20); // 5 poules : une partie des qualifies passe par un avant-tour
  await avecApplication(async (envoyer) => {
    await preparerPoules(envoyer, 5);
    await classerToutesLesPoules(envoyer);
    const pouleId = listerPoules(TOURNOI_ID)[0];
    const joueurs = db.prepare('SELECT joueur_id AS id FROM poule_joueurs WHERE poule_id = ?').all(pouleId).map((j) => j.id);
    const dansTableau = () =>
      une(`SELECT COUNT(*) AS n FROM matchs_tableau WHERE joueur1_id IN (${joueurs}) OR joueur2_id IN (${joueurs})`).n;

    await envoyer(`/poules/${TOURNOI_ID}/classement/${pouleId}/annuler`);
    assert.equal(dansTableau(), 0, 'ses qualifies quittent le tableau');
    assert.equal(tournoisDb.obtenirTournoi(TOURNOI_ID).statut, 'poules_en_cours');

    const match = matchJouable(TOURNOI_ID);
    await envoyer(`/tableaux/${TOURNOI_ID}/matchs/${match.id}/gagnant`, { gagnant: 'joueur1' });
    assert.equal((await classerPoule(envoyer, pouleId)).status, 302);
    assert.ok(dansTableau() >= 4);
    assert.equal(une('SELECT vainqueur_id AS v FROM matchs_tableau WHERE id = ?', match.id).v, match.joueur1_id, 'le match joue est conserve');
    assert.equal(tournoisDb.obtenirTournoi(TOURNOI_ID).statut, 'tableau_final');

    const refus = await classerPoule(envoyer, pouleId);
    assert.equal(refus.status, 400);
    assert.match(await refus.text(), /match du tableau final/);
  });
});

test('un joueur du tirage valide ne peut pas etre desinscrit', async () => {
  const [enTirage] = creerJoueursPresents(8);
  const inscription = (joueurId) => une('SELECT id FROM inscriptions WHERE joueur_id = ?', joueurId);
  const enPoule = (joueurId) => Boolean(une('SELECT 1 FROM poule_joueurs WHERE joueur_id = ?', joueurId));
  await avecApplication(async (envoyer) => {
    await envoyer(`/poules/${TOURNOI_ID}/generer`, { nombrePoules: 2 });
    assert.equal((await envoyer(`/joueurs/inscriptions/${inscription(enTirage).id}/supprimer`)).status, 302);
    assert.equal(enPoule(enTirage), false, 'retire aussi du tirage en preparation');

    await envoyer(`/poules/${TOURNOI_ID}/valider`);
    const joueurId = une('SELECT joueur_id AS id FROM poule_joueurs').id;
    assert.equal((await envoyer(`/joueurs/inscriptions/${inscription(joueurId).id}/supprimer`)).status, 400);
    const masse = await envoyer('/joueurs/desinscriptions/masse', { joueurIds: joueurId });
    assert.match(masse.headers.get('location'), /inscriptions=0&conserves=1/);
    assert.ok(inscription(joueurId));
  });
});

test("une licence deja connue n'ecrase pas la fiche sans confirmation", async () => {
  const [id] = creerJoueursPresents(1);
  db.prepare('DELETE FROM inscriptions').run();
  const fiche = () => une('SELECT * FROM joueurs WHERE id = ?', id);
  const saisie = { numeroLicence: fiche().numero_licence, nom: 'Autre', prenom: 'Personne', sexe: 'F', classement: 50 };
  await avecApplication(async (envoyer) => {
    const reponse = await envoyer('/joueurs', saisie);
    const page = await reponse.text();
    assert.equal(reponse.status, 200);
    assert.ok(page.includes('Joueur1 → Autre') && page.includes('90 → 50'), 'les differences sont affichees');
    assert.equal(fiche().nom, 'Joueur1');

    await envoyer('/joueurs', { ...saisie, licenceConfirmee: '999' });
    assert.equal(fiche().nom, 'Joueur1', 'la confirmation ne vaut que pour cette licence');
    assert.equal((await envoyer('/joueurs', { ...saisie, licenceConfirmee: saisie.numeroLicence })).status, 302);
    assert.equal(fiche().nom, 'Autre');
  });
});

test('le cumul suit une correction du 1er tour', async () => {
  const ids = creerJoueursPresents(8);
  const phase2 = une('SELECT * FROM phases WHERE phase_precedente_id = ?', tournoi.phase_id);
  const tour2 = tournoisDb.obtenirTournoiParPhaseCategorie(phase2.id, tournoi.categorie_id);
  ids.forEach((id) => {
    db.prepare('INSERT INTO inscriptions (competition_id, phase_id, categorie_id, joueur_id) VALUES (?, ?, ?, ?)').run(phase2.competition_id, phase2.id, tournoi.categorie_id, id);
    db.prepare('INSERT INTO presences (tournoi_id, joueur_id, present) VALUES (?, ?, 1)').run(tour2.id, id);
  });
  const tour1 = tournoisDb.obtenirTournoi(TOURNOI_ID);

  await avecApplication(async (envoyer) => {
    await preparerPoules(envoyer, 2);
    await classerToutesLesPoules(envoyer);
    await jouerTableaux(envoyer);
    classementTournoiService.calculerEtEnregistrerClassement(tour1);
    assert.equal(classementTournoiService.calculerCumul(tour2), null, 'pas de cumul avant le tirage du 2nd tour');

    await preparerPoules(envoyer, 2, tour2.id);
    await classerToutesLesPoules(envoyer, tour2.id);
    await jouerTableaux(envoyer, tour2.id);

    const finale = une(
      `SELECT m.* FROM matchs_tableau m JOIN tableaux t ON t.id = m.tableau_id
       WHERE t.tournoi_id = ? AND t.type_bracket = 'haut' ORDER BY m.tour DESC LIMIT 1`,
      TOURNOI_ID
    );
    await envoyer(`/tableaux/${TOURNOI_ID}/matchs/${finale.id}/annuler`);
    await envoyer(`/tableaux/${TOURNOI_ID}/matchs/${finale.id}/gagnant`, { gagnant: 'joueur2' });

    const cumul = classementTournoiService.calculerCumul(tour2);
    const pointsTour1 = (id) => cumul.find((c) => c.joueur.id === id).details.find((d) => d.phaseNom === tour1.phase_nom).points;
    assert.equal(pointsTour1(finale.joueur2_id), 100);
    assert.equal(pointsTour1(finale.joueur1_id), 99);
  });
});

test('un club renomme garde ses documents', async () => {
  const clubsDb = require('../src/db/requetes/clubs');
  const engagementsDb = require('../src/db/requetes/engagementsClubs');
  const service = require('../src/services/engagementsClubsService');
  const clubId = Number(clubsDb.creerClub('Ancien nom'));
  clubsDb.creerClub('Voisin');
  const racine = path.join(dossier, 'data', 'documents_clubs');
  fs.mkdirSync(path.join(racine, 'Ancien nom'), { recursive: true });
  fs.writeFileSync(path.join(racine, 'Ancien nom', '1_fiche.pdf'), 'contenu');
  engagementsDb.enregistrerEngagement({
    clubId, phaseId: tournoi.phase_id, groupe: 'adultes', nomFichierOriginal: 'fiche.pdf', nomFichierStocke: '1_fiche.pdf', typeMime: 'application/pdf', tailleOctets: 7,
  });
  const lire = () => fs.readFileSync(service.cheminComplet(clubId, '1_fiche.pdf'), 'utf8');

  await avecApplication(async (envoyer) => {
    assert.equal((await envoyer(`/clubs/${clubId}`, { nom: 'Nouveau/nom' })).status, 302);
    assert.equal(lire(), 'contenu');
    assert.equal(fs.existsSync(path.join(racine, 'Ancien nom')), false);

    assert.equal((await envoyer(`/clubs/${clubId}`, { nom: 'Voisin' })).status, 400, 'nom deja pris');
    assert.equal(clubsDb.obtenirClub(clubId).nom, 'Nouveau/nom');
    assert.equal(lire(), 'contenu');
  });

  // Document reste dans l'ancien dossier (renomme avec une version anterieure) :
  // retrouve au demarrage suivant.
  clubsDb.modifierClub(clubId, 'Encore un nom', '');
  delete require.cache[require.resolve('../src/services/engagementsClubsService')];
  require('../src/services/engagementsClubsService');
  assert.equal(lire(), 'contenu');
});

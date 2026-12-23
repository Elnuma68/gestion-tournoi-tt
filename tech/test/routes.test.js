const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { db, dossier, tournoi, TOURNOI_ID, creerJoueursPresents, servir } = require('./preparation');
const { limiterAccesReseau } = require('../src/services/accesReseauService');

const compter = (table) => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;

test('un tirage annule peut etre regenere, un tirage valide est protege', async () => {
  creerJoueursPresents(16);
  await servir('/poules', require('../src/routes/poules'), {}, async (envoyer) => {
    const generer = () => envoyer(`/poules/${TOURNOI_ID}/generer`, { nombrePoules: 4 });
    assert.equal((await generer()).status, 302);
    await envoyer(`/poules/${TOURNOI_ID}/valider`);
    assert.equal(compter('tableaux'), 2);

    assert.equal((await generer()).status, 400);
    assert.equal((await envoyer(`/poules/${TOURNOI_ID}/tirage-initial/restaurer`)).status, 400);
    assert.equal(compter('tableaux'), 2, 'un tirage valide garde ses tableaux');

    await envoyer(`/poules/${TOURNOI_ID}/annuler-validation`);
    assert.equal(compter('tableaux'), 0);
    assert.equal((await generer()).status, 302);
    assert.equal((await envoyer(`/poules/${TOURNOI_ID}/tirage-initial/restaurer`)).status, 302);
    assert.equal(compter('poules'), 4);
    assert.equal(compter('poule_joueurs'), 16);
  });
});

test("un PDF impossible a remplacer n'arrete pas l'application", async () => {
  creerJoueursPresents(4);
  const phaseActif = db.prepare('SELECT * FROM phases WHERE id = ?').get(tournoi.phase_id);
  await servir('/documents', require('../src/routes/documents'), { phaseActif, groupeActif: 'adultes' }, async (envoyer) => {
    assert.equal((await envoyer('/documents/export-tout')).status, 302);

    // Un dossier a la place du PDF : l'ecriture echoue, comme un fichier verrouille.
    const restitution = path.join(dossier, 'data', 'restitution');
    const relatif = fs.readdirSync(restitution, { recursive: true }).find((f) => f.endsWith('.pdf'));
    const sousDossier = path.dirname(path.join(restitution, relatif));
    const pdf = path.basename(relatif);
    fs.rmSync(path.join(sousDossier, pdf));
    fs.mkdirSync(path.join(sousDossier, pdf));

    const reponse = await envoyer('/documents/export-tout');
    assert.equal(reponse.status, 500);
    assert.ok((await reponse.text()).includes(pdf), 'le message nomme le fichier a fermer');

    fs.rmdirSync(path.join(sousDossier, pdf));
    assert.equal((await envoyer('/documents/export-tout')).status, 302);
  });
});

function demander({ depuis = '192.168.1.50', methode = 'GET', chemin = '/', origine, cookies = {} }) {
  const entetes = { Host: '192.168.1.10:3001', Origin: origine };
  const req = {
    method: methode,
    path: chemin,
    cookies,
    socket: { remoteAddress: depuis, localAddress: '::ffff:192.168.1.10' },
    get: (nom) => entetes[nom],
  };
  let resultat = 'accepte';
  const res = {
    redirect: (cible) => { resultat = cible; },
    status: (code) => { resultat = code; return res; },
    type: () => res,
    send: () => res,
  };
  limiterAccesReseau(req, res, () => {});
  return resultat;
}

test("un autre appareil n'a acces qu'a l'ecran salle", () => {
  assert.equal(demander({ chemin: '/affichage' }), 'accepte');
  assert.equal(demander({ chemin: '/affichage', methode: 'HEAD' }), 'accepte');
  assert.equal(demander({ chemin: '/tournoi-actif/1/adultes', methode: 'POST' }), 'accepte');
  assert.equal(demander({ chemin: '/affichage-autre' }), '/tournoi-actif?retour=/affichage');
  assert.equal(demander({ chemin: '/joueurs', cookies: { phaseActifId: '1' } }), '/affichage');
  assert.equal(demander({ chemin: '/joueurs/vider', methode: 'POST' }), 403);
  assert.equal(demander({ chemin: '/parametrage/protection/desactiver', methode: 'POST' }), 403);
});

test("le PC de l'organisateur garde tous les acces, sauf depuis un autre site", () => {
  ['127.0.0.1', '::ffff:127.0.0.1', '::1', '::ffff:192.168.1.10'].forEach((depuis) => {
    assert.equal(demander({ depuis, chemin: '/joueurs/vider', methode: 'POST' }), 'accepte');
  });
  const local = { depuis: '127.0.0.1', chemin: '/joueurs/vider', methode: 'POST' };
  assert.equal(demander({ ...local, origine: 'http://192.168.1.10:3001' }), 'accepte');
  assert.equal(demander({ ...local, origine: 'http://autre-site.example' }), 403);
  assert.equal(demander({ ...local, origine: 'null' }), 403);
});

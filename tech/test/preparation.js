// Base SQLite jetable pour les tests : jamais la base de developpement ni la
// vraie base. A requerir AVANT tout module de src/.
const fs = require('fs');
const os = require('os');
const path = require('path');

const dossier = fs.mkdtempSync(path.join(os.tmpdir(), 'tournoi-test-'));
process.env.GESTION_TOURNOI_DOSSIER_BASE = dossier;

const db = require('../src/db/connexion');
db.pragma('synchronous = OFF'); // base jetable : inutile d'attendre le disque

process.on('exit', () => {
  db.close();
  fs.rmSync(dossier, { recursive: true, force: true });
});

require('../src/services/saisonService').genererSaisonTournoi({ anneeDebut: 2026, tour1: { nombreTables: 16 }, tour2: { nombreTables: 16 } });

const TOURNOI_ID = 1;
const tournoi = db.prepare('SELECT * FROM tournois WHERE id = ?').get(TOURNOI_ID);

// Repart de zero avec `nombre` joueurs inscrits et presents dans le tournoi 1.
function creerJoueursPresents(nombre) {
  require('../src/db/requetes/reinitialisation').viderDonneesSaufClubsEtTournois();
  const competitionId = db.prepare('SELECT competition_id AS id FROM phases WHERE id = ?').get(tournoi.phase_id).id;
  const ids = [];
  db.transaction(() => {
    for (let i = 1; i <= nombre; i += 1) {
      const id = Number(
        db.prepare("INSERT INTO joueurs (numero_licence, nom, prenom, sexe, classement) VALUES (?, ?, 'Test', 'H', 90)").run(String(1000000 + i), `Joueur${i}`)
          .lastInsertRowid
      );
      db.prepare('INSERT INTO inscriptions (competition_id, phase_id, categorie_id, joueur_id) VALUES (?, ?, ?, ?)').run(competitionId, tournoi.phase_id, tournoi.categorie_id, id);
      db.prepare('INSERT INTO presences (tournoi_id, joueur_id, present) VALUES (?, ?, 1)').run(TOURNOI_ID, id);
      ids.push(id);
    }
  })();
  return ids;
}

// Sert un routeur de l'application sur un port libre, le temps d'un test.
// `prefixe` peut etre un objet { prefixe: routeur } pour en servir plusieurs.
async function servir(prefixe, routeur, locals, action) {
  const express = require('express');
  const app = express();
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, '..', 'src', 'views'));
  app.locals.formaterClassement = require('../src/services/texteService').formaterClassement;
  app.use(express.urlencoded({ extended: true }));
  app.use((req, res, next) => {
    Object.assign(res.locals, locals);
    next();
  });
  const routeurs = typeof prefixe === 'string' ? { [prefixe]: routeur } : prefixe;
  Object.entries(routeurs).forEach(([chemin, r]) => app.use(chemin, r));
  const serveur = await new Promise((ok) => {
    const s = app.listen(0, '127.0.0.1', () => ok(s));
  });
  const envoyer = (chemin, corps = {}) =>
    fetch(`http://127.0.0.1:${serveur.address().port}${chemin}`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'HX-Request': 'true' }, // erreurs en texte simple
      body: new URLSearchParams(corps),
    });
  // Envoi d'un fichier : corps FormData, sans l'encodage de formulaire ci-dessus.
  envoyer.fichier = (chemin, body) => fetch(`http://127.0.0.1:${serveur.address().port}${chemin}`, { method: 'POST', redirect: 'manual', body });
  const lire = async (chemin) => (await fetch(`http://127.0.0.1:${serveur.address().port}${chemin}`)).text();
  try {
    await action(envoyer, lire);
  } finally {
    serveur.closeAllConnections();
    await new Promise((ok) => serveur.close(ok));
  }
}

module.exports = { db, dossier, tournoi, TOURNOI_ID, creerJoueursPresents, servir };

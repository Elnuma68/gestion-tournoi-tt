// ============================================================================
// Point d'entree de l'application de gestion de tournois de tennis de table.
// Demarre le serveur Express sur http://localhost:3001 et ouvre le
// navigateur par defaut automatiquement.
// ============================================================================

const path = require('path');
const express = require('express');
const cookieParser = require('cookie-parser');
const { exec } = require('child_process');
const db = require('./src/db/connexion');
const versionApp = require('./src/services/versionService').lireVersion();

const { modeDemo } = require('./src/db/cheminsBase');
const demoService = require('./src/services/demoService');

// Port distinct en demonstration : les deux applications peuvent etre
// ouvertes en meme temps sans se confondre.
const PORT = modeDemo ? 3002 : 3001;
demoService.preparerBaseDemo(); // sans effet hors mode demonstration

const app = express();

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'src', 'views'));
app.locals.formaterClassement = require('./src/services/texteService').formaterClassement;

app.use(cookieParser());
if (modeDemo) app.use(demoService.isolerCookies);
app.use(express.static(path.join(__dirname, 'src', 'public')));
// Avant toute lecture de formulaire : un autre appareil du reseau n'a acces
// qu'a l'ecran salle.
app.use(require('./src/services/accesReseauService').limiterAccesReseau);
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

// Tournoi actif = un tour (1er/2nd) x un groupe (Adultes/Jeunes), choisi en
// une seule fois par l'organisateur (2 cookies), puis applique automatiquement
// a toutes les pages sans avoir a le reselectionner. Le tournoi adulte et le
// tournoi jeune d'un meme tour sont completement scindes : un benjamin/
// poussin ne peut de toute facon jamais participer aux tournois adultes
// (cf. categorieService), donc il n'y a aucune raison de melanger les deux
// groupes sur un meme ecran.
const { obtenirPhaseDetaillee } = require('./src/db/requetes/phases');
const tournoiActifService = require('./src/services/tournoiActifService');
const tableService = require('./src/services/tableService');
const protectionService = require('./src/services/protectionService');
const sauvegardeService = require('./src/services/sauvegardeService');
const GROUPES_VALIDES = ['adultes', 'jeunes'];
// Duplique le mapping deja present dans plusieurs routes (tables.js,
// poules.js, ...) plutot que d'en faire une dependance partagee pour un seul
// usage supplementaire ici.
const TYPE_PAR_GROUPE_NAV = { adultes: 'classement', jeunes: 'age' };
app.use((req, res, next) => {
  const phaseActifId = req.cookies.phaseActifId ? Number(req.cookies.phaseActifId) : null;
  const groupeActif = GROUPES_VALIDES.includes(req.cookies.groupeActif) ? req.cookies.groupeActif : null;
  // Les deux cookies sont toujours poses ensemble (cf. tournoiActif.js) : si
  // l'un des deux manque (ex. ancien cookie residuel d'une version
  // precedente), on considere qu'aucun tournoi n'est actif plutot que de
  // deviner un groupe par defaut.
  if (phaseActifId && groupeActif) {
    res.locals.phaseActif = obtenirPhaseDetaillee(phaseActifId);
    res.locals.groupeActif = groupeActif;
  } else {
    res.locals.phaseActif = null;
    res.locals.groupeActif = null;
  }
  // Nombre de tables libres du tournoi actif, affiche dans le bandeau de nav
  // (cf. entete.ejs) — visible sur TOUTE page sans avoir a ouvrir le menu
  // Tables expres, pour savoir en un coup d'oeil combien de matchs peuvent
  // demarrer.
  res.locals.tablesLibresNav =
    res.locals.phaseActif && res.locals.groupeActif
      ? {
          libres: tableService.calculerTablesLibres(
            res.locals.phaseActif.id,
            TYPE_PAR_GROUPE_NAV[res.locals.groupeActif],
            res.locals.phaseActif.nombre_tables
          ).length,
          total: res.locals.phaseActif.nombre_tables,
        }
      : null;
  res.locals.cheminActuel = req.path;
  // Options du selecteur rapide de tournoi actif, dans le bandeau de nav
  // (cf. entete.ejs) — memes donnees que la page dediee /tournoi-actif.
  res.locals.groupesParCompetitionNav = tournoiActifService.construireGroupesParCompetition(null);
  // Protection par mot de passe des actions destructrices (cf.
  // protectionService) — expose globalement (toutes les pages, pas
  // seulement Parametrage) car les formulaires proteges vivent dans
  // plusieurs menus (Poules, Tableaux, Joueurs...), cf. public/js/protection.js.
  res.locals.protectionActive = protectionService.estActive();
  res.locals.alerteSauvegarde = sauvegardeService.obtenirAlerte();
  // Pied de page (cf. partials/pied.ejs) : version de package.json,
  // suivie du numero de fabrication dans l'exe (cf. versionService).
  res.locals.versionApp = versionApp;
  res.locals.modeDemo = modeDemo; // bandeau "MODE DEMONSTRATION"
  res.locals.anneeCopyright = new Date().getFullYear();
  next();
});

app.use('/', require('./src/routes/accueil'));
app.use('/tournoi-actif', require('./src/routes/tournoiActif'));
app.use('/parametrage', require('./src/routes/parametrage'));
app.use('/parametrage', require('./src/routes/placementsQualifies'));
app.use('/joueurs', require('./src/routes/joueurs'));
app.use('/clubs', require('./src/routes/clubs'));
app.use('/emargement', require('./src/routes/emargement'));
app.use('/pilotage', require('./src/routes/pilotage'));
app.use('/poules', require('./src/routes/poules'));
app.use('/tables', require('./src/routes/tables'));
app.use('/tableaux', require('./src/routes/tableaux'));
app.use('/resultats', require('./src/routes/resultats'));
app.use('/documents', require('./src/routes/documents'));
app.use('/statistiques', require('./src/routes/statistiques'));
app.use('/aide', require('./src/routes/aide'));
app.use('/affichage', require('./src/routes/affichageSalle'));
if (modeDemo) app.use('/demo', require('./src/routes/demo'));

// Page d'erreur generique (FR). Pas de code HTTP d'erreur volontairement :
// htmx n'echange le contenu que sur une reponse 2xx/3xx par defaut, un code
// 4xx/5xx ne s'afficherait jamais (silencieux) — sans navigateur/outil
// externe consommant ces codes, ce choix est sans risque.
app.use((err, req, res, next) => {
  console.error(err);
  res.render('erreur', { message: err.message, cheminActuel: req.path });
});

const serveur = app.listen(PORT, () => {
  const url = `http://localhost:${PORT}`;
  console.log(`Application de gestion de tournois (v${versionApp}) demarree sur ${url}`);

  const commandeOuverture =
    process.platform === 'win32' ? `start ${url}` : process.platform === 'darwin' ? `open ${url}` : `xdg-open ${url}`;
  exec(commandeOuverture, () => {});
});

// Sauvegarde automatique periodique : filet de securite pour une journee de
// tournoi entiere sans aucune action de l'utilisateur (le bouton manuel de
// Parametrage > Sauvegardes reste disponible en plus). VACUUM INTO ne
// bloque pas le serveur pendant l'ecriture (cf. sauvegardeService), donc
// sans risque de coupure perceptible pendant la saisie d'un score.
const INTERVALLE_SAUVEGARDE_AUTO_MS = 30 * 60 * 1000;
// Celle du lancement est deja prise, avant les migrations (cf. connexion.js).
sauvegardeService.finaliserSauvegardeDemarrage();
setInterval(() => sauvegardeService.creerSauvegardeAutomatique(), INTERVALLE_SAUVEGARDE_AUTO_MS);

// Fermeture propre de la base a l'arret (fenetre fermee, Ctrl+C, ou process
// tue proprement) : meme si le mode DELETE (cf. connexion.js) rend la base
// coherente apres chaque transaction sans fichier separe a reconcilier,
// fermer explicitement la connexion evite de laisser un fichier -journal
// residuel si une ecriture etait en cours pile a cet instant.
function arreterProprement() {
  try {
    db.close();
  } catch (erreur) {
    console.error('Erreur a la fermeture de la base :', erreur);
  }
  serveur.close(() => process.exit(0));
  // Filet de securite : si serveur.close() ne se termine pas rapidement
  // (requete bloquee), on force la sortie plutot que de rester accroche.
  setTimeout(() => process.exit(0), 2000).unref();
}

process.on('SIGINT', arreterProprement);
process.on('SIGTERM', arreterProprement);

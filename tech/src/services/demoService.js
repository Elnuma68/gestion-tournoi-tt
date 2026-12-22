// ============================================================================
// Service - Mode demonstration (GestionTournoi-Demo.bat, ou "npm run demo").
//
// Permet de repeter un tournoi complet avec des joueurs fictifs, sans jamais
// toucher a la vraie base : la separation des fichiers se fait dans
// db/cheminsBase.js (dossier demo/), ce service ne fait que remplir la base de
// demonstration, l'effacer sur demande et isoler ses cookies.
// ============================================================================

const fs = require('fs');
const db = require('../db/connexion');
const { modeDemo, cheminBase } = require('../db/cheminsBase');
const categoriesDb = require('../db/requetes/categories');
const clubsDb = require('../db/requetes/clubs');
const inscriptionsDb = require('../db/requetes/inscriptions');
const joueursDb = require('../db/requetes/joueurs');
const categorieService = require('./categorieService');
const saisonService = require('./saisonService');

// Code de sortie lu par GestionTournoi-Demo.bat : relancer l'application.
const CODE_RELANCE = 75;

const CLUBS = [
  'Raquette de Valmont', 'Ping Club des Tilleuls', 'TT Montfleury', 'AS Belleroche', 'Smash de Clairval',
  'Entente Rivebelle', 'Les Pongistes du Lac', 'US Hautebrise', 'TT Pierrefontaine', 'Amicale de Boisjoli',
];
const NOMS = [
  'ABRICOT', 'BOUQUET', 'CERISIER', 'DUCHEMIN', 'ECUREUIL', 'FOUGERE', 'GENTIANE', 'HIRONDELLE', 'JASMIN', 'LAVANDE',
  'MIRABELLE', 'NOISETIER', 'OLIVIER', 'PERVENCHE', 'QUETSCHE', 'ROMARIN', 'SAPINIERE', 'TOURNESOL', 'VERVEINE', 'BRUYERE',
  'CAPUCINE', 'EGLANTINE', 'FRAMBOISE', 'GROSEILLE', 'MARGUERITE', 'MUGUET', 'PEUPLIER', 'PRIMEVERE', 'SUREAU', 'TILLEUL',
  'COQUELICOT',
];
const PRENOMS = {
  H: ['Adrien', 'Bastien', 'Cédric', 'David', 'Étienne', 'Fabien', 'Guillaume', 'Hugo', 'Julien', 'Karim', 'Lucas', 'Mathieu', 'Nicolas'],
  F: ['Alice', 'Béatrice', 'Camille', 'Delphine', 'Élodie', 'Florence', 'Inès', 'Juliette', 'Léa', 'Manon', 'Nadia'],
};

// Effectifs volontairement irreguliers : poules de 3 et de 4, tableaux avec
// places vides — ce qui se presente un vrai jour de tournoi. `valeurs` est le
// classement AJUSTE (cf. categorieService) pour les adultes, l'age sinon.
const ADULTES = [
  { nombre: 34, valeurs: [95, 90, 85] },
  { nombre: 26, valeurs: [80, 75, 70] },
  { nombre: 17, valeurs: [65, 60] },
  { nombre: 13, valeurs: [55, 50] },
];
const JEUNES = [
  { nombre: 9, valeurs: [8, 9, 10] },
  { nombre: 12, valeurs: [11, 12] },
  { nombre: 15, valeurs: [13, 14] },
  { nombre: 11, valeurs: [15, 16] },
];
// Un joueur sur 15 reste a inscrire, pour s'exercer aussi a cette etape.
const UN_NON_INSCRIT_SUR = 15;

function samediSuivant(depuis, semainesEnPlus) {
  const jours = ((6 - depuis.getDay() + 7) % 7) + semainesEnPlus * 7;
  return new Date(Date.UTC(depuis.getFullYear(), depuis.getMonth(), depuis.getDate() + jours)).toISOString().slice(0, 10);
}

function construireJoueurs(anneeDebut) {
  const joueurs = [];
  const ajouter = (groupe, valeur) => {
    const i = joueurs.length;
    const sexe = i % 4 === 3 ? 'F' : 'H';
    const age = groupe === 'jeunes' ? valeur : 18 + ((i * 7) % 45);
    const classementAjuste = groupe === 'jeunes' ? 95 : valeur;
    joueurs.push({
      groupe,
      numeroLicence: `DEMO${String(i + 1).padStart(3, '0')}`,
      nom: NOMS[i % NOMS.length],
      prenom: PRENOMS[sexe][i % PRENOMS[sexe].length],
      sexe,
      classement: sexe === 'F' && groupe === 'adultes' ? classementAjuste - categorieService.BONUS_CLASSEMENT_FEMININ : classementAjuste,
      club: CLUBS[(i * 3 + (i % 7)) % CLUBS.length],
      anneeNaissance: anneeDebut - age,
    });
  };
  const remplir = (groupe, lots) =>
    lots.forEach(({ nombre, valeurs }) => {
      for (let n = 0; n < nombre; n += 1) ajouter(groupe, valeurs[n % valeurs.length]);
    });
  remplir('adultes', ADULTES);
  remplir('jeunes', JEUNES);

  // Cas particuliers a rencontrer en repetition : deux homonymes (seule la
  // licence les distingue) et une famille inscrite dans la meme categorie.
  Object.assign(joueurs[4], { nom: joueurs[1].nom, prenom: joueurs[1].prenom, sexe: joueurs[1].sexe });
  [joueurs[6], joueurs[9]].forEach((j) => Object.assign(j, { nom: 'COQUELICOT', club: CLUBS[0], groupeFamilial: 1 }));
  return joueurs;
}

// Remplit la base de demonstration si elle est vide. Sans effet hors mode
// demonstration, ou si la base contient deja quoi que ce soit.
function preparerBaseDemo(aujourdhui = new Date()) {
  if (!modeDemo) return false;
  const vide = ['saisons', 'clubs', 'joueurs'].every((table) => !db.prepare(`SELECT 1 FROM ${table} LIMIT 1`).get());
  if (!vide) return false;

  db.transaction(() => {
    const date = samediSuivant(aujourdhui, 0);
    const anneeDebut = Number(date.slice(0, 4)) - (Number(date.slice(5, 7)) >= 9 ? 0 : 1);
    const { competitionId, phaseIds } = saisonService.genererSaisonTournoi({
      anneeDebut,
      tour1: { date, lieu: 'Salle de démonstration', nombreTables: 16 },
      tour2: { date: samediSuivant(aujourdhui, 6), lieu: 'Salle de démonstration', nombreTables: 16 },
    });
    // Repris sur les PDF : une feuille imprimee en repetition se reconnait.
    db.prepare("UPDATE competitions SET nom = 'DÉMO ' || nom WHERE id = ?").run(competitionId);

    const categories = categoriesDb.listerCategories();
    construireJoueurs(anneeDebut).forEach((joueur, i) => {
      const joueurId = joueursDb.creerJoueur({ ...joueur, clubId: clubsDb.obtenirOuCreerClubParNom(joueur.club) });
      if ((i + 1) % UN_NON_INSCRIT_SUR === 0) return;
      const profil = { sexe: joueur.sexe, classement: joueur.classement, annee_naissance: joueur.anneeNaissance };
      categorieService
        .calculerCategoriesJoueurPourGroupe(profil, { annee_debut: anneeDebut }, categories, joueur.groupe)
        .forEach((c) => inscriptionsDb.inscrireJoueur({ competitionId, phaseId: phaseIds.phase1Id, categorieId: c.id, joueurId }));
    });
  })();
  return true;
}

// Efface la base de demonstration ; elle est recreee neuve au demarrage
// suivant. Ferme la connexion : le processus doit s'arreter juste apres.
function effacerBaseDemo() {
  if (!modeDemo) throw new Error('Action réservée au mode démonstration.');
  db.close();
  fs.rmSync(cheminBase, { force: true });
}

// Un navigateur partage les cookies entre localhost:3001 et localhost:3002 :
// sans prefixe, choisir un tour dans la demonstration changerait le tournoi
// actif de la vraie application ouverte a cote (et inversement).
const PREFIXE_COOKIES = 'demo_';
function isolerCookies(req, res, next) {
  req.cookies = Object.fromEntries(
    Object.entries(req.cookies)
      .filter(([nom]) => nom.startsWith(PREFIXE_COOKIES))
      .map(([nom, valeur]) => [nom.slice(PREFIXE_COOKIES.length), valeur])
  );
  const poserCookie = res.cookie;
  res.cookie = (nom, ...reste) => poserCookie.call(res, PREFIXE_COOKIES + nom, ...reste);
  next();
}

module.exports = { preparerBaseDemo, effacerBaseDemo, isolerCookies, CODE_RELANCE };

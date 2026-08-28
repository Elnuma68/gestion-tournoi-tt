// ============================================================================
// Route - Écran salle : affichage public (TV/vidéoprojecteur) des catégories
// actuellement en cours (poules ou tableau final), pour que les joueurs
// retrouvent eux-mêmes leur poule/table/match sans avoir à demander à
// l'arbitre. Scopé au TOURNOI ACTIF (cookies phaseActifId/groupeActif, cf.
// entete.ejs, tournoiActif.js) — mêmes catégories que celles que l'arbitre
// gère sur /poules, pas toutes les compétitions/tours jamais créés dans la
// base (sans quoi une vieille compétition oubliée avec un statut resté
// "en cours" continuerait à s'afficher indéfiniment). L'écran salle
// s'ouvrant dans un nouvel onglet DU MÊME navigateur (cf. entete.ejs, bouton
// "Écran salle"), il partage les mêmes cookies que l'onglet de travail — les
// deux restent synchronisés sur le même tournoi actif.
//
// Chaque catégorie peut produire PLUSIEURS diapositives (une grande
// catégorie en poules est paginée ; un tableau final avec Haut ET Bas actifs
// en même temps donne une diapo par bracket) — la route calcule donc
// directement une liste À PLAT de diapositives prêtes à afficher, plutôt
// qu'une liste de catégories que la vue devrait elle-même sous-découper.
// ============================================================================

const express = require('express');
const router = express.Router();

const tournoisDb = require('../db/requetes/tournois');
const poulesDb = require('../db/requetes/poules');
const presencesDb = require('../db/requetes/presences');
const affectationsTableDb = require('../db/requetes/affectationsTable');
const tableauxDb = require('../db/requetes/tableaux');
const matchsTableauDb = require('../db/requetes/matchsTableau');
const classementPouleService = require('../services/classementPouleService');
const { construireTours } = require('../services/arbreTableauService');
const { nomTour } = require('../services/pdfService');
const { NOMBRE_POULES_MAX_REFERENCE } = require('../services/placementQualifiesReference');

// Une catégorie est à montrer dès qu'elle a quitté l'étape de préparation —
// c'est-à-dire dès que l'arbitre a validé un tirage (cf. POST
// /poules/:id/valider, qui fait passer le statut à "poules_en_cours") : ce
// changement de statut EST déjà le signal de démarrage, pas besoin d'un
// bouton dédié pour ça. masque_ecran_salle est le complément manuel (cf.
// POST /poules/:id/affichage-salle/basculer) : permet à l'arbitre de
// retarder l'apparition publique d'une catégorie déjà validée.
function categorieAAfficher(tournoi) {
  return tournoi.statut !== 'preparation' && !tournoi.masque_ecran_salle;
}

// Se fie au statut texte du tournoi plutot qu'a la simple presence d'une
// ligne dans la table "tableaux" : cette ligne est creee ET le statut passe
// a "tableau_final" dans la MEME action (cf. routes/tableaux.js, POST
// /:tournoiId/generer), mais rien ne supprime la ligne "tableaux" si
// l'arbitre revient ensuite en arriere sur les poules (cf.
// /poules/:id/annuler-validation) — verifie sur la base de dev reelle, ou un
// tournoi "poules_en_cours" avait quand meme un vieux tableau orphelin. Le
// statut, lui, est toujours remis a jour de façon coherente a chaque etape.
function determinerEtape(tournoi) {
  return tournoi.statut === 'tableau_final' ? 'tableau' : 'poules';
}

// Nombre de poules detaillees (nom + table + joueurs) affichables sur un seul
// ecran avant de paginer sur plusieurs diapositives successives — la grille
// (cf. ecran-salle.css, .es-grille-poules) est responsive et utilise deja
// tout l'espace disponible (colonnes plus larges avec peu de poules, plus
// nombreuses avec beaucoup), donc ce plafond n'est qu'un filet de securite
// pour un nombre de poules exceptionnellement eleve : alignee sur
// NOMBRE_POULES_MAX_REFERENCE (cf. placementQualifiesReference), le plafond
// reel de l'application pour une categorie — en pratique, aucune categorie
// ne declenche donc plus jamais la pagination.
const POULES_PAR_PAGE = NOMBRE_POULES_MAX_REFERENCE;

// Une categorie en poules devient une ou plusieurs diapositives "poules" —
// meme niveau de detail (nom des joueurs, table) quelle que soit la taille de
// la categorie, cf. discussion : le numero de poule seul ne suffit pas, un
// joueur doit pouvoir reconnaitre son propre nom.
function construireDiaposPoules(tournoi) {
  const poules = poulesDb.listerPoulesAvecJoueursEtPresence(tournoi.id);
  if (!poules.length) {
    return [{ type: 'attente', tournoi, message: 'En attente de la génération des poules.', duree: 8000 }];
  }

  const affectationsParPoule = new Map();
  affectationsTableDb.listerAffectationsParTournoi(tournoi.id).forEach((a) => {
    const liste = affectationsParPoule.get(a.poule_id) || [];
    liste.push(a);
    affectationsParPoule.set(a.poule_id, liste);
  });
  const poulesDetail = poules.map((poule) => {
    const { classement, pouleComplete } = classementPouleService.calculerClassementPoule(poule.joueurs);
    return { ...poule, classement, pouleComplete, tables: affectationsParPoule.get(poule.id) || [] };
  });

  const pages = [];
  for (let i = 0; i < poulesDetail.length; i += POULES_PAR_PAGE) {
    pages.push(poulesDetail.slice(i, i + POULES_PAR_PAGE));
  }
  return pages.map((poulesPage, index) => ({
    type: 'poules',
    tournoi,
    poules: poulesPage,
    page: index + 1,
    totalPages: pages.length,
    duree: 12000,
  }));
}

// Taille (nombre de matchs) du tour le plus avance encore en jeu, a partir de
// laquelle l'arbre complet redevient assez petit pour tenir sur l'ecran —
// 8 = 1/8 de finale (donc arbre limite a 1/8 + quarts + demies + finale,
// jamais les tours anterieurs deja largement joues/exempts, cf.
// groupementRondes). Mise a 4 (quarts uniquement) a l'origine, etendue a la
// demande de l'organisateur : la mise en page en colonnes flexibles
// (ecran-salle.css, .es-bracket/.es-ronde) s'adapte deja automatiquement au
// nombre de tours affiches, sans limite dure supplementaire.
const SEUIL_TAILLE_ARBRE = 8;

// Plus petit tour (le plus avance) ayant encore au moins un match non
// tranche — determine si le tableau est "assez petit" pour basculer vers
// l'arbre. Ignore le tour 0 (avant-tour) : par construction, s'il reste
// encore des avant-tours non joues, le tour 1 (donc un tour plus grand) en
// aura forcement aussi, qui l'emportera dans le Math.min.
function tailleTourActif(matchs, taille) {
  const toursNonTranches = matchs.filter((m) => m.tour >= 1 && !m.vainqueur_id).map((m) => m.tour);
  if (!toursNonTranches.length) return null;
  return taille / 2 ** Math.min(...toursNonTranches);
}

// Regroupe les tours en paires de matchs adjacentes (position 1&2 -> tour
// suivant position 1, etc.), pour le dessin de l'arbre en colonnes reliees
// (cf. .es-groupe-paire, CSS). Se limite aux tours <= SEUIL_TAILLE_ARBRE
// matchs : jamais tout l'historique du tableau, seulement sa fin (quarts/
// demies/finale), sans quoi l'arbre deborderait largement d'un ecran de 24
// pouces des que le tableau de depart est grand.
function groupementRondes(tours, taille, nbTours) {
  return tours
    .filter((t) => t.numero >= 1 && taille / 2 ** t.numero <= SEUIL_TAILLE_ARBRE)
    .map((t) => {
      const matchsTries = [...t.matchs].sort((a, b) => a.position_dans_tour - b.position_dans_tour);
      const groupes = [];
      for (let i = 0; i < matchsTries.length; i += 2) groupes.push(matchsTries.slice(i, i + 2));
      return { libelle: nomTour(t.numero, nbTours), groupes };
    });
}

// Une diapositive par bracket (Haut/Bas) REELLEMENT actif — soit l'arbre
// complet (fin de tableau, cf. ci-dessus), soit a defaut la liste des matchs
// en cours sur une table (cf. tache precedente). Un bracket sans rien a
// montrer (pas encore commence, ou entierement termine) ne produit aucune
// diapositive plutot que d'en afficher une vide.
function construireDiapoBracket(tournoi, type, matchsEnCoursTous, matchsEnAttenteTous) {
  const tableau = tableauxDb.obtenirTableau(tournoi.id, type);
  if (!tableau) return null;
  const libelle = type === 'haut' ? 'Tableau Haut' : 'Tableau Bas';
  const nbTours = Math.log2(tableau.taille);

  const { tours } = construireTours(tableau);
  const matchsDuBracket = tours.flatMap((t) => t.matchs || []);
  const taillePetite = tailleTourActif(matchsDuBracket, tableau.taille);

  if (taillePetite !== null && taillePetite <= SEUIL_TAILLE_ARBRE) {
    return { type: 'tableau-arbre', tournoi, libelle, rondes: groupementRondes(tours, tableau.taille, nbTours), duree: 14000 };
  }

  const matchsEnCours = matchsEnCoursTous
    .filter((m) => m.type_bracket === type)
    .map((m) => ({ ...m, tourLabel: nomTour(m.tour, Math.log2(m.taille)) }));
  const nbEnAttente = matchsEnAttenteTous.filter((m) => m.type_bracket === type).length;
  if (!matchsEnCours.length && !nbEnAttente) return null;
  return { type: 'tableau-liste', tournoi, bracket: { libelle, matchsEnCours, nbEnAttente }, duree: 10000 };
}

// Un tableau final peut avoir Haut ET Bas actifs simultanement : chacun
// devient sa propre diapositive (independante), plutot que de tout melanger
// dans une seule liste sans distinction.
function construireDiaposTableau(tournoi) {
  const matchsEnCoursTous = matchsTableauDb
    .listerMatchsAvecTableParPhase(tournoi.phase_id)
    .filter((m) => m.tournoi_id === tournoi.id);
  const matchsEnAttenteTous = matchsTableauDb
    .listerMatchsPretsSansTableParPhase(tournoi.phase_id)
    .filter((m) => m.tournoi_id === tournoi.id);

  const diapos = ['haut', 'bas']
    .map((type) => construireDiapoBracket(tournoi, type, matchsEnCoursTous, matchsEnAttenteTous))
    .filter(Boolean);

  if (!diapos.length) {
    return [{ type: 'attente', tournoi, message: 'Tableau final en cours — aucun match en attente pour le moment.', duree: 8000 }];
  }
  return diapos;
}

const TYPE_PAR_GROUPE = { adultes: 'classement', jeunes: 'age' };

router.get('/', (req, res) => {
  // Jamais mis en cache par le navigateur : l'ecran salle se recharge tout
  // seul en boucle (cf. public/js/ecranSalle.js) precisement pour repartir
  // des donnees a jour a chaque fois — une reponse servie depuis le cache
  // local viderait ce rechargement de son interet (l'ecran semblerait
  // "actualise" sans que le contenu ait vraiment change).
  res.set('Cache-Control', 'no-store');

  const phase = res.locals.phaseActif;
  const groupe = res.locals.groupeActif;

  if (!phase || !groupe) {
    return res.render('affichage/salle', { diapos: [], aucunTournoiActif: true });
  }

  const typeGroupe = TYPE_PAR_GROUPE[groupe];
  const diapos = tournoisDb
    .listerTournoisParPhase(phase.id)
    .filter((tournoi) => tournoi.categorie_type === typeGroupe)
    .filter(categorieAAfficher)
    .flatMap((tournoi) =>
      determinerEtape(tournoi) === 'tableau' ? construireDiaposTableau(tournoi) : construireDiaposPoules(tournoi)
    );

  res.render('affichage/salle', { diapos, aucunTournoiActif: false });
});

module.exports = router;

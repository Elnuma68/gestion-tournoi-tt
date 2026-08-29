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
const tableService = require('../services/tableService');
const { construireTours, tourActifNumero } = require('../services/arbreTableauService');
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

// Statut d'affichage d'un match du tour actif, dans l'ordre ou ils doivent
// apparaitre (le plus actionnable/pertinent d'abord) : deja sur une table
// ("En cours"), pret mais sans table encore attribuee ("Pas de table"),
// pas encore joignable faute de savoir qui l'affrontera ("Pas démarré" —
// en attente du vainqueur d'un match precedent), ou deja tranche ("Terminé"
// — un meme tour n'est pas force d'avancer d'un seul bloc : plusieurs
// matchs peuvent finir avant que d'autres du MEME tour aient meme demarre,
// cf. discussion "j'ai des 1/16 terminées et des 1/16 en cours").
const PRIORITE_STATUT = { 'en-cours': 0, 'pas-de-table': 1, 'pas-demarre': 2, termine: 3 };
function statutMatch(m) {
  if (m.vainqueur_id) return 'termine';
  if (m.numero_table) return 'en-cours';
  if (m.joueur1_id && m.joueur2_id) return 'pas-de-table';
  return 'pas-demarre';
}

// Match "gagne par forfait/exempt" — un seul adversaire assigne, jamais
// reellement joue (cf. matchsTableauDb.creerMatchsAvantTour, qui resout
// immediatement ce cas a la creation). Sans interet a afficher : ni score,
// ni vrai duel a montrer, contrairement a un match reellement joue.
function estExempt(m) {
  return Boolean(m.vainqueur_id) && (!m.joueur1_id || !m.joueur2_id);
}

// Infos d'affichage d'UN bracket (Haut ou Bas) : soit en mode 'arbre' (assez
// petit pour l'arborescence complete), soit en mode 'liste' — dans ce cas,
// la liste COMPLETE des matchs du tour le plus avance encore en jeu (chacun
// avec son statut, cf. statutMatch), precedee d'un rappel des resultats du
// tour immediatement precedent (forcement deja entierement joue par
// construction de tourActifNumero) — jamais plus d'un tour de rappel,
// demande explicite de l'organisateur pour ne pas alourdir l'ecran. Retourne
// null si rien a montrer (pas encore commence, ou entierement termine).
function construireBracketInfo(tournoi, type) {
  const tableau = tableauxDb.obtenirTableau(tournoi.id, type);
  if (!tableau) return null;
  const libelle = type === 'haut' ? 'Tableau Haut' : 'Tableau Bas';
  const nbTours = Math.log2(tableau.taille);

  const { tours } = construireTours(tableau);
  const matchsDuBracket = tours.flatMap((t) => t.matchs || []);
  const tour = tourActifNumero(matchsDuBracket);
  // Une fois entierement joue (tour === null), reste en mode arbre plutot
  // que de disparaitre (taillePetite=1, toujours <= SEUIL_TAILLE_ARBRE) : le
  // parcours complet (huitiemes, quarts, demies, finale) doit rester
  // visible tant que l'AUTRE bracket (Haut/Bas) de cette categorie n'a pas
  // lui aussi termine — c'est construireDiaposTableau, pas cette fonction,
  // qui decide de basculer sur le podium (uniquement une fois TOUS les
  // brackets de la categorie termines, cf. le champ "termine" ci-dessous).
  const taillePetite = tour === null ? 1 : tableau.taille / 2 ** tour;

  if (taillePetite <= SEUIL_TAILLE_ARBRE) {
    return { mode: 'arbre', libelle, rondes: groupementRondes(tours, tableau.taille, nbTours), termine: tour === null };
  }

  // TOUS les matchs du tour, tranches ou non (mais jamais un exempt, cf.
  // estExempt) : un tour n'avance pas d'un seul bloc, certains matchs
  // peuvent deja avoir un resultat pendant que d'autres du MEME tour n'ont
  // pas encore de table ou meme d'adversaires connus — les exclure aurait
  // fait disparaitre purement et simplement les resultats deja connus de ce
  // tour (bug constate).
  const matchsActuels = matchsDuBracket
    .filter((m) => m.tour === tour && !estExempt(m))
    .map((m) => ({ ...m, statut: statutMatch(m) }))
    .sort((a, b) => PRIORITE_STATUT[a.statut] - PRIORITE_STATUT[b.statut] || a.position_dans_tour - b.position_dans_tour);

  const matchsRappel =
    tour > 1
      ? matchsDuBracket
          .filter((m) => m.tour === tour - 1 && !estExempt(m))
          .sort((a, b) => a.position_dans_tour - b.position_dans_tour)
      : [];

  // "Matchs a suivre" (carrousel "En attente") : tout ce qui est deja
  // joignable (les deux adversaires connus) mais pas encore en cours —
  // rassemble deux cas distincts, chacun etiquete par son propre tour :
  // - les matchs du tour ACTUEL deja prets mais pas encore sur une table
  //   (statut 'pas-de-table', deja presents dans matchsActuels mais noyes
  //   parmi les autres statuts — demande explicite de les mettre aussi en
  //   avant ici) ;
  // - les matchs du tour SUIVANT dont les DEUX qualifies sont deja connus
  //   (l'un ou l'autre issu d'un match du tour actuel deja termine) — jamais
  //   un match encore incomplet, contrairement au mode arbre qui peut se
  //   permettre un "—" en attendant (ici, pas de convention visuelle pour un
  //   adversaire manquant).
  // Demande explicite de l'organisateur : les joueurs sachent au plus tot
  // qui ils affronteront, sans attendre que tout le tour actuel ait avance.
  const matchsSansTable = matchsActuels
    .filter((m) => m.statut === 'pas-de-table')
    .map((m) => ({ ...m, tourLabelCourt: nomTour(tour, nbTours) }));
  const matchsProchains =
    tour < nbTours
      ? matchsDuBracket
          .filter((m) => m.tour === tour + 1 && m.joueur1_id && m.joueur2_id)
          .sort((a, b) => a.position_dans_tour - b.position_dans_tour)
          .map((m) => ({ ...m, tourLabelCourt: nomTour(tour + 1, nbTours) }))
      : [];

  // Trois carrousels distincts (En cours / En attente / Terminés), chacun
  // affichant 3 matchs a la fois et defilant automatiquement au-dela — un
  // tour peut compter bien plus de matchs que l'ecran n'en montre a la fois
  // (demande explicite de l'organisateur, cf. public/js/ecranSalle.js pour
  // la rotation). "Terminés" regroupe le rappel du tour precedent ET les
  // matchs du tour actuel deja tranches pendant que d'autres continuent —
  // jamais les matchs 'pas-demarre' (adversaire encore inconnu, rien de
  // concret a montrer) dans aucun des trois.
  const carrouselEnCours = matchsActuels.filter((m) => m.statut === 'en-cours');
  const carrouselTermines = [
    ...matchsRappel.map((m) => ({ ...m, tourLabelCourt: nomTour(tour - 1, nbTours) })),
    ...matchsActuels.filter((m) => m.statut === 'termine').map((m) => ({ ...m, tourLabelCourt: nomTour(tour, nbTours) })),
  ];
  const carrouselEnAttente = [...matchsSansTable, ...matchsProchains];

  return {
    mode: 'liste',
    libelle,
    tourLabel: nomTour(tour, nbTours),
    termine: false,
    carrouselEnCours,
    carrouselTermines,
    carrouselEnAttente,
  };
}

// Identite d'un joueur d'un match (cf. construireDiapoPodium) — le vainqueur
// ou son adversaire, selon le cote demande.
function joueurDuMatch(match, cote) {
  const estJoueur1 = cote === 'joueur1';
  return {
    nom: estJoueur1 ? match.joueur1_nom : match.joueur2_nom,
    prenom: estJoueur1 ? match.joueur1_prenom : match.joueur2_prenom,
    classement: estJoueur1 ? match.joueur1_classement : match.joueur2_classement,
    club: estJoueur1 ? match.joueur1_club : match.joueur2_club,
  };
}

// Podium d'une categorie dont le tableau final est ENTIEREMENT termine —
// 1er/2e determines par la finale du tableau Haut, 3e/4e (ex-aequo, meme
// medaille de bronze : convention du club, pas de "petite finale" pour les
// departager) par les deux finalistes du tableau Bas s'il existe. Null si
// le Haut n'est pas encore termine, ou si le Bas existe mais n'est pas
// encore termine lui non plus (podium incomplet, pas encore a montrer).
function construireDiapoPodium(tournoi) {
  const tableauHaut = tableauxDb.obtenirTableau(tournoi.id, 'haut');
  if (!tableauHaut) return null;
  const matchsHaut = construireTours(tableauHaut).tours.flatMap((t) => t.matchs || []);
  const finaleHaut = matchsHaut.find((m) => m.tour === Math.log2(tableauHaut.taille));
  if (!finaleHaut || !finaleHaut.vainqueur_id) return null;

  const premier = joueurDuMatch(finaleHaut, finaleHaut.vainqueur_id === finaleHaut.joueur1_id ? 'joueur1' : 'joueur2');
  const second = joueurDuMatch(finaleHaut, finaleHaut.vainqueur_id === finaleHaut.joueur1_id ? 'joueur2' : 'joueur1');

  let troisiemes = [];
  const tableauBas = tableauxDb.obtenirTableau(tournoi.id, 'bas');
  if (tableauBas) {
    const matchsBas = construireTours(tableauBas).tours.flatMap((t) => t.matchs || []);
    const finaleBas = matchsBas.find((m) => m.tour === Math.log2(tableauBas.taille));
    if (!finaleBas || !finaleBas.vainqueur_id) return null; // Bas pas encore termine : podium incomplet
    troisiemes = [joueurDuMatch(finaleBas, 'joueur1'), joueurDuMatch(finaleBas, 'joueur2')];
  }

  return { type: 'podium', tournoi, premier, second, troisiemes, duree: 14000 };
}

// Un tableau final peut avoir Haut ET Bas actifs simultanement. Chaque
// bracket en mode arbre garde sa propre diapositive (l'arborescence est deja
// dense a elle seule) ; les brackets en mode liste sont au contraire
// regroupes dans UNE SEULE diapositive scindee en colonnes (Haut | Bas côte
// à côte, demande explicite de l'organisateur) plutot que deux diapos
// separees a suivre l'une apres l'autre.
function construireDiaposTableau(tournoi) {
  const brackets = ['haut', 'bas'].map((type) => construireBracketInfo(tournoi, type)).filter(Boolean);

  // Bascule sur le podium UNIQUEMENT une fois TOUS les brackets de cette
  // categorie entierement termines — jamais des qu'un seul bracket
  // individuel finit (le Haut peut terminer bien avant le Bas) : le
  // parcours complet (arbre) doit rester visible pour revoir les resultats
  // des tours precedents, meme durant la finale de l'autre bracket. Demande
  // explicite de l'organisateur.
  const tousTermines = brackets.length > 0 && brackets.every((b) => b.termine);
  if (tousTermines) {
    const podium = construireDiapoPodium(tournoi);
    if (podium) return [podium];
  }

  const diapos = [];
  brackets
    .filter((b) => b.mode === 'arbre')
    .forEach((b) => diapos.push({ type: 'tableau-arbre', tournoi, libelle: b.libelle, rondes: b.rondes, duree: 14000 }));

  const colonnes = brackets.filter((b) => b.mode === 'liste');
  // 25s (10s + 15s demandes explicitement) : diapo dense (jusqu'a 6
  // mini-carrousels), a laisser plus longtemps que les autres diapos.
  if (colonnes.length) diapos.push({ type: 'tableau-liste', tournoi, colonnes, duree: 25000 });

  if (!diapos.length) {
    return [{ type: 'attente', tournoi, message: 'Tableau final en cours — aucun match en attente pour le moment.', duree: 8000 }];
  }
  return diapos;
}

// Diapositive UNIQUE, commune a tout le groupe (pas par categorie) : l'etat
// REEL de chaque table de la salle a cet instant, poules et matchs de
// tableau confondus — deux categories differentes du meme groupe peuvent
// tres bien jouer sur des tables voisines en meme temps, ce qu'aucune
// diapo par categorie ne peut montrer. Reutilise tableService.
// construireGrilleTables (deja utilisee par /tables) pour rester coherente
// avec ce que l'arbitre voit lui-meme. Rien a montrer (aucune table
// occupee) -> pas de diapositive plutot que d'en afficher une vide.
function construireDiapoPlanSalle(phase, typeGroupe) {
  const affectations = affectationsTableDb
    .listerAffectationsParPhase(phase.id)
    .filter((a) => a.categorie_type === typeGroupe)
    .map((a) => ({ ...a, joueurs: poulesDb.listerJoueursPoule(a.poule_id) }));
  const matchsAvecTable = matchsTableauDb
    .listerMatchsAvecTableParPhase(phase.id)
    .filter((m) => m.categorie_type === typeGroupe)
    .map((m) => ({ ...m, tourLabel: nomTour(m.tour, Math.log2(m.taille)) }));

  const grille = tableService.construireGrilleTables(affectations, matchsAvecTable, phase.nombre_tables);
  const occupee = grille.some((t) => t.poules.length || t.matchs.length);
  if (!occupee) return null;

  // Grille aussi carree que possible (4x4 pour 16 tables, 4x3 pour 12,
  // 5x4 pour 20...) plutot qu'un nombre de colonnes qui depend de la
  // largeur d'ecran (cf. minmax) : prend toute la place disponible au lieu
  // de laisser des tables s'empiler en dessous de l'ecran.
  const nbColonnes = Math.ceil(Math.sqrt(grille.length));

  return { type: 'plan-salle', grille, nbColonnes, duree: 12000 };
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
  const diapoPlanSalle = construireDiapoPlanSalle(phase, typeGroupe);
  const diaposCategories = tournoisDb
    .listerTournoisParPhase(phase.id)
    .filter((tournoi) => tournoi.categorie_type === typeGroupe)
    .filter(categorieAAfficher)
    .flatMap((tournoi) =>
      determinerEtape(tournoi) === 'tableau' ? construireDiaposTableau(tournoi) : construireDiaposPoules(tournoi)
    );
  // Le plan de salle passe en premier : vue d'ensemble avant le detail par
  // categorie.
  const diapos = diapoPlanSalle ? [diapoPlanSalle, ...diaposCategories] : diaposCategories;

  res.render('affichage/salle', { diapos, aucunTournoiActif: false });
});

module.exports = router;

// ============================================================================
// Route - Paramétrage : compétitions, phases (tours), catégories, tournois
// (cas d'usage 0 : créer les catégories, les tournois, les modalités)
// ============================================================================

const express = require('express');
const router = express.Router();

const competitionsDb = require('../db/requetes/competitions');
const phasesDb = require('../db/requetes/phases');
const categoriesDb = require('../db/requetes/categories');
const tournoisDb = require('../db/requetes/tournois');
const saisonsDb = require('../db/requetes/saisons');
const saisonService = require('../services/saisonService');
const sauvegardeService = require('../services/sauvegardeService');
const copieSauvegardeService = require('../services/copieSauvegardeService');
const protectionService = require('../services/protectionService');
const reinitialisationDb = require('../db/requetes/reinitialisation');
const parametresEcranSalleDb = require('../db/requetes/parametresEcranSalle');
const placementsQualifiesDb = require('../db/requetes/placementsQualifies');
const { envoyerErreur } = require('../services/erreurService');

// Memes options que routes/tournoiActif.js (meme mecanisme de cookies) —
// utilise uniquement par POST /tournois/:id/reinitialiser pour basculer le
// tournoi actif sur la categorie reinitialisee.
const COOKIE_OPTIONS_TOURNOI_ACTIF = { httpOnly: true, sameSite: 'lax', maxAge: 1000 * 60 * 60 * 24 * 365 };

// Saisons + leurs phases — reutilise par l'accueil du parametrage (section
// repliable "Saisons", cf. discussion : tout sur une seule page plutot que
// des boutons "Gerer les X" vers des pages separees) et par la redirection
// de compatibilite GET /saisons.
function listerSaisonsAvecPhases() {
  return saisonsDb.listerSaisons().map((saison) => {
    const competition = competitionsDb.listerCompetitions().find((c) => c.saison_id === saison.id);
    const phases = competition ? phasesDb.listerPhasesParCompetition(competition.id) : [];
    return { ...saison, phases };
  });
}

// --- Accueil du paramétrage : TOUT sur une seule page (sections Saisons et
// Sauvegardes repliables/depliables via <details>, cf. detailsHash.js pour
// l'ouverture automatique de la bonne section apres une action) -------------
router.get('/', (req, res) => {
  const competitions = competitionsDb.listerCompetitions();
  const categories = categoriesDb.listerCategories();
  const saisons = listerSaisonsAvecPhases();
  const anneeSuivante = saisons.length ? Math.max(...saisons.map((s) => s.annee_debut)) + 1 : new Date().getFullYear();
  const sauvegardes = sauvegardeService.listerSauvegardes();
  const placements = placementsQualifiesDb.listerConfigs().map((p) => ({ nombrePoules: p.nombrePoules, mainSize: p.mainSize }));
  // Stocke en minutes decimales (cf. definirDelaiRafraichissementMinutes),
  // mais saisi/affiche en minutes + secondes separees (jamais d'heures,
  // demande explicite) — plus clair qu'une decimale ("2,5" preterait a
  // confusion sur la separation virgule/point selon la langue du systeme).
  const delaiTotalMinutes = parametresEcranSalleDb.obtenirDelaiRafraichissementMinutes();
  const delaiRafraichissementMinutesEntieres = Math.floor(delaiTotalMinutes);
  const delaiRafraichissementSecondes = Math.round((delaiTotalMinutes - delaiRafraichissementMinutesEntieres) * 60);

  res.render('parametrage/accueil', {
    titre: 'Paramétrage',
    cheminActuel: req.originalUrl,
    competitions,
    categories,
    // Adultes et jeunes ont chacun leur propre barre d'onglets partout dans
    // l'appli (jamais melangees) : l'ordre n'a donc de sens QUE separement
    // au sein de chaque groupe (cf. section "Ordre des onglets" ci-dessous)
    // — deja triees par ordre (cf. categoriesDb.listerCategories).
    categoriesAdultes: categories.filter((c) => c.type === 'classement'),
    categoriesJeunes: categories.filter((c) => c.type === 'age'),
    saisons,
    anneeSuivante,
    sauvegardes,
    secondSupport: copieSauvegardeService.obtenirEtat(),
    placements,
    delaiRafraichissementMinutesEntieres,
    delaiRafraichissementSecondes,
    messageFlash: req.query.reinitialisation === 'ok' ? 'Base de données réinitialisée : clubs et tournois conservés, tout le reste a été vidé.' : null,
    messageFlashType: 'succes',
  });
});

// --- Compatibilité : Saisons et Sauvegardes vivent maintenant comme sections
// repliables directement sur /parametrage, plus comme pages separees. -------
router.get('/saisons', (req, res) => res.redirect('/parametrage#saisons'));
router.get('/sauvegardes', (req, res) => res.redirect('/parametrage#sauvegardes'));

// --- Saisons (génère automatiquement la structure standard : 2 tours liés) --

// Verifie qu'une date de tour (adultes) tombe bien un samedi ET dans
// l'intervalle de la saison saisie (01/09/annee au 31/08/annee+1) — un
// samedi hors de cet intervalle serait accepte par la seule verification
// "samedi" mais n'aurait aucun sens pour CETTE saison. La borne haute est
// STRICTE (< dateFinSaison, pas <=) : le dimanche jeunes (JJ+1, cf.
// saisonService.lendemain) doit lui aussi rester dans la saison — un tour
// adultes le tout dernier jour de la saison (31/08) ferait deborder les
// jeunes sur la saison suivante (01/09).
function erreurDateTour(libelleTour, date, annee) {
  if (!date) return null;
  if (!saisonService.estUnSamedi(date)) return `La date du ${libelleTour} (${date}) doit être un samedi.`;
  const dateDebutSaison = `${annee}-09-01`;
  const dateFinSaison = `${annee + 1}-08-31`;
  if (date < dateDebutSaison || date >= dateFinSaison) {
    return `La date du ${libelleTour} (${date}) doit être comprise dans la saison ${annee}-${annee + 1} (du 01/09/${annee} au 31/08/${annee + 1}).`;
  }
  return null;
}

router.post('/saisons', (req, res) => {
  const { anneeDebut, dateTour1, lieuTour1, nombreTablesTour1, dateTour2, lieuTour2, nombreTablesTour2 } = req.body;
  const annee = Number(anneeDebut);

  if (saisonsDb.obtenirSaisonParAnnee(annee)) {
    return envoyerErreur(req, res, `La saison ${annee}-${annee + 1} existe déjà.`);
  }

  // Convention du club : les adultes jouent le samedi (les jeunes jouent
  // automatiquement le dimanche suivant, cf. saisonService) — uniquement
  // verifie si une date est effectivement saisie (elle reste facultative,
  // ex. lieu/date pas encore fixes).
  const erreurTour1 = erreurDateTour('1er tour', dateTour1, annee);
  if (erreurTour1) return envoyerErreur(req, res, erreurTour1);
  const erreurTour2 = erreurDateTour('2nd tour', dateTour2, annee);
  if (erreurTour2) return envoyerErreur(req, res, erreurTour2);

  saisonService.genererSaisonTournoi({
    anneeDebut: annee,
    tour1: { date: dateTour1, lieu: lieuTour1, nombreTables: Number(nombreTablesTour1) || 16 },
    tour2: { date: dateTour2, lieu: lieuTour2, nombreTables: Number(nombreTablesTour2) || 16 },
  });

  res.redirect('/parametrage#saisons');
});

// Suppression manuelle d'une saison entiere (demande de l'organisateur) —
// cascade (cf. schema.sql) vers competitions/phases/tournois/poules/
// tableaux/resultats/inscriptions de cette saison. Les joueurs eux-memes ne
// sont jamais touches (ils ne dependent pas d'une saison).
router.post('/saisons/:id/supprimer', protectionService.exigerMotDePasse, (req, res) => {
  saisonsDb.supprimerSaison(req.params.id);
  res.redirect('/parametrage#saisons');
});

// --- Nombre de tables d'un tour (peut differer d'une salle a l'autre) -------
router.post('/phases/:id/tables', (req, res) => {
  const nombreTables = Number(req.body.nombreTables);
  if (nombreTables >= 1) {
    phasesDb.modifierNombreTablesPhase(req.params.id, nombreTables);
  }
  res.redirect('/parametrage#saisons');
});

// --- Écran salle : delai de rafraichissement complet de la page (cf.
// public/js/ecranSalle.js) — configurable ici plutot que fige dans le code,
// pour s'adapter au reseau reel de la salle (wifi plus ou moins fiable).
// Saisi en minutes + secondes separees (jamais d'heures) plutot qu'une
// seule valeur decimale, combinees ici en minutes decimales pour le
// stockage (cf. parametresEcranSalleDb). Minimum 0.5 minute (30s) : garde-
// fou contre une valeur trop basse qui rechargerait la page en boucle. ------
router.post('/ecran-salle/rafraichissement', (req, res) => {
  const minutes = Number(req.body.minutes) || 0;
  const secondes = Number(req.body.secondes) || 0;
  const total = minutes + secondes / 60;
  if (total >= 0.5) {
    parametresEcranSalleDb.definirDelaiRafraichissementMinutes(total);
  }
  res.redirect('/parametrage#ecran-salle');
});

// --- Catégories -------------------------------------------------------------
router.post('/categories', (req, res) => {
  const { code, nom, ordre, type, borneForte, borneFaible } = req.body;
  if (code && nom) {
    categoriesDb.creerCategorie({
      code: code.trim(),
      nom: nom.trim(),
      ordre: Number(ordre) || 0,
      type,
      borneForte: borneForte ? Number(borneForte) : null,
      borneFaible: borneFaible ? Number(borneFaible) : null,
    });
  }
  res.redirect('/parametrage#categories');
});

router.post('/categories/:id', (req, res) => {
  const { code, nom, ordre, type, borneForte, borneFaible } = req.body;
  categoriesDb.modifierCategorie(req.params.id, {
    code,
    nom,
    ordre: Number(ordre) || 0,
    type,
    borneForte: borneForte ? Number(borneForte) : null,
    borneFaible: borneFaible ? Number(borneFaible) : null,
  });
  res.redirect('/parametrage#categories');
});

router.post('/categories/:id/supprimer', protectionService.exigerMotDePasse, (req, res) => {
  categoriesDb.supprimerCategorie(req.params.id);
  res.redirect('/parametrage#categories');
});

// Reordonne les onglets de categories (Poules, Tableaux, Resultats,
// Emargement, Clubs... toutes les pages a onglets s'appuient sur le meme
// tri "ORDER BY c.ordre" en base, cf. tournoisDb/presencesDb/statistiquesDb)
// — deplace la categorie d'un cran vers le haut/bas PARMI les categories de
// meme type (adultes/jeunes), ces deux groupes ayant chacun leur propre
// barre d'onglets independante. Simple echange d'ordre avec la voisine
// plutot qu'une saisie manuelle de numeros, plus fiable a l'usage.
router.post('/categories/:id/deplacer', (req, res) => {
  const id = Number(req.params.id);
  const categorie = categoriesDb.obtenirCategorie(id);
  if (!categorie) return res.redirect('/parametrage#ordre-onglets');

  const memeType = categoriesDb.listerCategories().filter((c) => c.type === categorie.type);
  const index = memeType.findIndex((c) => c.id === id);
  const indexCible = req.body.direction === 'haut' ? index - 1 : index + 1;

  if (indexCible >= 0 && indexCible < memeType.length) {
    const voisine = memeType[indexCible];
    categoriesDb.definirOrdre(categorie.id, voisine.ordre);
    categoriesDb.definirOrdre(voisine.id, categorie.ordre);
  }

  res.redirect('/parametrage#ordre-onglets');
});

// --- Compétitions -------------------------------------------------------------
router.get('/competitions/nouvelle', (req, res) => {
  res.render('parametrage/competition_formulaire', { titre: 'Nouvelle compétition', cheminActuel: req.originalUrl, competition: null });
});

router.post('/competitions', (req, res) => {
  const { nom } = req.body;
  const id = competitionsDb.creerCompetition({ nom });
  res.redirect(`/parametrage/competitions/${id}`);
});

router.post('/competitions/:id/supprimer', protectionService.exigerMotDePasse, (req, res) => {
  const competition = competitionsDb.obtenirCompetition(req.params.id);
  competitionsDb.supprimerCompetition(req.params.id);
  // Nettoyage automatique : une saison qui se retrouve sans aucun tournoi
  // (sa seule competition vient d'etre supprimee) est elle-meme supprimee,
  // plutot que de laisser une coquille vide dans Parametrage.
  if (competition) saisonsDb.supprimerSaisonSiVide(competition.saison_id);
  res.redirect('/parametrage#competitions');
});

// Détail d'une compétition : gestion des phases et des tournois (phase x catégorie)
router.get('/competitions/:id', (req, res) => {
  const competition = competitionsDb.obtenirCompetition(req.params.id);
  if (!competition) return envoyerErreur(req, res, 'Compétition introuvable.', 404);

  const phases = phasesDb.listerPhasesParCompetition(competition.id);
  const categories = categoriesDb.listerCategories();
  const tournois = tournoisDb.listerTournoisParCompetition(competition.id);

  // Construit une grille phase x catégorie indiquant si un tournoi existe déjà
  const grille = phases.map((phase) => ({
    phase,
    cellules: categories.map((categorie) => ({
      categorie,
      tournoi: tournois.find((t) => t.phase_id === phase.id && t.categorie_id === categorie.id) || null,
    })),
  }));

  res.render('parametrage/competition_detail', {
    titre: competition.nom,
    cheminActuel: req.originalUrl,
    competition,
    phases,
    categories,
    grille,
  });
});

// --- Phases (tours) -----------------------------------------------------------
router.post('/competitions/:id/phases', (req, res) => {
  const { nom, ordre, phasePrecedenteId, date, lieu, nombreTables } = req.body;
  phasesDb.creerPhase({
    competitionId: req.params.id,
    nom,
    ordre: Number(ordre) || 0,
    phasePrecedenteId: phasePrecedenteId || null,
    date: date || null,
    lieu: lieu || null,
    nombreTables: Number(nombreTables) || 16,
  });
  res.redirect(`/parametrage/competitions/${req.params.id}`);
});

router.post('/phases/:id/supprimer', protectionService.exigerMotDePasse, (req, res) => {
  const phase = phasesDb.obtenirPhase(req.params.id);
  phasesDb.supprimerPhase(req.params.id);
  res.redirect(phase ? `/parametrage/competitions/${phase.competition_id}` : '/parametrage');
});

// --- Tournois (phase x catégorie) ---------------------------------------------
router.post('/tournois', (req, res) => {
  const { phaseId, categorieId, taillePouleCible, formatMatch } = req.body;
  tournoisDb.creerTournoi({
    phaseId,
    categorieId,
    taillePouleCible: Number(taillePouleCible) || 4,
    formatMatch,
  });
  const phase = phasesDb.obtenirPhase(phaseId);
  res.redirect(`/parametrage/competitions/${phase.competition_id}`);
});

router.get('/tournois/:id', (req, res) => {
  const tournoi = tournoisDb.obtenirTournoi(req.params.id);
  if (!tournoi) return envoyerErreur(req, res, 'Tournoi introuvable.', 404);
  res.render('parametrage/tournoi_formulaire', { titre: 'Paramètres du tournoi', cheminActuel: req.originalUrl, tournoi });
});

router.post('/tournois/:id', (req, res) => {
  const { taillePouleCible, formatMatch } = req.body;
  tournoisDb.modifierParametresTournoi(req.params.id, {
    taillePouleCible: Number(taillePouleCible) || 4,
    formatMatch,
  });
  const tournoi = tournoisDb.obtenirTournoi(req.params.id);
  res.redirect(`/parametrage/competitions/${tournoi.competition_id}`);
});

router.post('/tournois/:id/supprimer', protectionService.exigerMotDePasse, (req, res) => {
  const tournoi = tournoisDb.obtenirTournoi(req.params.id);
  tournoisDb.supprimerTournoi(req.params.id);
  // Nettoyage automatique : si ce tournoi etait le dernier de sa saison
  // (tous les autres deja supprimes un par un), la saison n'a plus lieu
  // d'etre conservee (cf. supprimerCompetition, meme logique) — auquel cas
  // sa competition n'existe plus non plus (cascade), donc pas question d'y
  // rediriger.
  const saisonSupprimee = tournoi ? saisonsDb.supprimerSaisonSiVide(tournoi.saison_id) : false;
  if (!tournoi || saisonSupprimee) return res.redirect('/parametrage#saisons');
  res.redirect(`/parametrage/competitions/${tournoi.competition_id}`);
});

// Reinitialise UNIQUEMENT ce tournoi (poules, tableau, resultats) sans
// toucher aux joueurs/inscriptions/presences des AUTRES categories — pense
// pour retester un tirage (cf. reinitialisationDb.reinitialiserTournoi).
// Bascule aussi le tournoi actif sur cette categorie et renvoie directement
// a l'emargement (demande explicite de l'organisateur : "revenir a l'etape
// d'emargement quand j'appuie sur le bouton"), plutot que de le laisser
// re-selectionner sa categorie a la main ensuite.
router.post('/tournois/:id/reinitialiser', protectionService.exigerMotDePasse, (req, res) => {
  const tournoi = tournoisDb.obtenirTournoi(req.params.id);
  if (!tournoi) return envoyerErreur(req, res, 'Tournoi introuvable.', 404);

  reinitialisationDb.reinitialiserTournoi(req.params.id);

  const groupe = tournoi.categorie_type === 'age' ? 'jeunes' : 'adultes';
  res.cookie('phaseActifId', String(tournoi.phase_id), COOKIE_OPTIONS_TOURNOI_ACTIF);
  res.cookie('groupeActif', groupe, COOKIE_OPTIONS_TOURNOI_ACTIF);
  res.redirect('/emargement');
});

// --- Sauvegarde / restauration de la base de données ------------------------
router.post('/sauvegardes', async (req, res) => {
  try {
    await sauvegardeService.creerSauvegarde();
  } catch (erreur) {
    console.error(erreur);
    return envoyerErreur(req, res, `La sauvegarde a échoué : ${erreur.message}`, 500);
  }
  res.redirect('/parametrage#sauvegardes');
});

// Second support : une premiere copie part aussitot, pour verifier tout de
// suite que le dossier choisi est utilisable.
router.post('/sauvegardes/second-support', async (req, res) => {
  try {
    const erreurDossier = copieSauvegardeService.definirDossier(req.body.dossier);
    if (erreurDossier) return envoyerErreur(req, res, erreurDossier);
    await sauvegardeService.creerSauvegarde();
  } catch (erreur) {
    console.error(erreur);
    return envoyerErreur(req, res, `La sauvegarde a échoué : ${erreur.message}`, 500);
  }
  res.redirect('/parametrage#sauvegardes');
});

router.post('/sauvegardes/second-support/arreter', (req, res) => {
  copieSauvegardeService.oublierDossier();
  res.redirect('/parametrage#sauvegardes');
});

router.post('/sauvegardes/:nomFichier/restaurer', protectionService.exigerMotDePasse, async (req, res) => {
  let ok;
  try {
    ok = await sauvegardeService.restaurerSauvegarde(req.params.nomFichier);
  } catch (erreur) {
    console.error(erreur);
    return envoyerErreur(req, res, `La restauration a échoué : ${erreur.message}`, 500);
  }
  if (!ok) return envoyerErreur(req, res, 'Sauvegarde introuvable.', 404);

  // La reponse doit etre effectivement envoyee AVANT d'arreter le processus
  // (la connexion db vient d'etre fermee par restaurerSauvegarde : impossible
  // de continuer a servir des requetes normalement dans ce process).
  res.render('parametrage/sauvegarde_restauree', { titre: 'Restauration' }, (erreur, html) => {
    res.send(erreur ? 'Restauration effectuee. Fermez cette fenetre et relancez GestionTournoi.exe.' : html);
    setTimeout(() => process.exit(0), 300);
  });
});

router.post('/sauvegardes/:nomFichier/supprimer', (req, res) => {
  sauvegardeService.supprimerSauvegarde(req.params.nomFichier);
  res.redirect('/parametrage#sauvegardes');
});

// --- Protection par mot de passe des actions destructrices -------------------
// (cf. protectionService pour le detail des garde-fous). Desactivee par
// defaut, activable ici. Ne protege JAMAIS la progression normale (saisie de
// resultats, validation d'un tirage/d'une poule, consultation des
// tableaux) — uniquement les actions qui annulent/detruisent quelque chose
// deja fait (cf. les usages de protectionService.exigerMotDePasse dans
// poules.js, tableaux.js et plus haut dans ce fichier).
router.post('/protection/activer', (req, res) => {
  const { motDePasse, motDePasseConfirmation } = req.body;
  if (!motDePasse || motDePasse !== motDePasseConfirmation) {
    return envoyerErreur(req, res, 'Les deux mots de passe saisis ne correspondent pas (ou sont vides).');
  }
  protectionService.activer(motDePasse);
  res.redirect('/parametrage#protection');
});

// Ne demande JAMAIS le mot de passe (garde-fou explicite demande par
// l'organisateur : ne jamais rester bloque en cas d'oubli — au pire,
// desactiver puis reactiver avec un nouveau mot de passe).
router.post('/protection/desactiver', (req, res) => {
  protectionService.desactiver();
  res.redirect('/parametrage#protection');
});

router.post('/protection/changer', (req, res) => {
  const { ancienMotDePasse, nouveauMotDePasse, nouveauMotDePasseConfirmation } = req.body;
  if (!nouveauMotDePasse || nouveauMotDePasse !== nouveauMotDePasseConfirmation) {
    return envoyerErreur(req, res, 'Les deux nouveaux mots de passe saisis ne correspondent pas (ou sont vides).');
  }
  if (!protectionService.changerMotDePasse(ancienMotDePasse, nouveauMotDePasse)) {
    return envoyerErreur(req, res, 'Ancien mot de passe incorrect.');
  }
  res.redirect('/parametrage#protection');
});

// Verification AJAX (JSON) utilisee par le prompt de mot de passe cote client
// (cf. public/js/protection.js) avant de soumettre reellement une action
// protegee — donne un retour immediat ("mot de passe incorrect") sans passer
// par un rendu de page complet. Le VRAI garde-fou reste le controle serveur
// sur chaque route protegee (exigerMotDePasse) : celui-ci n'est qu'un
// confort d'interface.
router.post('/protection/verifier', (req, res) => {
  res.json({ ok: protectionService.verifierMotDePasse(req.body.motDePasse) });
});

// --- Reinitialisation complete (garde-fou : confirmation cote vue) ----------
router.post('/reinitialiser', protectionService.exigerMotDePasse, (req, res) => {
  try {
    reinitialisationDb.viderDonneesSaufClubsEtTournois();
  } catch (erreur) {
    if (erreur.code && erreur.code.startsWith('SQLITE_CONSTRAINT')) {
      return envoyerErreur(
        req,
        res,
        "Impossible de réinitialiser : une donnée bloque encore la suppression. Aucune modification n'a été appliquée."
      );
    }
    throw erreur;
  }
  res.redirect('/parametrage?reinitialisation=ok#sauvegardes');
});

module.exports = router;

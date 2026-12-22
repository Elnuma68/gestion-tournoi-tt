// ============================================================================
// Route - Joueurs : fiche joueur (CRUD) et inscription au tournoi actif
// (cas d'usage 1 : inscrire les joueurs dans les catégories — la catégorie
// est toujours calculée automatiquement, jamais choisie à la main)
// ============================================================================

const express = require('express');
const router = express.Router();
const multer = require('multer');

const joueursDb = require('../db/requetes/joueurs');
const protectionService = require('../services/protectionService');
const { envoyerErreur } = require('../services/erreurService');
const reinitialisationDb = require('../db/requetes/reinitialisation');
const clubsDb = require('../db/requetes/clubs');
const categoriesDb = require('../db/requetes/categories');
const saisonsDb = require('../db/requetes/saisons');
const inscriptionsDb = require('../db/requetes/inscriptions');
const categorieService = require('../services/categorieService');
const { CLASSEMENTS_VALIDES } = require('../db/classementsValides');
const joueursImportService = require('../services/joueursImportService');
const importsEnAttente = require('../services/importsEnAttenteJoueurs');
const rechercheJoueurService = require('../services/rechercheJoueurService');
const repriseInscriptionsService = require('../services/repriseInscriptionsService');
const tirageService = require('../services/tirageService');
const tournoisDb = require('../db/requetes/tournois');
const poulesDb = require('../db/requetes/poules');

const uploadImport = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const extensionValide = /\.(xlsx|xls|ods|csv|txt)$/i.test(file.originalname || '');
    cb(extensionValide ? null : new Error('Format de fichier non supporte (xlsx, xls, ods, csv ou txt attendu).'), extensionValide);
  },
});

const TYPE_PAR_GROUPE = { adultes: 'classement', jeunes: 'age' };

// Reconstruit la query string des filtres courants (nom/prénom, club,
// catégorie inscrite, année de naissance) a partir d'un body/query — utilise
// pour que toute action (suppression, inscription/désinscription...)
// redirige vers la liste SANS reinitialiser les filtres actifs.
function construireQueryFiltre(source) {
  const params = new URLSearchParams();
  if (source.recherche) params.set('recherche', source.recherche);
  if (source.clubId) params.set('clubId', source.clubId);
  if (source.categorieInscriteId) params.set('categorieInscriteId', source.categorieInscriteId);
  // Multi-selection : source.anneesNaissance est un tableau si plusieurs
  // cases etaient cochees, une simple chaine s'il n'y en avait qu'une seule
  // (comportement de qs, le parseur de requete d'Express) — on reemet
  // chaque annee comme une occurrence repetee du parametre.
  const anneesNaissance = Array.isArray(source.anneesNaissance)
    ? source.anneesNaissance
    : source.anneesNaissance
    ? [source.anneesNaissance]
    : [];
  anneesNaissance.forEach((a) => params.append('anneesNaissance', a));
  if (source.numeroLicence) params.set('numeroLicence', source.numeroLicence);
  return params.toString();
}

// --- Recherche rapide "où est ce joueur ?" (barre de recherche globale, cf.
// entete.ejs) : JSON, scope au tour actif (les 2 groupes, pour ne pas avoir
// a deviner dans quel groupe chercher). -------------------------------------
router.get('/rechercher', (req, res) => {
  const phase = res.locals.phaseActif;
  if (!phase) return res.json([]);
  res.json(rechercheJoueurService.rechercherJoueurs(phase.id, req.query.q));
});

// --- Liste des joueurs (avec catégorie calculée) + inscription au tournoi actif
router.get('/', (req, res) => {
  const joueurs = joueursDb.listerJoueurs();
  const clubs = clubsDb.listerClubs();
  const categories = categoriesDb.listerCategories();
  const saisons = saisonsDb.listerSaisons();
  const saisonReference = saisons[0] || null; // la plus recente (listerSaisons trie par annee_debut desc)

  // Filtres de la base des joueurs (nom/prénom + club + année de naissance +
  // n° licence) : permettent de retrouver rapidement un groupe de joueurs
  // (ex. tout un club, ou toute une classe d'âge) avant de les inscrire/
  // désinscrire/supprimer en masse.
  const recherche = (req.query.recherche || '').trim().toLowerCase();
  const clubId = req.query.clubId ? Number(req.query.clubId) : null;
  // Multi-selection (cf. joueurs/liste.ejs, grille de cases a cocher) : une
  // case cochee par annee produit un parametre "anneesNaissance" repete dans
  // l'URL (ex. ?anneesNaissance=2010&anneesNaissance=2013) — qs (parseur de
  // requete d'Express) le donne tel quel si plusieurs occurrences, en chaine
  // simple s'il n'y en a qu'une seule, d'ou la normalisation en tableau
  // ci-dessous (meme pattern que joueurIds, cf. POST /inscriptions/masse).
  const anneesNaissanceBrutes = req.query.anneesNaissance;
  const anneesNaissance = (Array.isArray(anneesNaissanceBrutes) ? anneesNaissanceBrutes : anneesNaissanceBrutes ? [anneesNaissanceBrutes] : [])
    .map(Number)
    .filter((a) => !Number.isNaN(a));
  const numeroLicence = (req.query.numeroLicence || '').trim();
  // Filtre sur le statut d'inscription (categorie precise, "aucune" = pas
  // encore inscrit du tout, ou vide = tous) : ne s'applique qu'au sein du
  // tour actif, puisque les inscriptions sont scopees ainsi.
  const categorieInscriteId = req.query.categorieInscriteId || '';

  const joueursFiltres = joueurs.filter((j) => {
    if (clubId && j.club_id !== clubId) return false;
    if (anneesNaissance.length && !anneesNaissance.includes(j.annee_naissance)) return false;
    if (numeroLicence && !j.numero_licence.includes(numeroLicence)) return false;
    if (recherche) {
      const cible = `${j.nom} ${j.prenom}`.toLowerCase();
      if (!cible.includes(recherche)) return false;
    }
    return true;
  });

  const phase = res.locals.phaseActif;
  const groupe = res.locals.groupeActif;
  const saisonDePhase = phase ? (phase.saison_id ? saisonsDb.obtenirSaison(phase.saison_id) : saisonReference) : null;
  const typeGroupe = groupe ? TYPE_PAR_GROUPE[groupe] : null;

  // Inscriptions deja existantes au TOUR actif, pour afficher un statut par
  // joueur (avec bouton de retrait par categorie) et guider la selection de
  // l'inscription en masse (INSERT OR IGNORE la rend de toute facon
  // idempotente si on re-selectionne quelqu'un deja inscrit). Restreintes
  // aux categories DU GROUPE ACTIF : en Adulte, on ne veut voir aucune trace
  // d'une eventuelle inscription jeune du meme joueur (et inversement) — le
  // tournoi adulte et le tournoi jeune sont completement scindes
  // visuellement, meme quand un minime/cadet est inscrit aux deux.
  const inscriptionsParJoueur = new Map();
  const comptesParCategorie = new Map();
  if (phase) {
    inscriptionsDb.listerInscriptionsParPhase(phase.id).forEach((i) => {
      if (typeGroupe && i.categorie_type !== typeGroupe) return;
      const liste = inscriptionsParJoueur.get(i.joueur_id) || [];
      liste.push({ inscriptionId: i.inscription_id, categorieId: i.categorie_id, code: i.categorie_code });
      inscriptionsParJoueur.set(i.joueur_id, liste);
      comptesParCategorie.set(i.categorie_id, (comptesParCategorie.get(i.categorie_id) || 0) + 1);
    });
  }

  // Categories proposees dans le filtre "Déjà inscrit" : restreintes au
  // groupe actif elles aussi (jamais une categorie jeune proposee en Adulte).
  const categoriesFiltrables = typeGroupe ? categories.filter((c) => c.type === typeGroupe) : categories;

  // Nombre d'inscrits par categorie du groupe actif, avec signalement des
  // qu'une categorie approche/atteint la capacite maximale REELLE compte
  // tenu des tables disponibles pour le tour actif (meme formule que
  // l'avertissement "depasse X joueurs" de Poules/Emargement, cf.
  // tirageService.capaciteMaxJoueurs) — calcule automatiquement a partir de
  // phase.nombre_tables, plus de seuil a saisir manuellement par categorie
  // (retire sur demande explicite : un seuil fixe se desynchronisait du
  // nombre de tables reellement disponible pour ce tour). Meme plafond pour
  // toutes les categories d'un meme tour, puisqu'elles partagent les memes
  // tables. "danger" une fois la capacite atteinte ou depassee, "alerte"
  // (warning) au-dela de 90% de cette capacite. Sans tournoi actif, aucun
  // compte n'a de sens (les inscriptions sont scopees a un tour precis).
  const capaciteMaxCategorie = phase
    ? tirageService.capaciteMaxJoueurs(tirageService.obtenirNombrePoulesMax(), phase.nombre_tables)
    : null;
  const compteursCategories = phase
    ? categoriesFiltrables.map((c) => {
        const compte = comptesParCategorie.get(c.id) || 0;
        let niveau = null;
        if (compte >= capaciteMaxCategorie) niveau = 'danger';
        else if (compte >= capaciteMaxCategorie * 0.9) niveau = 'alerte';
        return { nom: c.nom, compte, seuil: capaciteMaxCategorie, niveau };
      })
    : [];

  const joueursAvecCategorie = joueursFiltres
    .map((j) => {
      // Restreint aux categories du groupe actif (Adultes ou Jeunes) : le
      // tournoi adulte et le tournoi jeune sont completement scindes, un
      // poussin/benjamin n'est jamais propose pour un tournoi adulte (cf.
      // categorieService, qui applique deja cette regle avant meme le filtre
      // de groupe).
      const categoriesCalculees = phase && groupe
        ? categorieService.calculerCategoriesJoueurPourGroupe(j, saisonDePhase, categories, groupe)
        : categorieService.calculerCategoriesJoueur(j, saisonReference, categories);
      return {
        ...j,
        categoriesCalculees,
        categoriesInscrites: inscriptionsParJoueur.get(j.id) || [],
      };
    })
    // Un tournoi actif est selectionne : n'affiche que les joueurs ELIGIBLES
    // a une categorie du groupe actif (categoriesCalculees), inscrits ou
    // pas — le tournoi adulte et le tournoi jeune restent completement
    // scindes visuellement (un Poussin n'apparait jamais cote Adultes), mais
    // un joueur juste cree/importe doit rester visible AVANT meme d'etre
    // inscrit : plus aucune creation/import n'inscrit automatiquement (cf.
    // "Inscrire la selection" ci-dessous), donc filtrer sur categoriesInscrites
    // ici rendrait invisible tout joueur qui vient d'etre importe/ajoute,
    // l'empechant d'etre selectionne pour l'inscrire (bug constate). Sans
    // tournoi actif, aucune restriction n'a de sens : tout le monde reste
    // visible.
    .filter((j) => !(phase && groupe) || j.categoriesCalculees.length > 0)
    .filter((j) => {
      if (!categorieInscriteId) return true;
      if (categorieInscriteId === 'aucune') return j.categoriesInscrites.length === 0;
      return j.categoriesInscrites.some((insc) => String(insc.categorieId) === categorieInscriteId);
    });

  // Tri (nom, club ou date de naissance), ascendant/descendant, applique
  // apres filtrage — les en-tetes de colonnes cliquables dans la vue
  // preservent les filtres courants et basculent le sens au 2e clic.
  const tri = ['nom', 'club', 'naissance'].includes(req.query.tri) ? req.query.tri : 'nom';
  const ordre = req.query.ordre === 'desc' ? 'desc' : 'asc';
  const cleTri = (j) => {
    if (tri === 'club') return (j.club_nom || '').toLowerCase();
    if (tri === 'naissance') return j.annee_naissance || 0;
    return `${j.nom} ${j.prenom}`.toLowerCase();
  };
  joueursAvecCategorie.sort((a, b) => {
    const [valA, valB] = [cleTri(a), cleTri(b)];
    const cmp = valA < valB ? -1 : valA > valB ? 1 : 0;
    return ordre === 'desc' ? -cmp : cmp;
  });

  // Rappel des annees de naissance correspondant a chaque categorie d'age,
  // pour la saison du tournoi actif — l'organisateur n'a pas a refaire le
  // calcul (age atteint dans la saison = annee_debut - annee_naissance, cf.
  // categorieService) de tete a chaque inscription. Uniquement pour le
  // groupe Jeunes (les categories Adultes sont basees sur le classement,
  // pas l'age).
  let rappelAnneesJeunes = null;
  if (groupe === 'jeunes' && saisonDePhase) {
    rappelAnneesJeunes = categories
      .filter((c) => c.type === 'age')
      .map((c) => {
        // borne_forte = age minimum -> annee de naissance la plus RECENTE ;
        // borne_faible = age maximum -> annee de naissance la plus ANCIENNE.
        // L'une ou l'autre peut etre null (borne ouverte, ex. Poussins sans
        // age minimum) : pas d'annee correspondante dans ce cas, plutot que
        // de la calculer a tort a partir de null (bug deja rencontre :
        // annee_debut - null vaut annee_debut en JS, affichait une annee
        // absurde comme borne).
        const anneeMin = c.borne_faible !== null && c.borne_faible !== undefined ? saisonDePhase.annee_debut - c.borne_faible : null;
        const anneeMax = c.borne_forte !== null && c.borne_forte !== undefined ? saisonDePhase.annee_debut - c.borne_forte : null;

        let libelle;
        if (anneeMin !== null && anneeMax !== null) libelle = anneeMin === anneeMax ? String(anneeMin) : `${anneeMin} ou ${anneeMax}`;
        else if (anneeMin !== null) libelle = `${anneeMin} et après`;
        else if (anneeMax !== null) libelle = `${anneeMax} et avant`;
        else libelle = 'toutes années';

        return { nom: c.nom, libelle };
      });
  }

  res.render('joueurs/liste', {
    titre: 'Joueurs',
    cheminActuel: req.originalUrl,
    joueursAvecCategorie,
    clubs,
    categories: categoriesFiltrables,
    phase,
    groupe,
    saisonDePhase,
    rappelAnneesJeunes,
    compteursCategories,
    recherche: req.query.recherche || '',
    clubId,
    categorieInscriteId,
    anneesNaissance,
    anneesNaissanceDisponibles: joueursDb.listerAnneesNaissanceDistinctes(),
    numeroLicence,
    tri,
    ordre,
    messageFlash: construireMessageFlash(req.query),
    messageFlashType: 'succes',
  });
});

function construireMessageFlash(query) {
  if (query.import === 'ok') return construireMessageImport(query);
  if (query.inscriptionMasse === 'ok') return construireMessageInscriptionMasse(query);
  if (query.desinscriptionMasse === 'ok') return construireMessageDesinscriptionMasse(query);
  if (query.suppressionMasse === 'ok') return `${Number(query.nombre || 0)} joueur(s) supprimé(s).`;
  if (query.viderBase === 'ok') return `Base des joueurs vidée : ${Number(query.nombre || 0)} joueur(s) supprimé(s).`;
  return null;
}

function construireMessageImport(query) {
  const crees = Number(query.crees || 0);
  const modifies = Number(query.modifies || 0);
  const desinscrits = Number(query.desinscrits || 0);
  const conserves = Number(query.conserves || 0);
  const ignoreesAge = Number(query.ignoreesAge || 0);
  const ignoreesClassement = Number(query.ignoreesClassement || 0);
  const ignoreesInconnu = Number(query.ignoreesInconnu || 0);
  const ignorees = ignoreesAge + ignoreesClassement + ignoreesInconnu;
  let message = `Import terminé : ${crees} joueur(s) créé(s), ${modifies} modifié(s) — sélectionnez-les ci-dessous puis "Inscrire la sélection" pour les inscrire au groupe actif`;
  if (desinscrits) message += `, ${desinscrits} désinscrit(s) du groupe actif (absent(s) du fichier)`;
  if (conserves) message += `, ${conserves} conservé(s) malgré l'absence du fichier (déjà inscrit(s) à un match joué)`;
  if (ignorees) {
    message += `. ⚠ ${ignorees} ligne(s) du fichier ignorée(s) car non éligible(s) à ce groupe : ${ignoreesAge} pour cause d'âge, ${ignoreesClassement} pour un classement trop fort (hors des catégories définies), ${ignoreesInconnu} pour une cause indéterminée`;
  }
  return `${message}.`;
}

function construireMessageInscriptionMasse(query) {
  const joueursTraites = Number(query.joueurs || 0);
  const inscriptionsCreees = Number(query.inscriptions || 0);
  const sansCategorie = Number(query.sansCategorie || 0);
  let message = `Inscription en masse : ${joueursTraites} joueur(s) traité(s), ${inscriptionsCreees} inscription(s) créée(s) (un jeune peut compter pour 2 catégories)`;
  if (sansCategorie) message += `. ⚠ ${sansCategorie} joueur(s) n'ont aucune catégorie éligible et n'ont pas été inscrits`;
  return `${message}.`;
}

function construireMessageDesinscriptionMasse(query) {
  const joueursTraites = Number(query.joueurs || 0);
  const inscriptionsSupprimees = Number(query.inscriptions || 0);
  const conserves = Number(query.conserves || 0);
  let message = `Désinscription en masse : ${inscriptionsSupprimees} inscription(s) retirée(s) pour ${joueursTraites} joueur(s) (catégories du groupe actif uniquement).`;
  if (conserves) message += ` ⚠ ${conserves} inscription(s) conservée(s) : ces joueurs sont dans un tirage déjà validé et disparaîtraient du classement.`;
  return message;
}

// --- Création / édition ------------------------------------------------------
router.get('/nouveau', (req, res) => {
  const clubs = clubsDb.listerClubs();
  res.render('joueurs/formulaire', { titre: 'Nouveau joueur', cheminActuel: req.originalUrl, joueur: null, clubs, classementsValides: CLASSEMENTS_VALIDES, erreur: null });
});

// Reconstruit un objet "joueur" pour re-remplir le formulaire tel quel en
// cas d'erreur de validation (evite au organisateur de tout re-saisir).
function joueurDepuisFormulaire(body) {
  return {
    numero_licence: body.numeroLicence,
    nom: body.nom,
    prenom: body.prenom,
    sexe: body.sexe,
    classement: Number(body.classement) || CLASSEMENTS_VALIDES[0],
    club_id: body.clubId === '__nouveau__' ? '__nouveau__' : body.clubId ? Number(body.clubId) : null,
    club_nom_nouveau: body.nouveauClubNom || '',
    groupe_familial: body.groupeFamilial,
    annee_naissance: body.anneeNaissance,
  };
}

// Champs d'une fiche existante que la saisie remplacerait (cf. POST / :
// licence deja connue). Une annee de naissance laissee vide conserve l'ancienne.
function listerDifferences(existant, saisie, clubs) {
  const club = clubs.find((c) => c.id === saisie.club_id);
  const clubSaisi = saisie.club_id === '__nouveau__' ? saisie.club_nom_nouveau.trim() : club && club.nom;
  return [
    ['Nom', existant.nom, saisie.nom.trim()],
    ['Prénom', existant.prenom, saisie.prenom.trim()],
    ['Sexe', existant.sexe, saisie.sexe],
    ['Classement', existant.classement, saisie.classement],
    ['Année de naissance', existant.annee_naissance, saisie.annee_naissance || existant.annee_naissance],
    ['Club', existant.club_nom, clubSaisi],
    ['Groupe familial', existant.groupe_familial, saisie.groupe_familial],
  ]
    .map(([champ, avant, apres]) => ({ champ, avant: String(avant || '—'), apres: String(apres || '—') }))
    .filter((d) => d.avant !== d.apres);
}

// Determine le club_id final a partir des champs du formulaire (select +
// champ "nouveau club" revele au besoin, cf. formulaire.ejs) : cree le club
// a la volee si son nom est saisi pour la 1ere fois (meme logique qu'avant,
// juste pilotee par un <select> plutot qu'un champ texte libre).
function resoudreClubId(body) {
  if (body.clubId === '__nouveau__') return clubsDb.obtenirOuCreerClubParNom(body.nouveauClubNom);
  return body.clubId ? Number(body.clubId) : null;
}

// L'année de naissance est indispensable pour calculer une catégorie d'âge
// (categorieService) : sans elle, un joueur ajouté pendant que le groupe actif
// est "jeunes" n'aurait aucune catégorie éligible (cf. bug déjà rencontré côté
// import — "AUCUNE" catégorie). Non requise en "adultes" (le classement seul
// suffit à déterminer l'éligibilité).
function anneeNaissanceManquante(groupeActif, anneeNaissance) {
  return groupeActif === 'jeunes' && !anneeNaissance;
}

// Saison servant de reference pour valider une annee de naissance (cf.
// categorieService.erreurAnneeNaissance) : celle du tournoi actif si un tour
// est selectionne, sinon la plus recente creee (meme repli que
// "saisonReference" dans la liste des joueurs ci-dessus).
function resoudreSaisonReference(phase) {
  if (phase && phase.saison_id) return saisonsDb.obtenirSaison(phase.saison_id);
  return saisonsDb.listerSaisons()[0] || null;
}

// Aucune auto-inscription nulle part dans ce fichier (ni creation manuelle,
// ni import) : demande explicite de l'organisateur. Un joueur cree/importe
// doit toujours etre selectionne puis inscrit via "Inscrire la selection"
// ci-dessous (POST /inscriptions/masse), qui calcule lui-meme ses categories
// eligibles au moment de l'inscription.

router.post('/', (req, res) => {
  const { numeroLicence, nom, prenom, sexe, classement, groupeFamilial, anneeNaissance } = req.body;
  const numeroLicenceNettoye = (numeroLicence || '').trim();
  const clubs = clubsDb.listerClubs();

  if (!numeroLicenceNettoye) {
    return res.render('joueurs/formulaire', {
      titre: 'Nouveau joueur', cheminActuel: req.originalUrl, joueur: joueurDepuisFormulaire(req.body), clubs, classementsValides: CLASSEMENTS_VALIDES,
      erreur: 'Le numéro de licence est obligatoire.',
    });
  }
  if (anneeNaissanceManquante(res.locals.groupeActif, anneeNaissance)) {
    return res.render('joueurs/formulaire', {
      titre: 'Nouveau joueur', cheminActuel: req.originalUrl, joueur: joueurDepuisFormulaire(req.body), clubs, classementsValides: CLASSEMENTS_VALIDES,
      erreur: 'L\'année de naissance est obligatoire pour ajouter un joueur en catégorie jeunes.',
    });
  }
  const erreurAnnee = categorieService.erreurAnneeNaissance(
    Number(anneeNaissance) || null,
    resoudreSaisonReference(res.locals.phaseActif),
    categoriesDb.listerCategories()
  );
  if (erreurAnnee) {
    return res.render('joueurs/formulaire', {
      titre: 'Nouveau joueur', cheminActuel: req.originalUrl, joueur: joueurDepuisFormulaire(req.body), clubs, classementsValides: CLASSEMENTS_VALIDES,
      erreur: erreurAnnee,
    });
  }
  const phase = res.locals.phaseActif;
  const groupe = res.locals.groupeActif;

  if (!phase || !groupe) {
    return res.render('joueurs/formulaire', {
      titre: 'Nouveau joueur', cheminActuel: req.originalUrl, joueur: joueurDepuisFormulaire(req.body), clubs, classementsValides: CLASSEMENTS_VALIDES,
      erreur: 'Choisissez un tournoi actif (en haut de la page) avant d\'ajouter un joueur : c\'est lui qui détermine le groupe (Adultes/Jeunes) utilisé pour valider son année de naissance.',
    });
  }

  // Un numero de licence deja connu n'est plus forcement une erreur : ce
  // peut etre le meme joueur physique, deja importe/ajoute pour l'AUTRE
  // groupe (cf. import), qu'on est simplement en train de rattacher au
  // groupe actif — dans ce cas, on modifie sa fiche (jamais deux lignes
  // pour le meme numero de licence), apres confirmation (cf. plus bas). Ce
  // n'est une vraie erreur que s'il est deja inscrit au groupe actif lui-meme.
  const existant = joueursDb.obtenirJoueurParNumeroLicence(numeroLicenceNettoye);
  const dejaInscritAuGroupeActif =
    existant &&
    inscriptionsDb
      .listerInscriptionsParPhase(phase.id)
      .some((i) => i.joueur_id === existant.id && i.categorie_type === TYPE_PAR_GROUPE[groupe]);
  if (dejaInscritAuGroupeActif) {
    return res.render('joueurs/formulaire', {
      titre: 'Nouveau joueur', cheminActuel: req.originalUrl, joueur: joueurDepuisFormulaire(req.body), clubs, classementsValides: CLASSEMENTS_VALIDES,
      erreur: `Le numéro de licence "${numeroLicenceNettoye}" est déjà utilisé par un autre joueur (deux joueurs peuvent partager le même nom, jamais le même numéro de licence).`,
    });
  }

  // La fiche existante (peut-etre celle d'un AUTRE joueur, en cas de faute de
  // frappe) n'est remplacee qu'apres confirmation, differences a l'appui. Le
  // numero confirme est compare : le changer ensuite redemande confirmation.
  if (existant && req.body.licenceConfirmee !== numeroLicenceNettoye) {
    return res.render('joueurs/formulaire', {
      titre: 'Nouveau joueur', cheminActuel: req.originalUrl, joueur: joueurDepuisFormulaire(req.body), clubs, classementsValides: CLASSEMENTS_VALIDES,
      erreur: null,
      ficheExistante: existant,
      differences: listerDifferences(existant, joueurDepuisFormulaire(req.body), clubs),
    });
  }

  const clubId = resoudreClubId(req.body);
  // Si le formulaire est soumis sans annee de naissance (facultative en
  // Adultes) alors que ce joueur en a deja une (import/ajout cote Jeunes),
  // on la garde plutot que de l'effacer — cf. meme garde-fou dans
  // appliquerDiffImport.
  const anneeNaissanceFinale = anneeNaissance ? Number(anneeNaissance) : existant ? existant.annee_naissance : null;
  const champsJoueur = {
    numeroLicence: numeroLicenceNettoye,
    nom: nom.trim(),
    prenom: prenom.trim(),
    sexe,
    classement: Number(classement) || undefined,
    clubId,
    groupeFamilial: groupeFamilial ? Number(groupeFamilial) : null,
    anneeNaissance: anneeNaissanceFinale,
  };
  // Fiche creee/mise a jour SANS inscription automatique (demande explicite
  // de l'organisateur) : le joueur apparait dans la liste comme "non inscrit",
  // a inscrire ensuite explicitement via "Inscrire la selection" ci-dessous.
  if (existant) joueursDb.modifierJoueur(existant.id, champsJoueur);
  else joueursDb.creerJoueur(champsJoueur);

  res.redirect('/joueurs');
});

// --- Import en masse (Excel/CSV) ----------------------------------------------
// IMPORTANT : ces routes doivent rester déclarées AVANT '/:id' ci-dessous,
// sinon Express matcherait '/:id' avec id="import" en premier.

// Retire une inscription, sauf si le joueur figure déjà dans un tirage validé
// de ce tournoi : il disparaîtrait de son classement. Le retire aussi d'un
// tirage encore en préparation. Retourne false si l'inscription est conservée.
function desinscrireSiPossible({ inscription_id: inscriptionId, joueur_id: joueurId, categorie_id: categorieId }, phaseId) {
  const tournoi = tournoisDb.obtenirTournoiParPhaseCategorie(phaseId, categorieId);
  if (tournoi) {
    if (inscriptionsDb.joueurADejaJoueDansTournoi(joueurId, tournoi.id)) return false;
    poulesDb.retirerJoueurDesPoulesNonValidees(tournoi.id, joueurId);
  }
  inscriptionsDb.desinscrireJoueur(inscriptionId);
  return true;
}

// Applique un diff calculé par joueursImportService : crée/met à jour les
// fiches joueur (identité globale, cf. joueursImportService.calculerDiffImport)
// SANS inscrire automatiquement les lignes du fichier dans le groupe actif
// (demande explicite de l'organisateur, même principe que l'ajout manuel
// ci-dessus) : il faut ensuite les sélectionner et cliquer "Inscrire la
// sélection". Les désinscriptions ci-dessous restent, elles, automatiques
// (logique indépendante : retirer un joueur absent du nouveau fichier n'a
// rien à voir avec inscrire les nouveaux), et ne sont effectuées que si
// autoriserDesinscription=true (garde-fou : jamais par défaut) — un joueur
// déjà inscrit à un match joué dans ce tournoi n'est jamais désinscrit (cf.
// inscriptionsDb.joueurADejaJoueDansTournoi) : il est alors conservé et
// compté à part.
function appliquerDiffImport({ aCreer, aModifier, aDesinscrire }, autoriserDesinscription, phase, groupe) {
  aCreer.forEach((ligne) => {
    const clubId = clubsDb.obtenirOuCreerClubParNom(ligne.club);
    joueursDb.creerJoueur({ ...ligne, clubId });
  });
  aModifier.forEach((ligne) => {
    const clubId = clubsDb.obtenirOuCreerClubParNom(ligne.club);
    // L'annee de naissance n'est pas requise dans un fichier Adultes (cf.
    // parserFichierJoueurs) : une ligne Adultes qui la laisse vide ne doit
    // JAMAIS effacer celle deja connue pour ce joueur cote Jeunes (import
    // croise, cf. routes/joueurs.js plus haut) — sinon sa categorie d'age
    // deviendrait incalculable a la prochaine consultation cote Jeunes.
    const anneeNaissance = ligne.anneeNaissance || joueursDb.obtenirJoueur(ligne.id).annee_naissance;
    joueursDb.modifierJoueur(ligne.id, { ...ligne, anneeNaissance, clubId });
  });

  let desinscrits = 0;
  let conserves = 0;
  const typeGroupe = TYPE_PAR_GROUPE[groupe];
  const inscriptionsDuTour = inscriptionsDb.listerInscriptionsParPhase(phase.id);
  aDesinscrire.forEach((joueur) => {
    const inscriptionsDuGroupe = inscriptionsDuTour.filter((i) => i.joueur_id === joueur.id && i.categorie_type === typeGroupe);
    inscriptionsDuGroupe.forEach((insc) => {
      if (autoriserDesinscription && desinscrireSiPossible(insc, phase.id)) desinscrits += 1;
      else conserves += 1;
    });
  });

  return { crees: aCreer.length, modifies: aModifier.length, desinscrits, conserves };
}

router.get('/import', (req, res) => {
  res.render('joueurs/import', { titre: 'Importer des joueurs', cheminActuel: req.originalUrl, erreurs: null });
});

// Modele telechargeable en plusieurs formats — certains organisateurs/
// arbitres n'ont pas Excel installe (cf. demande explicite), d'ou le choix
// entre xlsx (Excel), ods (LibreOffice/OpenOffice Calc), csv et txt.
const MIME_PAR_FORMAT_MODELE = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  csv: 'text/csv',
  txt: 'text/plain',
};

router.get('/import/modele.:format', (req, res) => {
  const format = req.params.format;
  if (!MIME_PAR_FORMAT_MODELE[format]) return envoyerErreur(req, res, 'Format de modele non supporte.', 404);

  const buffer = joueursImportService.genererModele(format);
  res.setHeader('Content-Type', MIME_PAR_FORMAT_MODELE[format]);
  res.setHeader('Content-Disposition', `attachment; filename="modele_joueurs.${format}"`);
  res.send(buffer);
});

router.post('/import', (req, res) => {
  uploadImport.single('fichier')(req, res, (erreurUpload) => {
    if (erreurUpload) {
      return res.render('joueurs/import', { titre: 'Importer des joueurs', cheminActuel: req.originalUrl, erreurs: [erreurUpload.message] });
    }
    if (!req.file) {
      return res.render('joueurs/import', { titre: 'Importer des joueurs', cheminActuel: req.originalUrl, erreurs: ['Aucun fichier reçu.'] });
    }

    const phase = res.locals.phaseActif;
    const groupe = res.locals.groupeActif;
    if (!phase || !groupe) {
      return res.render('joueurs/import', {
        titre: 'Importer des joueurs',
        cheminActuel: req.originalUrl,
        erreurs: ["Choisissez un tournoi actif (en haut de la page) avant d'importer : c'est lui qui détermine le groupe (Adultes/Jeunes) utilisé pour valider l'année de naissance."],
      });
    }

    const categories = categoriesDb.listerCategories();
    const saisonDePhase = resoudreSaisonReference(phase);

    const { lignes, erreurs, ignoreesAge, ignoreesClassement, ignoreesInconnu } = joueursImportService.parserFichierJoueurs(req.file.buffer, groupe, saisonDePhase, categories);
    if (erreurs.length) {
      return res.render('joueurs/import', { titre: 'Importer des joueurs', cheminActuel: req.originalUrl, erreurs });
    }

    // Deux ensembles distincts (cf. joueursImportService.calculerDiffImport) :
    // TOUTE la base pour reconnaitre un joueur deja connu pour l'AUTRE
    // groupe (evite une creation en doublon), et uniquement les joueurs
    // deja INSCRITS au groupe actif dans cette competition pour determiner
    // qui est absent du nouveau fichier.
    const existantsGlobal = joueursDb.listerJoueurs();
    const typeGroupe = TYPE_PAR_GROUPE[groupe];
    const idsCategoriesDuGroupe = new Set(categories.filter((c) => c.type === typeGroupe).map((c) => c.id));
    const inscritsGroupeIds = new Set(
      inscriptionsDb
        .listerInscriptionsParPhase(phase.id)
        .filter((i) => idsCategoriesDuGroupe.has(i.categorie_id))
        .map((i) => i.joueur_id)
    );
    const existantsGroupe = existantsGlobal.filter((j) => inscritsGroupeIds.has(j.id));

    const diff = joueursImportService.calculerDiffImport(existantsGlobal, existantsGroupe, lignes);

    // Rien à désinscrire : pas besoin de confirmation, on applique directement.
    if (!diff.aDesinscrire.length) {
      const resultat = appliquerDiffImport(diff, false, phase, groupe);
      return res.redirect(
        `/joueurs?import=ok&crees=${resultat.crees}&modifies=${resultat.modifies}&desinscrits=0&ignoreesAge=${ignoreesAge}&ignoreesClassement=${ignoreesClassement}&ignoreesInconnu=${ignoreesInconnu}`
      );
    }

    // Des désinscriptions sont impliquées : on ne les applique jamais sans
    // validation explicite de l'organisateur (garde-fou demandé). Les
    // compteurs ignorees* sont stockes avec le diff pour survivre jusqu'au
    // message final apres confirmation (cf. POST /import/confirmer ci-dessous).
    const jeton = importsEnAttente.stocker({ ...diff, ignoreesAge, ignoreesClassement, ignoreesInconnu });
    res.render('joueurs/import_confirmation', {
      titre: "Confirmer l'import",
      cheminActuel: req.originalUrl,
      jeton,
      aCreer: diff.aCreer,
      aModifier: diff.aModifier,
      aDesinscrire: diff.aDesinscrire,
      ignoreesAge,
      ignoreesClassement,
      ignoreesInconnu,
    });
  });
});

router.post('/import/confirmer', (req, res) => {
  const { jeton, desinscrire } = req.body;
  const diff = importsEnAttente.recuperer(jeton);

  if (!diff) {
    return res.render('joueurs/import', {
      titre: 'Importer des joueurs',
      cheminActuel: req.originalUrl,
      erreurs: ["Cette confirmation a expiré ou a déjà été traitée. Veuillez réimporter le fichier."],
    });
  }

  const phase = res.locals.phaseActif;
  const groupe = res.locals.groupeActif;
  importsEnAttente.supprimer(jeton);

  if (!phase || !groupe) {
    return res.render('joueurs/import', {
      titre: 'Importer des joueurs',
      cheminActuel: req.originalUrl,
      erreurs: ["Le tournoi actif a changé entre-temps. Merci de refaire l'import."],
    });
  }

  const resultat = appliquerDiffImport(diff, desinscrire === 'oui', phase, groupe);
  res.redirect(
    `/joueurs?import=ok&crees=${resultat.crees}&modifies=${resultat.modifies}&desinscrits=${resultat.desinscrits}&conserves=${resultat.conserves}` +
      `&ignoreesAge=${diff.ignoreesAge || 0}&ignoreesClassement=${diff.ignoreesClassement || 0}&ignoreesInconnu=${diff.ignoreesInconnu || 0}`
  );
});

// --- Reprise des inscrits du tour precedent (liste a cocher) ------------------
// Affichage seul : l'inscription passe par POST /inscriptions/masse ci-dessous.
router.get('/reprise', (req, res) => {
  const phase = res.locals.phaseActif;
  const groupe = res.locals.groupeActif;
  const reprise =
    phase && groupe
      ? repriseInscriptionsService.construireReprise(phase, groupe, resoudreSaisonReference(phase), categoriesDb.listerCategories())
      : null;
  if (!reprise) return res.redirect('/joueurs');
  res.render('joueurs/reprise', { titre: 'Reprendre les inscrits', cheminActuel: req.originalUrl, phase, groupe, ...reprise });
});

// --- Inscription au tournoi actif --------------------------------------------
// IMPORTANT : ces routes doivent rester déclarées AVANT '/:id' ci-dessous,
// sinon Express matcherait '/:id' avec id="inscriptions" en premier.
router.post('/inscriptions/:id/supprimer', (req, res) => {
  const inscription = inscriptionsDb.obtenirInscription(req.params.id);
  if (inscription && !desinscrireSiPossible(inscription, inscription.phase_id)) {
    return envoyerErreur(
      req,
      res,
      "Ce joueur est dans un tirage déjà validé : le désinscrire le ferait disparaître du classement. S'il n'est pas venu, marquez-le « Absent » dans Émargement."
    );
  }
  res.redirect(`/joueurs?${construireQueryFiltre(req.body)}`);
});

// --- Inscription en masse depuis la base des joueurs -------------------------
// L'organisateur selectionne N joueurs (filtres par nom/prénom/club) sans
// choisir de catégorie : chaque joueur est automatiquement inscrit dans
// TOUTES ses catégories éligibles DU GROUPE ACTIF (un jeune peut compter pour
// 2 categories jeunes... en pratique une seule ici puisque seul son groupe
// est considere) au sein de la compétition du tournoi actif. Un poussin/
// benjamin n'est jamais eligible a une categorie adulte (cf. categorieService).
router.post('/inscriptions/masse', (req, res) => {
  const phase = res.locals.phaseActif;
  const groupe = res.locals.groupeActif;
  const parametresRetour = construireQueryFiltre(req.body);

  if (!phase || !groupe) return res.redirect(`/joueurs?${parametresRetour}`);
  // Liste de reprise restee ouverte alors que le tournoi actif a change dans un
  // autre onglet : on n'inscrit personne au mauvais tour.
  if (req.body.phaseId && (Number(req.body.phaseId) !== phase.id || req.body.groupe !== groupe)) {
    return envoyerErreur(req, res, "Le tournoi actif a changé depuis l'affichage de cette liste : personne n'a été inscrit. Rouvrez la liste depuis la page Joueurs.");
  }

  const idsBruts = req.body.joueurIds;
  const joueurIds = (Array.isArray(idsBruts) ? idsBruts : idsBruts ? [idsBruts] : []).map(Number);

  const categories = categoriesDb.listerCategories();
  const saisons = saisonsDb.listerSaisons();
  const saisonDePhase = phase.saison_id ? saisonsDb.obtenirSaison(phase.saison_id) : saisons[0] || null;

  let nbJoueursTraites = 0;
  let nbInscriptionsCreees = 0;
  let nbSansCategorie = 0;

  joueurIds.forEach((joueurId) => {
    const joueur = joueursDb.obtenirJoueur(joueurId);
    if (!joueur) return;

    const categoriesEligibles = categorieService.calculerCategoriesJoueurPourGroupe(joueur, saisonDePhase, categories, groupe);
    if (!categoriesEligibles.length) {
      nbSansCategorie += 1;
      return;
    }

    nbJoueursTraites += 1;
    categoriesEligibles.forEach((cat) => {
      const { cree } = inscriptionsDb.inscrireJoueur({ competitionId: phase.competition_id, phaseId: phase.id, categorieId: cat.id, joueurId });
      if (cree) nbInscriptionsCreees += 1;
    });
  });

  res.redirect(
    `/joueurs?${parametresRetour}&inscriptionMasse=ok&joueurs=${nbJoueursTraites}&inscriptions=${nbInscriptionsCreees}&sansCategorie=${nbSansCategorie}`
  );
});

// --- Désinscription en masse depuis la base des joueurs -----------------------
// Symetrique de l'inscription en masse : retire, pour chaque joueur
// selectionne, ses inscriptions dans les catégories DU GROUPE ACTIF
// uniquement (une désinscription d'un adulte ne touche jamais a une
// éventuelle inscription jeune du même joueur, et inversement).
router.post('/desinscriptions/masse', (req, res) => {
  const phase = res.locals.phaseActif;
  const groupe = res.locals.groupeActif;
  const parametresRetour = construireQueryFiltre(req.body);

  if (!phase || !groupe) return res.redirect(`/joueurs?${parametresRetour}`);

  const idsBruts = req.body.joueurIds;
  const joueurIdsSelectionnes = new Set((Array.isArray(idsBruts) ? idsBruts : idsBruts ? [idsBruts] : []).map(Number));

  const categories = categoriesDb.listerCategories();
  const typeGroupe = TYPE_PAR_GROUPE[groupe];
  const idsCategoriesDuGroupe = new Set(categories.filter((c) => c.type === typeGroupe).map((c) => c.id));

  const inscriptionsASupprimer = inscriptionsDb
    .listerInscriptionsParPhase(phase.id)
    .filter((i) => joueurIdsSelectionnes.has(i.joueur_id) && idsCategoriesDuGroupe.has(i.categorie_id));

  const retirees = inscriptionsASupprimer.filter((i) => desinscrireSiPossible(i, phase.id));
  const joueursTouches = new Set(retirees.map((i) => i.joueur_id));
  const conservees = inscriptionsASupprimer.length - retirees.length;

  res.redirect(
    `/joueurs?${parametresRetour}&desinscriptionMasse=ok&joueurs=${joueursTouches.size}&inscriptions=${retirees.length}&conserves=${conservees}`
  );
});

// --- Suppression en masse depuis la base des joueurs --------------------------
// Contrairement a la désinscription en masse (qui ne retire qu'une
// participation au tournoi actif), ceci supprime le JOUEUR lui-meme —
// irréversible, cf. data-confirmer cote vue. S'arrete au premier joueur
// encore référencé dans un résultat de tableau final deja enregistré (meme
// garde-fou que "Vider la base des joueurs" ci-dessous) : ceux deja
// supprimés avant ce blocage le restent (pas de transaction globale, chaque
// suppression est indépendante).
router.post('/suppressions/masse', protectionService.exigerMotDePasse, (req, res) => {
  const parametresRetour = construireQueryFiltre(req.body);
  const idsBruts = req.body.joueurIds;
  const joueurIds = (Array.isArray(idsBruts) ? idsBruts : idsBruts ? [idsBruts] : []).map(Number);

  let nbSupprimes = 0;
  try {
    joueurIds.forEach((id) => {
      joueursDb.supprimerJoueur(id);
      nbSupprimes += 1;
    });
  } catch (erreur) {
    if (erreur.code && erreur.code.startsWith('SQLITE_CONSTRAINT')) {
      return envoyerErreur(
        req,
        res,
        `Suppression interrompue après ${nbSupprimes} joueur(s) supprimé(s) : un joueur de la sélection est encore référencé dans des résultats de poule ou de tableau final déjà enregistrés. Décochez-le et recommencez pour supprimer les autres.`
      );
    }
    throw erreur;
  }

  res.redirect(`/joueurs?${parametresRetour}&suppressionMasse=ok&nombre=${nbSupprimes}`);
});

// --- Vider entierement la base des joueurs (garde-fou : confirmation cote
// vue avant l'envoi) -----------------------------------------------------
// IMPORTANT : cette route doit rester declaree AVANT '/:id' ci-dessous,
// sinon Express matcherait '/:id' avec id="vider" en premier.
// Reutilise EXACTEMENT la meme logique que "Vider toute la base" de
// Parametrage (nettoie poules/tableaux/resultats AVANT les joueurs, dans le
// bon ordre, cf. reinitialisation.js) plutot qu'un DELETE FROM joueurs brut
// — l'ancienne version echouait des qu'un resultat de poule ou de tableau
// final avait deja ete saisi (meme un tournoi termine depuis longtemps),
// ce qui rendait le bouton quasi inutilisable en pratique (cf. discussion :
// l'utilisateur doit pouvoir repartir a zero une fois la saison terminee).
router.post('/vider', protectionService.exigerMotDePasse, (req, res) => {
  const nombreAvant = joueursDb.listerJoueurs().length;
  try {
    reinitialisationDb.viderDonneesSaufClubsEtTournois();
  } catch (erreur) {
    if (erreur.code && erreur.code.startsWith('SQLITE_CONSTRAINT')) {
      return envoyerErreur(
        req,
        res,
        "Impossible de vider la base des joueurs : une donnée inattendue bloque encore la suppression. Aucun joueur n'a été supprimé."
      );
    }
    throw erreur;
  }
  res.redirect(`/joueurs?viderBase=ok&nombre=${nombreAvant}`);
});

router.get('/:id/modifier', (req, res) => {
  const joueur = joueursDb.obtenirJoueur(req.params.id);
  if (!joueur) return envoyerErreur(req, res, 'Joueur introuvable.', 404);
  const clubs = clubsDb.listerClubs();
  res.render('joueurs/formulaire', { titre: 'Modifier un joueur', cheminActuel: req.originalUrl, joueur, clubs, classementsValides: CLASSEMENTS_VALIDES, erreur: null });
});

router.post('/:id', (req, res) => {
  const { numeroLicence, nom, prenom, sexe, classement, groupeFamilial, anneeNaissance } = req.body;
  const numeroLicenceNettoye = (numeroLicence || '').trim();
  const clubs = clubsDb.listerClubs();
  const joueurExistant = joueursDb.obtenirJoueur(req.params.id);
  if (!joueurExistant) return envoyerErreur(req, res, 'Joueur introuvable.', 404);

  if (!numeroLicenceNettoye) {
    return res.render('joueurs/formulaire', {
      titre: 'Modifier un joueur', cheminActuel: req.originalUrl, joueur: joueurDepuisFormulaire(req.body), clubs, classementsValides: CLASSEMENTS_VALIDES,
      erreur: 'Le numéro de licence est obligatoire.',
    });
  }
  if (anneeNaissanceManquante(res.locals.groupeActif, anneeNaissance)) {
    return res.render('joueurs/formulaire', {
      titre: 'Modifier un joueur', cheminActuel: req.originalUrl, joueur: joueurDepuisFormulaire(req.body), clubs, classementsValides: CLASSEMENTS_VALIDES,
      erreur: 'L\'année de naissance est obligatoire pour un joueur en catégorie jeunes.',
    });
  }
  const erreurAnnee = categorieService.erreurAnneeNaissance(
    Number(anneeNaissance) || null,
    resoudreSaisonReference(res.locals.phaseActif),
    categoriesDb.listerCategories()
  );
  if (erreurAnnee) {
    return res.render('joueurs/formulaire', {
      titre: 'Modifier un joueur', cheminActuel: req.originalUrl, joueur: joueurDepuisFormulaire(req.body), clubs, classementsValides: CLASSEMENTS_VALIDES,
      erreur: erreurAnnee,
    });
  }
  const autreJoueur = joueursDb.obtenirJoueurParNumeroLicence(numeroLicenceNettoye);
  if (autreJoueur && String(autreJoueur.id) !== String(req.params.id)) {
    return res.render('joueurs/formulaire', {
      titre: 'Modifier un joueur', cheminActuel: req.originalUrl, joueur: joueurDepuisFormulaire(req.body), clubs, classementsValides: CLASSEMENTS_VALIDES,
      erreur: `Le numéro de licence "${numeroLicenceNettoye}" est déjà utilisé par un autre joueur (deux joueurs peuvent partager le même nom, jamais le même numéro de licence).`,
    });
  }

  const clubId = resoudreClubId(req.body);
  joueursDb.modifierJoueur(req.params.id, {
    numeroLicence: numeroLicenceNettoye,
    nom: nom.trim(),
    prenom: prenom.trim(),
    sexe,
    classement: Number(classement) || undefined,
    clubId,
    groupeFamilial: groupeFamilial ? Number(groupeFamilial) : null,
    anneeNaissance: anneeNaissance ? Number(anneeNaissance) : null,
  });
  res.redirect('/joueurs');
});

router.post('/:id/supprimer', (req, res) => {
  joueursDb.supprimerJoueur(req.params.id);
  res.redirect(`/joueurs?${construireQueryFiltre(req.body)}`);
});

module.exports = router;

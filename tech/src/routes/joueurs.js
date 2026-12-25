// ============================================================================
// Route - Joueurs : fiche joueur (CRUD) et inscription au tournoi actif
// (cas d'usage 1 : inscrire les joueurs dans les catégories — la catégorie
// est toujours calculée automatiquement, jamais choisie à la main)
// ============================================================================

const express = require('express');
const router = express.Router();
const multer = require('multer');
const querystring = require('querystring');

const joueursDb = require('../db/requetes/joueurs');
const protectionService = require('../services/protectionService');
const { envoyerErreur } = require('../services/erreurService');
const clubsDb = require('../db/requetes/clubs');
const categoriesDb = require('../db/requetes/categories');
const saisonsDb = require('../db/requetes/saisons');
const inscriptionsDb = require('../db/requetes/inscriptions');
const categorieService = require('../services/categorieService');
const { CLASSEMENTS_VALIDES, CLASSEMENT_FEMININ_MIN, estClassementValide } = require('../db/classementsValides');
const joueursImportService = require('../services/joueursImportService');
const importsEnAttente = require('../services/importsEnAttenteJoueurs');
const rechercheJoueurService = require('../services/rechercheJoueurService');
const { contientTousLesMots, formaterNumeroLicence, formaterClassement } = require('../services/texteService');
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
  if (source.tri) params.set('tri', source.tri);
  if (source.ordre) params.set('ordre', source.ordre);
  return params.toString();
}

// Filtres a retrouver apres l'edition d'une fiche : la liste les transmet dans
// un seul parametre `retour` (cf. joueurs/liste.ejs), pour ne pas les confondre
// avec les champs du formulaire (clubId, numeroLicence).
function filtresRetour(retour) {
  return construireQueryFiltre(querystring.parse(typeof retour === 'string' ? retour : ''));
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
  const recherche = (req.query.recherche || '').trim();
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

  // Juste apres un import : seuls les joueurs du fichier sont affiches, deja
  // coches, prets a etre inscrits (cf. POST /import).
  const importes = req.query.importes ? importsEnAttente.recuperer(req.query.importes) : null;
  const idsImportes = importes ? new Set(importes.ids) : null;

  const joueursFiltres = joueurs.filter((j) => {
    if (idsImportes && !idsImportes.has(j.id)) return false;
    if (clubId && j.club_id !== clubId) return false;
    if (anneesNaissance.length && !anneesNaissance.includes(j.annee_naissance)) return false;
    if (numeroLicence && !j.numero_licence.includes(numeroLicence)) return false;
    return contientTousLesMots(`${j.nom} ${j.prenom}`, recherche);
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
        coche: Boolean(idsImportes) && !inscriptionsParJoueur.has(j.id),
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
    filtres: construireQueryFiltre(req.query),
    affichageImport: Boolean(idsImportes),
    messageFlash: construireMessageFlash(req.query),
    messageFlashType: req.query.enregistre && req.query.sansCategorie === '1' ? 'alerte' : 'succes',
  });
});

function construireMessageFlash(query) {
  if (query.import === 'ok') return construireMessageImport(query);
  if (query.inscriptionMasse === 'ok') return construireMessageInscriptionMasse(query);
  if (query.desinscriptionMasse === 'ok') return construireMessageDesinscriptionMasse(query);
  if (query.suppressionMasse === 'ok') return `${Number(query.nombre || 0)} joueur(s) supprimé(s).`;
  if (query.enregistre) return construireMessageEnregistrement(query);
  return null;
}

// Resultat de l'enregistrement d'une fiche, relu en base : l'URL ne transporte
// que l'id du joueur.
function construireMessageEnregistrement(query) {
  const joueur = joueursDb.obtenirJoueur(query.enregistre);
  if (!joueur) return null;
  const nom = `${joueur.nom} ${joueur.prenom}`;
  if (query.deplace) return `${nom} : fiche enregistrée${query.inscritEn ? ` et joueur inscrit (${query.inscritEn})` : ''}. Son inscription a changé de catégorie (${query.deplace}) : pointez-le à nouveau dans Émargement.`;
  if (query.inscritEn) return `${nom} : fiche enregistrée et joueur inscrit (${query.inscritEn}).`;
  if (query.sansCategorie === '1') return `${nom} : fiche enregistrée, mais joueur non inscrit (aucune catégorie de ce tournoi ne lui correspond).`;
  return `${nom} : fiche enregistrée.`;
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
  let message = `Import terminé : ${crees} joueur(s) créé(s), ${modifies} modifié(s). Ils sont cochés ci-dessous : cliquez sur "Inscrire la sélection" pour les inscrire au groupe actif`;
  const aCorriger = Number(query.aCorriger || 0);
  if (aCorriger) message += `, ${aCorriger} ligne(s) à corriger non importée(s)`;
  if (desinscrits) message += `, ${desinscrits} désinscrit(s) du groupe actif (absent(s) du fichier)`;
  if (conserves) message += `, ${conserves} conservé(s) malgré l'absence du fichier (déjà inscrit(s) à un match joué)`;
  if (ignorees) {
    message += `. ⚠ ${ignorees} ligne(s) du fichier ignorée(s) car non éligible(s) à ce groupe : ${ignoreesAge} pour cause d'âge, ${ignoreesClassement} pour un classement trop fort (hors des catégories définies), ${ignoreesInconnu} pour une cause indéterminée`;
  }
  message += '.';
  const importes = importsEnAttente.recuperer(query.importes);
  const bloques = (importes && importes.classementsBloques) || [];
  if (bloques.length) {
    const reste = bloques.length > 10 ? ` et ${bloques.length - 10} autre(s)` : '';
    message += ` ⚠ ${bloques.length} classement(s) non modifié(s), car bloqué(s) pour les joueurs déjà tirés cette saison : ${bloques.slice(0, 10).join(', ')}${reste}. Si la fiche est fausse, corrigez-la dans la fiche du joueur.`;
  }
  return message;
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
// `retour` : filtres de la liste (cf. filtresRetour).
function afficherFormulaire(req, res, { joueur, erreur = null, ficheExistante = null, differences = [], message = null, messageType = 'succes' }) {
  const idJoueur = joueur && joueur.id ? joueur.id : null;
  const enregistre = idJoueur ? joueursDb.obtenirJoueur(idJoueur) : ficheExistante;
  const groupeFamilial = enregistre && enregistre.groupe_familial;
  const tous = joueursDb.listerJoueurs().filter((j) => !enregistre || j.id !== enregistre.id);
  res.render('joueurs/formulaire', {
    titre: idJoueur ? 'Modifier un joueur' : 'Nouveau joueur',
    cheminActuel: req.originalUrl,
    joueur,
    clubs: clubsDb.listerClubs(),
    classementsValides: CLASSEMENTS_VALIDES,
    classementFemininMin: CLASSEMENT_FEMININ_MIN,
    famille: groupeFamilial ? tous.filter((j) => j.groupe_familial === groupeFamilial) : [],
    libellesParents: tous.map(libelleParent),
    retour: filtresRetour(req.body.retour || req.query.retour),
    erreur,
    ficheExistante,
    differences,
    tourBloquant: verrouClassement(enregistre, resoudreSaisonReference(res.locals.phaseActif)),
    corrigerClassement: req.body.corrigerClassement === 'on',
    messageFlash: message,
    messageFlashType: messageType,
  });
}

router.get('/nouveau', (req, res) => {
  // Apres "Enregistrer et ajouter un autre" : meme club, et le resultat du
  // joueur precedent au-dessus du formulaire vide.
  const clubId = Number(req.query.clubId) || null;
  afficherFormulaire(req, res, {
    joueur: clubId ? { club_id: clubId, classement: CLASSEMENTS_VALIDES[0] } : null,
    message: construireMessageEnregistrement(req.query),
    messageType: req.query.sansCategorie === '1' ? 'alerte' : 'succes',
  });
});

// Reconstruit un objet "joueur" pour re-remplir le formulaire tel quel en
// cas d'erreur de validation (evite au organisateur de tout re-saisir).
function joueurDepuisFormulaire(body, id = null) {
  return {
    id,
    numero_licence: body.numeroLicence,
    nom: body.nom,
    prenom: body.prenom,
    sexe: body.sexe,
    classement: Number(body.classement) || (id && joueursDb.obtenirJoueur(id).classement) || CLASSEMENTS_VALIDES[0],
    club_id: body.clubId === '__nouveau__' ? '__nouveau__' : body.clubId ? Number(body.clubId) : null,
    club_nom_nouveau: body.nouveauClubNom || '',
    parent: body.parent || '',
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
    ['Classement', formaterClassement(existant.sexe, existant.classement), formaterClassement(saisie.sexe, saisie.classement)],
    ['Année de naissance', existant.annee_naissance, saisie.annee_naissance || existant.annee_naissance],
    ['Club', existant.club_nom, clubSaisi],
  ]
    .map(([champ, avant, apres]) => ({ champ, avant: String(avant || '—'), apres: String(apres || '—') }))
    .filter((d) => d.avant !== d.apres);
}

// Un parent se choisit par son nom dans une liste (cf. formulaire.ejs) : la
// licence en fin de libelle le designe sans ambiguite.
function libelleParent(joueur) {
  return `${joueur.nom} ${joueur.prenom} (${joueur.numero_licence})`;
}

// Parent choisi dans le formulaire : null si le champ est vide, undefined si le
// texte ne designe personne.
function trouverParent(body) {
  const texte = (body.parent || '').trim();
  if (!texte) return null;
  return joueursDb.listerJoueurs().find((j) => libelleParent(j) === texte);
}

// Numero de famille a enregistrer sur la fiche. Sans choix explicite, la
// famille deja connue est conservee. Les groupes sont numerotes tout seuls : un
// parent qui n'en avait pas encore en recoit un.
function resoudreGroupeFamilial(body, existant, parent) {
  if (parent) {
    if (parent.groupe_familial) return parent.groupe_familial;
    const groupe = (existant && existant.groupe_familial) || joueursDb.prochainGroupeFamilial();
    joueursDb.definirGroupeFamilial(parent.id, groupe);
    return groupe;
  }
  if (body.quitterFamille === 'on') return null;
  return existant ? existant.groupe_familial : null;
}

// --- Classement bloque en cours de saison (demande de l'organisateur : un
// joueur ne change pas de classement entre les deux tours). Des qu'il figure
// dans un tirage valide de la saison, seul un classement mal saisi se corrige,
// en cochant la case prevue sur sa fiche ; un import ne le modifie jamais. Une
// nouvelle saison repart libre.
function verrouClassement(joueur, saison) {
  return joueur && saison ? inscriptionsDb.premierTourTirageValide(joueur.id, saison.id) : null;
}

// Classement ou sexe : les deux determinent la categorie (cf. texteService,
// XX-D). Un classement non transmis (liste grisee) n'est pas un changement.
function classementModifie(joueur, sexe, classement) {
  return sexe !== joueur.sexe || Boolean(Number(classement) && Number(classement) !== joueur.classement);
}

// Message de refus si la saisie change un classement bloque sans la case de
// correction, ou null.
function erreurClassementBloque(req, res, joueur) {
  if (req.body.corrigerClassement === 'on' || !classementModifie(joueur, req.body.sexe, req.body.classement)) return null;
  const tour = verrouClassement(joueur, resoudreSaisonReference(res.locals.phaseActif));
  if (!tour) return null;
  return `Le classement de ${joueur.nom} ${joueur.prenom} (${formaterClassement(joueur.sexe, joueur.classement)}) est bloqué depuis le ${tour} : il ne change pas entre deux tours. S'il a été mal saisi, cochez « Corriger une erreur de saisie ».`;
}

// Apres un changement de classement : les inscriptions adultes de la saison
// suivent la nouvelle categorie, sauf la ou le tirage est deja valide (le
// joueur y garde sa categorie et ses points). Retourne les tours concernes.
function deplacerInscriptions(joueurId, saison) {
  if (!saison) return [];
  const categories = categoriesDb.listerCategories();
  const [cible] = categorieService.calculerCategoriesJoueurPourGroupe(joueursDb.obtenirJoueur(joueurId), saison, categories, 'adultes');
  if (!cible) return [];
  return inscriptionsDb
    .listerInscriptionsAdultesSaison(joueurId, saison.id)
    .filter((i) => i.categorie_id !== cible.id && desinscrireSiPossible(i, i.phase_id))
    .map((i) => {
      inscriptionsDb.inscrireJoueur({ competitionId: i.competition_id, phaseId: i.phase_id, categorieId: cible.id, joueurId });
      return i.phase_nom;
    });
}

// Inscrit un joueur dans ses categories du groupe actif. Retourne celles
// trouvees (aucune = non eligible) et le nombre d'inscriptions nouvelles.
function inscrireAuTournoiActif(joueur, phase, groupe, categories, saison) {
  const eligibles = categorieService.calculerCategoriesJoueurPourGroupe(joueur, saison, categories, groupe);
  const creees = eligibles.filter(
    (cat) => inscriptionsDb.inscrireJoueur({ competitionId: phase.competition_id, phaseId: phase.id, categorieId: cat.id, joueurId: joueur.id }).cree
  );
  return { eligibles, creees: creees.length };
}

// Suite de l'enregistrement selon le bouton clique : inscrire ou non, puis
// revenir a la liste filtree ou enchainer sur un autre joueur du meme club.
// `ancien` : fiche avant modification, null pour un nouveau joueur.
function terminerEnregistrement(req, res, joueurId, ancien = null) {
  const { action } = req.body;
  const phase = res.locals.phaseActif;
  const groupe = res.locals.groupeActif;
  const joueur = joueursDb.obtenirJoueur(joueurId);
  const params = new URLSearchParams(filtresRetour(req.body.retour));
  const suite = new URLSearchParams({ enregistre: joueurId });
  if (ancien && classementModifie(ancien, joueur.sexe, joueur.classement)) {
    const tours = deplacerInscriptions(joueurId, resoudreSaisonReference(phase));
    if (tours.length) suite.set('deplace', tours.join(', '));
  }

  if (['inscrire', 'inscrire-autre'].includes(action) && phase && groupe) {
    const { eligibles } = inscrireAuTournoiActif(joueur, phase, groupe, categoriesDb.listerCategories(), resoudreSaisonReference(phase));
    if (eligibles.length) suite.set('inscritEn', eligibles.map((c) => c.nom).join(', '));
    else suite.set('sansCategorie', '1');
  }
  if (['autre', 'inscrire-autre'].includes(action)) {
    if (joueur.club_id) suite.set('clubId', joueur.club_id);
    suite.set('retour', params.toString());
    return res.redirect(`/joueurs/nouveau?${suite}`);
  }
  res.redirect(`/joueurs?${[params, suite].map(String).filter(Boolean).join('&')}`);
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
// ni import) : demande explicite de l'organisateur. Un joueur n'est inscrit
// que par un clic qui le dit : "Enregistrer et inscrire" sur sa fiche, ou
// "Inscrire la selection" dans la liste (POST /inscriptions/masse).

// Controles communs a la creation et a la modification. Retourne le message
// d'erreur a afficher, ou null si la saisie est valide.
function erreurSaisie(req, res, numeroLicence) {
  const { nom, prenom, sexe, classement, anneeNaissance } = req.body;
  if (!numeroLicence) return 'Le numéro de licence est obligatoire.';
  if (!(nom || '').trim() || !(prenom || '').trim()) return 'Le nom et le prénom sont obligatoires.';
  if (classement && !estClassementValide(sexe, Number(classement))) {
    return sexe === 'F'
      ? `Le classement d'une joueuse va de 95-D à ${CLASSEMENT_FEMININ_MIN}-D.`
      : 'Le classement choisi est invalide.';
  }
  if (anneeNaissanceManquante(res.locals.groupeActif, anneeNaissance)) {
    return "L'année de naissance est obligatoire pour un joueur en catégorie jeunes.";
  }
  const erreurAnnee = categorieService.erreurAnneeNaissance(
    Number(anneeNaissance) || null,
    resoudreSaisonReference(res.locals.phaseActif),
    categoriesDb.listerCategories()
  );
  if (erreurAnnee) return erreurAnnee;
  if (trouverParent(req.body) === undefined) {
    return `Aucun joueur ne correspond à « ${req.body.parent.trim()} » : choisissez le membre de sa famille dans la liste proposée, ou laissez ce champ vide.`;
  }
  return null;
}

router.post('/', (req, res) => {
  const { nom, prenom, sexe, classement, anneeNaissance } = req.body;
  const numeroLicence = formaterNumeroLicence(req.body.numeroLicence);
  const phase = res.locals.phaseActif;
  const groupe = res.locals.groupeActif;
  const refuser = (erreur) => afficherFormulaire(req, res, { joueur: joueurDepuisFormulaire(req.body), erreur });

  const erreur = erreurSaisie(req, res, numeroLicence);
  if (erreur) return refuser(erreur);
  if (!phase || !groupe) {
    return refuser("Choisissez un tournoi actif (en haut de la page) avant d'ajouter un joueur : c'est lui qui détermine le groupe (Adultes/Jeunes) utilisé pour valider son année de naissance.");
  }

  // Un numero de licence deja connu n'est plus forcement une erreur : ce
  // peut etre le meme joueur physique, deja importe/ajoute pour l'AUTRE
  // groupe (cf. import), qu'on est simplement en train de rattacher au
  // groupe actif — dans ce cas, on modifie sa fiche (jamais deux lignes
  // pour le meme numero de licence), apres confirmation (cf. plus bas). Ce
  // n'est une vraie erreur que s'il est deja inscrit au groupe actif lui-meme.
  const existant = joueursDb.obtenirJoueurParNumeroLicence(numeroLicence);
  const dejaInscritAuGroupeActif =
    existant &&
    inscriptionsDb
      .listerInscriptionsParPhase(phase.id)
      .some((i) => i.joueur_id === existant.id && i.categorie_type === TYPE_PAR_GROUPE[groupe]);
  if (dejaInscritAuGroupeActif) return refuser(messageLicenceUtilisee(numeroLicence, existant));

  // La fiche existante (peut-etre celle d'un AUTRE joueur, en cas de faute de
  // frappe) n'est remplacee qu'apres confirmation, differences a l'appui. Le
  // numero confirme est compare : le changer ensuite redemande confirmation.
  if (existant && req.body.licenceConfirmee !== numeroLicence) {
    const saisie = joueurDepuisFormulaire(req.body);
    return afficherFormulaire(req, res, {
      joueur: saisie,
      ficheExistante: existant,
      differences: listerDifferences(existant, saisie, clubsDb.listerClubs()),
    });
  }

  const bloque = existant && erreurClassementBloque(req, res, existant);
  if (bloque) return refuser(bloque);

  const parent = trouverParent(req.body);
  const champsJoueur = {
    numeroLicence,
    nom: nom.trim(),
    prenom: prenom.trim(),
    sexe,
    classement: Number(classement) || (existant && existant.classement) || undefined,
    clubId: resoudreClubId(req.body),
    groupeFamilial: resoudreGroupeFamilial(req.body, existant, parent),
    // Annee laissee vide (facultative en Adultes) alors que ce joueur en a deja
    // une (import/ajout cote Jeunes) : on la garde plutot que de l'effacer, cf.
    // meme garde-fou dans appliquerDiffImport.
    anneeNaissance: anneeNaissance ? Number(anneeNaissance) : existant ? existant.annee_naissance : null,
  };
  if (existant) joueursDb.modifierJoueur(existant.id, champsJoueur);
  const joueurId = existant ? existant.id : joueursDb.creerJoueur(champsJoueur);
  terminerEnregistrement(req, res, joueurId, existant);
});

function messageLicenceUtilisee(numeroLicence, joueur) {
  return `Le numéro de licence "${numeroLicence}" est déjà celui de ${joueur.nom} ${joueur.prenom} (deux joueurs peuvent partager le même nom, jamais le même numéro de licence).`;
}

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
  const ids = aCreer.map((ligne) => {
    const clubId = clubsDb.obtenirOuCreerClubParNom(ligne.club);
    return Number(joueursDb.creerJoueur({ ...ligne, clubId }));
  });
  ids.push(...aModifier.map((ligne) => ligne.id));
  const saison = resoudreSaisonReference(phase);
  const classementsBloques = [];
  aModifier.forEach((ligne) => {
    // Une information absente du fichier n'efface JAMAIS celle de la fiche (ex.
    // l'annee de naissance, facultative dans un fichier Adultes, indispensable
    // cote Jeunes).
    const fiche = joueursDb.obtenirJoueur(ligne.id);
    const bloque = classementModifie(fiche, ligne.sexe, ligne.classementLu && ligne.classement) && verrouClassement(fiche, saison);
    if (bloque) {
      const lu = formaterClassement(ligne.sexe, ligne.classementLu ? ligne.classement : fiche.classement);
      classementsBloques.push(`${fiche.nom} ${fiche.prenom} (${formaterClassement(fiche.sexe, fiche.classement)}, fichier : ${lu})`);
    }
    joueursDb.modifierJoueur(ligne.id, {
      ...ligne,
      sexe: bloque ? fiche.sexe : ligne.sexe,
      clubId: clubsDb.obtenirOuCreerClubParNom(ligne.club) || fiche.club_id,
      classement: ligne.classementLu && !bloque ? ligne.classement : fiche.classement,
      groupeFamilial: ligne.groupeFamilial || fiche.groupe_familial,
      anneeNaissance: ligne.anneeNaissance || fiche.annee_naissance,
    });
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

  return { ids, crees: aCreer.length, modifies: aModifier.length, desinscrits, conserves, classementsBloques };
}

// Retour a la liste apres un import : seuls les joueurs du fichier y sont
// affiches, deja coches (cf. GET /).
function redirigerApresImport(res, resultat, { ignoreesAge = 0, ignoreesClassement = 0, ignoreesInconnu = 0, nbACorriger = 0 }) {
  const { ids, crees, modifies, desinscrits, conserves, classementsBloques } = resultat;
  const importes = importsEnAttente.stocker({ ids, classementsBloques });
  res.redirect(
    `/joueurs?${new URLSearchParams({ import: 'ok', importes, crees, modifies, desinscrits, conserves, aCorriger: nbACorriger, ignoreesAge, ignoreesClassement, ignoreesInconnu })}`
  );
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
    if (!lignes || !lignes.length) {
      if (!erreurs.length) erreurs.push('Aucune ligne importable : tous les joueurs du fichier sont hors des catégories de ce groupe (âge ou classement).');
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

    // Une ligne a corriger n'est pas un joueur absent : tant qu'il en reste,
    // aucune desinscription n'est proposee.
    if (erreurs.length) diff.aDesinscrire = [];

    const aConfirmer = { ...diff, erreurs, nbACorriger: erreurs.length, ignoreesAge, ignoreesClassement, ignoreesInconnu };
    // Rien à désinscrire ni à corriger : pas besoin de confirmation.
    if (!diff.aDesinscrire.length && !erreurs.length) {
      return redirigerApresImport(res, appliquerDiffImport(diff, false, phase, groupe), aConfirmer);
    }

    // On n'applique jamais une désinscription, ni un import incomplet, sans
    // validation explicite de l'organisateur (garde-fou demandé). Tout est
    // stocke jusqu'a sa reponse (cf. POST /import/confirmer ci-dessous).
    const jeton = importsEnAttente.stocker({ ...aConfirmer, phaseId: phase.id, groupe });
    res.render('joueurs/import_confirmation', { titre: "Confirmer l'import", cheminActuel: req.originalUrl, jeton, ...aConfirmer });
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

  if (!phase || !groupe || phase.id !== diff.phaseId || groupe !== diff.groupe) {
    return res.render('joueurs/import', {
      titre: 'Importer des joueurs',
      cheminActuel: req.originalUrl,
      erreurs: ["Le tournoi actif a changé entre-temps. Merci de refaire l'import."],
    });
  }

  redirigerApresImport(res, appliquerDiffImport(diff, desinscrire === 'oui', phase, groupe), diff);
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

    const { eligibles, creees } = inscrireAuTournoiActif(joueur, phase, groupe, categories, saisonDePhase);
    if (eligibles.length) nbJoueursTraites += 1;
    else nbSansCategorie += 1;
    nbInscriptionsCreees += creees;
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
// garde-fou que "Vider toute la base" dans Parametrage) : ceux deja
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

router.get('/:id/modifier', (req, res) => {
  const joueur = joueursDb.obtenirJoueur(req.params.id);
  if (!joueur) return envoyerErreur(req, res, 'Joueur introuvable.', 404);
  afficherFormulaire(req, res, { joueur });
});

router.post('/:id', (req, res) => {
  const { nom, prenom, sexe, classement, anneeNaissance } = req.body;
  const numeroLicence = formaterNumeroLicence(req.body.numeroLicence);
  const joueurExistant = joueursDb.obtenirJoueur(req.params.id);
  if (!joueurExistant) return envoyerErreur(req, res, 'Joueur introuvable.', 404);
  const refuser = (erreur) => afficherFormulaire(req, res, { joueur: joueurDepuisFormulaire(req.body, joueurExistant.id), erreur });

  const erreur = erreurSaisie(req, res, numeroLicence);
  if (erreur) return refuser(erreur);
  const autreJoueur = joueursDb.obtenirJoueurParNumeroLicence(numeroLicence);
  if (autreJoueur && autreJoueur.id !== joueurExistant.id) return refuser(messageLicenceUtilisee(numeroLicence, autreJoueur));
  const parent = trouverParent(req.body);
  if (parent && parent.id === joueurExistant.id) return refuser('Un joueur ne peut pas être son propre parent : choisissez un autre membre de sa famille.');
  const bloque = erreurClassementBloque(req, res, joueurExistant);
  if (bloque) return refuser(bloque);

  joueursDb.modifierJoueur(joueurExistant.id, {
    numeroLicence,
    nom: nom.trim(),
    prenom: prenom.trim(),
    sexe,
    classement: Number(classement) || joueurExistant.classement,
    clubId: resoudreClubId(req.body),
    groupeFamilial: resoudreGroupeFamilial(req.body, joueurExistant, parent),
    anneeNaissance: anneeNaissance ? Number(anneeNaissance) : null,
  });
  terminerEnregistrement(req, res, joueurExistant.id, joueurExistant);
});

router.post('/:id/supprimer', (req, res) => {
  joueursDb.supprimerJoueur(req.params.id);
  res.redirect(`/joueurs?${construireQueryFiltre(req.body)}`);
});

module.exports = router;

// ============================================================================
// Service - Import en masse de la base de joueurs depuis un fichier
// tableur (xls/xlsx/ods/csv/txt — tous les organisateurs n'ont pas Excel).
// Ecrase l'existant : les regles de rapprochement
// et de calcul du diff (a creer / a modifier / a supprimer) vivent ici,
// independamment d'Express et de la BDD (les suppressions ne sont jamais
// appliquees directement par ce module, cf. routes/joueurs.js).
// ============================================================================

const XLSX = require('xlsx');
const { CLASSEMENTS_VALIDES, CLASSEMENT_NC } = require('../db/classementsValides');
const categorieService = require('./categorieService');

const COLONNES_MODELE = ['Numero de licence', 'Nom', 'Prenom', 'Sexe (H/F)', 'Classement', 'Club', 'Groupe familial', 'Annee de naissance'];

const LIGNE_EXEMPLE = ['1234567', 'Dupont', 'Marie', 'F', 65, 'TT Guebwiller', '', 2010];

const INSTRUCTIONS = [
  ['Colonne', 'Obligatoire', 'Valeurs acceptees'],
  ['Numero de licence', 'Oui', 'Identifiant unique du joueur (deux joueurs peuvent partager le meme nom, jamais le meme numero de licence)'],
  ['Nom', 'Oui', 'Texte libre'],
  ['Prenom', 'Oui', 'Texte libre'],
  ['Sexe (H/F)', 'Oui', 'H ou F ("M" egalement accepte, equivalent a "H")'],
  ['Classement', 'Non (vide = NC)', CLASSEMENTS_VALIDES.join(', ') + ' (ou "NC" pour 95)'],
  ['Club', 'Non', 'Texte libre (cree automatiquement s\'il n\'existe pas encore)'],
  ['Groupe familial', 'Non', 'Un nombre entier ; le meme numero pour deux joueurs = meme famille'],
  ['Annee de naissance', 'Oui en jeunes, non en adultes', 'Une annee (ex. 2010) ; indispensable au calcul d\'une categorie jeunes (par age)'],
  [],
  ['Attention', '', 'Chaque import remplace la base : un joueur present en base mais absent du'],
  ['', '', 'fichier sera propose a la suppression (confirmation demandee avant toute'],
  ['', '', 'suppression, rien n\'est supprime sans validation explicite).'],
  [],
  ['Rapprochement', '', 'Un joueur du fichier est reconnu comme "deja existant" par son Numero de'],
  ['', '', 'licence (jamais par le nom : deux joueurs peuvent etre homonymes). Une'],
  ['', '', 'ligne sans correspondance cree un nouveau joueur ; une ligne qui'],
  ['', '', 'correspond met a jour le joueur existant.'],
  [],
  ['Eligibilite', '', 'Une ligne non eligible au groupe importe (Adultes ou Jeunes, choisi en'],
  ['', '', 'haut de la page) est ignoree sans bloquer le reste de l\'import, pour'],
  ['', '', 'l\'une de ces 2 raisons : AGE (ex. un Poussin/Benjamin present par erreur'],
  ['', '', 'dans le fichier Adultes, ou un adulte dans le fichier Jeunes - un Cadet,'],
  ['', '', 'lui, reste eligible aux deux et peut apparaitre dans les deux fichiers),'],
  ['', '', 'ou CLASSEMENT (le classement ne tombe dans aucune categorie Adultes'],
  ['', '', 'definie dans le parametrage, ex. plus fort que la categorie la plus'],
  ['', '', 'forte configuree). Le detail (nombre de lignes ignorees par raison) est'],
  ['', '', 'indique dans le message apres l\'import.'],
];

// Format du modele telechargeable — plusieurs organisateurs/arbitres n'ont
// pas Excel installe, cf. demande explicite. csv/txt sont des formats "a
// plat" (une seule feuille) : la feuille "Instructions" y est silencieusement
// omise par XLSX.write (limite du format lui-meme, pas un bug) — les memes
// explications restent disponibles dans la page d'import elle-meme.
const BOOK_TYPE_PAR_FORMAT = { xlsx: 'xlsx', ods: 'ods', csv: 'csv', txt: 'txt' };

function genererModele(format) {
  const bookType = BOOK_TYPE_PAR_FORMAT[format];
  if (!bookType) throw new Error(`Format de modele non supporte : ${format}`);

  const feuilleJoueurs = XLSX.utils.aoa_to_sheet([COLONNES_MODELE, LIGNE_EXEMPLE]);
  const feuilleInstructions = XLSX.utils.aoa_to_sheet(INSTRUCTIONS);

  const classeur = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(classeur, feuilleJoueurs, 'Joueurs');
  XLSX.utils.book_append_sheet(classeur, feuilleInstructions, 'Instructions');

  return XLSX.write(classeur, { type: 'buffer', bookType });
}

function normaliserEntete(valeur) {
  return String(valeur || '')
    .split('(')[0]
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');
}

const CHAMPS_PAR_ENTETE = {
  'numero de licence': 'numeroLicence',
  nom: 'nom',
  prenom: 'prenom',
  sexe: 'sexe',
  classement: 'classement',
  club: 'club',
  'groupe familial': 'groupeFamilial',
  'annee de naissance': 'anneeNaissance',
};

function normaliserTexte(valeur) {
  return String(valeur == null ? '' : valeur).trim();
}

// Le fichier source contient parfois le prenom tout en majuscules (export
// federal) — on force une capitalisation standard (1ere lettre de chaque
// "mot" en majuscule, le reste en minuscule), demande explicite de
// l'organisateur. "Mot" = separe par espace, tiret ou apostrophe (ex. "Jean-
// Pierre", "Marie Claire"). Le Nom n'est volontairement PAS touche (reste
// tel quel dans le fichier, souvent en majuscules par convention du club).
function formaterPrenom(valeur) {
  return valeur.toLowerCase().replace(/(^|[\s\-'’])([a-zà-ÿ])/g, (_, separateur, lettre) => separateur + lettre.toUpperCase());
}

// Un numero de licence FFTT fait toujours 7 chiffres (zero(s) inclus a
// gauche, ex. "0343862"). Si la colonne du fichier source est au format
// NOMBRE plutot que TEXTE dans Excel (frequent, notamment sur un export
// recolle/reenregistre), XLSX.read lit la valeur comme un vrai nombre et le
// 0 initial disparait silencieusement ("343862" au lieu de "0343862") — un
// numero de licence purement numerique de moins de 7 chiffres est donc
// re-complete a gauche par des zeros ici, avant tout rapprochement/creation.
// Sans ce correctif, le meme joueur reimporte depuis un fichier au format
// different cree un DOUBLON au lieu d'etre reconnu (bug constate : plusieurs
// centaines de doublons "0343862"/"343862" du meme joueur dans la base).
// Les numeros non purement numeriques (rares, autre federation ?) sont
// laisses tels quels.
function formaterNumeroLicence(valeur) {
  return /^\d+$/.test(valeur) ? valeur.padStart(7, '0') : valeur;
}

// Identifiant de rapprochement : le numero de licence, jamais le nom (deux
// joueurs peuvent parfaitement etre homonymes).
function normaliserCleJoueur(numeroLicence) {
  return String(numeroLicence).trim().toLowerCase();
}

// Parse un classeur (buffer xls/xlsx/csv) et retourne soit des lignes
// valides, soit la liste des erreurs de saisie (auquel cas rien ne doit etre
// applique : on refuse un import partiellement invalide).
// `groupe` ('jeunes'|'adultes', cf. res.locals.groupeActif) : en "jeunes",
// l'annee de naissance devient obligatoire (indispensable au calcul d'une
// categorie d'age, cf. categorieService — sans elle une ligne importee
// n'aurait aucune categorie eligible). `saison`/`categories` (optionnels) :
// permettent en plus de refuser une annee de naissance incoherente (trop
// jeune dans l'absolu, ou ne correspondant a aucune categorie jeunes
// existante — cf. categorieService.erreurAnneeNaissance), typiquement une
// erreur de saisie dans le fichier plutot qu'un vrai adulte.
function parserFichierJoueurs(buffer, groupe, saison, categories) {
  let classeur;
  try {
    // Pas de "codepage" force ici : XLSX.read detecte deja tout seul
    // l'UTF-8 (avec ou sans BOM) — le forcer a 65001 casse au contraire la
    // lecture d'un CSV/TXT avec BOM (les 2 premiers caracteres de la
    // premiere entete disparaissent, bug constate en testant l'ajout du
    // modele CSV).
    classeur = XLSX.read(buffer, { type: 'buffer' });
  } catch (e) {
    return { lignes: null, erreurs: [`Fichier illisible : ${e.message}`] };
  }

  const nomFeuille = classeur.SheetNames[0];
  const feuille = classeur.Sheets[nomFeuille];
  const grille = XLSX.utils.sheet_to_json(feuille, { header: 1, defval: '', raw: true });

  const lignesNonVides = grille.filter((ligne) => ligne.some((cellule) => normaliserTexte(cellule) !== ''));
  if (!lignesNonVides.length) {
    return { lignes: null, erreurs: ['Le fichier est vide.'] };
  }

  const entetes = lignesNonVides[0].map(normaliserEntete);
  const indexParChamp = {};
  entetes.forEach((entete, index) => {
    const champ = CHAMPS_PAR_ENTETE[entete];
    if (champ) indexParChamp[champ] = index;
  });

  const champsManquants = ['numeroLicence', 'nom', 'prenom', 'sexe'].filter((champ) => indexParChamp[champ] === undefined);
  if (champsManquants.length) {
    return {
      lignes: null,
      erreurs: [`Colonnes manquantes dans le fichier : ${champsManquants.join(', ')}. Utilisez le modele fourni.`],
    };
  }

  const erreurs = [];
  const lignes = [];
  const clesVues = new Map();
  let ignoreesAge = 0;
  let ignoreesClassement = 0;
  let ignoreesInconnu = 0;

  for (let i = 1; i < lignesNonVides.length; i += 1) {
    const brute = lignesNonVides[i];
    const numeroLigne = i + 1; // +1 pour compenser l'entete (numero visible dans Excel)

    const lire = (champ) => (indexParChamp[champ] !== undefined ? brute[indexParChamp[champ]] : '');

    const numeroLicence = formaterNumeroLicence(normaliserTexte(lire('numeroLicence')));
    const nom = normaliserTexte(lire('nom'));
    const prenom = formaterPrenom(normaliserTexte(lire('prenom')));
    const sexeBrut = normaliserTexte(lire('sexe')).toUpperCase();
    // "M" (Masculin) accepte comme synonyme de "H" (Homme) : certains
    // exports (federaux notamment) utilisent cette lettre a la place —
    // demande explicite de l'organisateur. La base/le reste de l'appli
    // n'utilisent QUE "H"/"F" (cf. schema.sql), donc on normalise ici.
    const sexe = sexeBrut === 'M' ? 'H' : sexeBrut;
    const classementBrut = normaliserTexte(lire('classement')).toUpperCase();
    const club = normaliserTexte(lire('club'));
    const groupeFamilialBrut = normaliserTexte(lire('groupeFamilial'));
    const anneeNaissanceBrut = normaliserTexte(lire('anneeNaissance'));

    if (!numeroLicence) {
      erreurs.push(`Ligne ${numeroLigne} (${nom} ${prenom}) : Numero de licence obligatoire.`);
      continue;
    }
    if (!nom || !prenom) {
      erreurs.push(`Ligne ${numeroLigne} : Nom et Prenom sont obligatoires.`);
      continue;
    }
    if (sexe !== 'H' && sexe !== 'F') {
      erreurs.push(`Ligne ${numeroLigne} (${nom} ${prenom}) : Sexe doit valoir "H", "M" ou "F" (valeur lue : "${sexeBrut}").`);
      continue;
    }

    let classement = CLASSEMENT_NC;
    if (classementBrut && classementBrut !== 'NC') {
      classement = Number(classementBrut);
      if (!CLASSEMENTS_VALIDES.includes(classement)) {
        erreurs.push(
          `Ligne ${numeroLigne} (${nom} ${prenom}) : Classement invalide "${classementBrut}" (valeurs acceptees : ${CLASSEMENTS_VALIDES.join(', ')} ou NC).`
        );
        continue;
      }
    }

    let groupeFamilial = null;
    if (groupeFamilialBrut) {
      groupeFamilial = Number(groupeFamilialBrut);
      if (!Number.isInteger(groupeFamilial)) {
        erreurs.push(`Ligne ${numeroLigne} (${nom} ${prenom}) : Groupe familial doit etre un nombre entier.`);
        continue;
      }
    }

    if (!anneeNaissanceBrut && groupe === 'jeunes') {
      erreurs.push(`Ligne ${numeroLigne} (${nom} ${prenom}) : Annee de naissance obligatoire pour un import en categorie jeunes.`);
      continue;
    }
    let anneeNaissance = null;
    if (anneeNaissanceBrut) {
      anneeNaissance = Number(anneeNaissanceBrut);
      if (!Number.isInteger(anneeNaissance) || anneeNaissance < 1900 || anneeNaissance > 2100) {
        erreurs.push(`Ligne ${numeroLigne} (${nom} ${prenom}) : Annee de naissance invalide ("${anneeNaissanceBrut}").`);
        continue;
      }
      const erreurAnnee = categorieService.erreurAnneeNaissance(anneeNaissance, saison, categories || []);
      if (erreurAnnee) {
        erreurs.push(`Ligne ${numeroLigne} (${nom} ${prenom}) : ${erreurAnnee}`);
        continue;
      }
    }

    // Un joueur dont la categorie calculee ne correspond a AUCUNE categorie
    // de CE groupe est ignore (silencieusement, pas une erreur qui bloque
    // tout l'import) — ex. un Poussin/Benjamin present par erreur dans le
    // fichier Adultes (motif "age"), un classement plus fort que la
    // categorie adulte la plus forte configuree (motif "classement"), ou un
    // adulte present dans le fichier Jeunes (motif "age"). Un Cadet (ou un
    // Minime dont le classement correspond a une categorie adulte) reste
    // lui eligible aux DEUX groupes (double eligibilite, cf.
    // categorieService) et apparait donc normalement dans les deux fichiers.
    // sexe requis ici (en plus de classement/annee_naissance) : la
    // determination de categorie applique desormais un bonus au classement
    // feminin (cf. categorieService.calculerClassementAjuste).
    const joueurPourEligibilite = { sexe, classement, annee_naissance: anneeNaissance };
    const categoriesEligibles = categorieService.calculerCategoriesJoueurPourGroupe(
      joueurPourEligibilite,
      saison,
      categories || [],
      groupe
    );
    if (!categoriesEligibles.length) {
      const motif = categorieService.determinerMotifInexligibilite(joueurPourEligibilite, saison, categories || [], groupe);
      if (motif === 'age') ignoreesAge += 1;
      else if (motif === 'classement') ignoreesClassement += 1;
      else ignoreesInconnu += 1;
      continue;
    }

    const cle = normaliserCleJoueur(numeroLicence);
    if (clesVues.has(cle)) {
      erreurs.push(`Ligne ${numeroLigne} : le numero de licence "${numeroLicence}" apparait plusieurs fois dans le fichier (deja en ligne ${clesVues.get(cle)}, pour ${nom} ${prenom}).`);
      continue;
    }
    clesVues.set(cle, numeroLigne);

    lignes.push({ numeroLicence, nom, prenom, sexe, classement, club: club || null, groupeFamilial, anneeNaissance });
  }

  if (erreurs.length) return { lignes: null, erreurs, ignoreesAge: 0, ignoreesClassement: 0, ignoreesInconnu: 0 };
  return { lignes, erreurs: [], ignoreesAge, ignoreesClassement, ignoreesInconnu };
}

// Compare les lignes du fichier aux joueurs deja en base pour determiner ce
// qu'un import va creer / modifier / desinscrire. Ne touche pas a la BDD.
// Deux ensembles distincts en entree :
//   - existantsGlobal : TOUTE la base joueurs (rapprochement par Numero de
//     licence, jamais par le nom) — c'est ce qui permet de reconnaitre
//     qu'un joueur du fichier existe deja (peut-etre pour l'AUTRE groupe,
//     cf. routes/joueurs.js) et de le modifier plutot que de tenter une
//     creation qui echouerait sur l'unicite du numero de licence.
//   - existantsGroupe : uniquement les joueurs deja INSCRITS au groupe en
//     cours d'import (meme competition) — sert a determiner qui est absent
//     du nouveau fichier et doit etre desinscrit. Un joueur qui n'a jamais
//     appartenu qu'a l'autre groupe n'est jamais propose a la desinscription
//     simplement parce qu'il est absent d'un fichier qui ne le concernait
//     de toute facon pas.
function calculerDiffImport(existantsGlobal, existantsGroupe, lignes) {
  const existantsParCle = new Map(existantsGlobal.map((j) => [normaliserCleJoueur(j.numero_licence), j]));

  const aCreer = [];
  const aModifier = [];
  const clesRencontrees = new Set();

  lignes.forEach((ligne) => {
    const cle = normaliserCleJoueur(ligne.numeroLicence);
    clesRencontrees.add(cle);
    const existant = existantsParCle.get(cle);
    if (existant) {
      aModifier.push({ id: existant.id, ...ligne });
    } else {
      aCreer.push(ligne);
    }
  });

  const aDesinscrire = existantsGroupe.filter((j) => !clesRencontrees.has(normaliserCleJoueur(j.numero_licence)));

  return { aCreer, aModifier, aDesinscrire };
}

module.exports = { genererModele, parserFichierJoueurs, calculerDiffImport };

// ============================================================================
// Service - Import en masse de la base de joueurs depuis un fichier
// tableur (xls/xlsx/ods/csv/txt — tous les organisateurs n'ont pas Excel).
// Ecrase l'existant : les regles de rapprochement
// et de calcul du diff (a creer / a modifier / a supprimer) vivent ici,
// independamment d'Express et de la BDD (les suppressions ne sont jamais
// appliquees directement par ce module, cf. routes/joueurs.js).
// ============================================================================

const XLSX = require('xlsx');
const { CLASSEMENTS_VALIDES, CLASSEMENT_NC, CLASSEMENT_FEMININ_MIN, estClassementValide } = require('../db/classementsValides');
const categorieService = require('./categorieService');
const { formaterNumeroLicence } = require('./texteService');

const COLONNES_MODELE = ['Numero de licence', 'Nom', 'Prenom', 'Sexe (H/F)', 'Classement', 'Club', 'Groupe familial', 'Annee de naissance'];

const LIGNE_EXEMPLE = ['1234567', 'Dupont', 'Marie', 'F', 65, 'TT Guebwiller', '', 2010];

const INSTRUCTIONS = [
  ['Colonne', 'Obligatoire', 'Valeurs acceptees'],
  ['Numero de licence', 'Oui', 'Identifiant unique du joueur (deux joueurs peuvent partager le meme nom, jamais le meme numero de licence)'],
  ['Nom', 'Oui', 'Texte libre'],
  ['Prenom', 'Oui', 'Texte libre'],
  ['Sexe (H/F)', 'Oui', 'H ou F ("M" egalement accepte, equivalent a "H")'],
  ['Classement', 'Non (vide = NC)', CLASSEMENTS_VALIDES.join(', ') + ' (ou "NC" pour 95). Joueuses : de 95-D a 35-D, avec ou sans le "-D"'],
  ['Club', 'Non', 'Texte libre (cree automatiquement s\'il n\'existe pas encore)'],
  ['Groupe familial', 'Non', 'Un nombre entier ; le meme numero pour deux joueurs = meme famille'],
  ['Annee de naissance', 'Oui en jeunes, non en adultes', 'Une annee (ex. 2010) ou une date de naissance complete ; indispensable au calcul d\'une categorie jeunes (par age)'],
  [],
  ['Attention', '', 'Un joueur deja inscrit au groupe actif mais absent du fichier sera propose a'],
  ['', '', 'la desinscription (sa fiche est conservee, et rien n\'est retire sans votre'],
  ['', '', 'confirmation).'],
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
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

// Entetes reconnus (une fois passes par normaliserEntete) : ceux du modele et
// les variantes courantes des exports ("N° licence", "Date de naissance"...).
const ENTETES_PAR_CHAMP = {
  numeroLicence: ['numero de licence', 'numero licence', 'n de licence', 'n licence', 'no licence', 'num licence', 'licence'],
  nom: ['nom', 'nom de famille', 'nom du joueur'],
  prenom: ['prenom', 'prenom du joueur'],
  sexe: ['sexe', 'genre', 'h f'],
  classement: ['classement', 'classement officiel', 'clt', 'clst'],
  club: ['club', 'nom du club', 'association'],
  groupeFamilial: ['groupe familial', 'famille'],
  anneeNaissance: ['annee de naissance', 'annee naissance', 'date de naissance', 'date naissance', 'naissance', 'ne le', 'ne'],
};
const CHAMPS_PAR_ENTETE = Object.fromEntries(
  Object.entries(ENTETES_PAR_CHAMP).flatMap(([champ, entetes]) => entetes.map((entete) => [entete, champ]))
);

const CHAMPS_OBLIGATOIRES = { numeroLicence: 'Numéro de licence', nom: 'Nom', prenom: 'Prénom', sexe: 'Sexe' };

const SEXES = { H: 'H', M: 'H', HOMME: 'H', MASCULIN: 'H', F: 'F', FEMME: 'F', FEMININ: 'F', 'FÉMININ': 'F' };

// Le titre d'un export occupe parfois les premieres lignes : la ligne
// d'entetes est la premiere ou l'on reconnait au moins 3 colonnes.
function trouverLigneEntetes(grille) {
  const index = grille.slice(0, 15).findIndex((ligne) => ligne.filter((cellule) => CHAMPS_PAR_ENTETE[normaliserEntete(cellule)]).length >= 3);
  return Math.max(index, 0);
}

// Annee de naissance lue dans une annee seule (2010) ou une date complete :
// texte (12/03/2010, 2010-03-12) ou date Excel (nombre de jours, ex. 40249).
// Retourne NaN si rien n'est reconnaissable.
function lireAnneeNaissance(valeur) {
  const nombre = Number(valeur);
  if (Number.isInteger(nombre) && nombre >= 1900 && nombre <= 2100) return nombre;
  if (nombre > 2100 && nombre < 80000) return XLSX.SSF.parse_date_code(nombre).y;

  const texte = String(valeur);
  const iso = /^(\d{4})[-/.]\d{1,2}[-/.]\d{1,2}/.exec(texte);
  if (iso) return Number(iso[1]);
  const francaise = /^\d{1,2}[-/.]\d{1,2}[-/.](\d{4}|\d{2})$/.exec(texte);
  if (!francaise) return NaN;
  const annee = Number(francaise[1]);
  if (annee > 99) return annee;
  return annee + (annee > new Date().getFullYear() % 100 ? 1900 : 2000);
}

// Un CSV/TXT sans marque d'encodage peut etre en UTF-8 ou dans l'encodage
// Windows des vieux Excel : decode ici, sinon les accents peuvent etre
// abimes a l'import. Les classeurs (xlsx, xls, ods) et l'UTF-16 passent tels
// quels, XLSX les reconnait a leurs premiers octets.
function lireClasseur(buffer) {
  const debut = buffer.subarray(0, 2).toString('hex');
  if (['504b', 'd0cf', 'fffe', 'feff'].includes(debut)) return XLSX.read(buffer, { type: 'buffer' });
  const utf8 = buffer.toString('utf8').replace(/^\uFEFF/, '');
  return XLSX.read(utf8.includes('\uFFFD') ? buffer.toString('latin1') : utf8, { type: 'string' });
}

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

// Identifiant de rapprochement : le numero de licence, jamais le nom (deux
// joueurs peuvent parfaitement etre homonymes).
function normaliserCleJoueur(numeroLicence) {
  return formaterNumeroLicence(numeroLicence).toLowerCase();
}

// Parse un classeur (buffer xls/xlsx/csv) et retourne les lignes valides ET
// les erreurs de saisie des autres : c'est l'organisateur qui decide ensuite
// d'importer les bonnes ou de corriger d'abord (cf. routes/joueurs.js).
// `lignes` vaut null si le fichier entier est inexploitable.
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
    classeur = lireClasseur(buffer);
  } catch (e) {
    return { lignes: null, erreurs: [`Fichier illisible : ${e.message}`] };
  }

  const nomFeuille = classeur.SheetNames[0];
  const feuille = classeur.Sheets[nomFeuille];
  const grille = XLSX.utils.sheet_to_json(feuille, { header: 1, defval: '', raw: true });

  const estVide = (ligne) => ligne.every((cellule) => normaliserTexte(cellule) === '');
  if (grille.every(estVide)) {
    return { lignes: null, erreurs: ['Le fichier est vide.'] };
  }

  const indexEntetes = trouverLigneEntetes(grille);
  const indexParChamp = {};
  grille[indexEntetes].forEach((entete, index) => {
    const champ = CHAMPS_PAR_ENTETE[normaliserEntete(entete)];
    if (champ && indexParChamp[champ] === undefined) indexParChamp[champ] = index;
  });

  const champsManquants = Object.keys(CHAMPS_OBLIGATOIRES).filter((champ) => indexParChamp[champ] === undefined);
  if (champsManquants.length) {
    return {
      lignes: null,
      erreurs: [`Colonnes introuvables dans le fichier : ${champsManquants.map((c) => CHAMPS_OBLIGATOIRES[c]).join(', ')}. Vérifiez les titres des colonnes, ou utilisez le modèle fourni.`],
    };
  }

  // Numero de ligne tel qu'affiche dans le tableur (la plage lue peut ne pas
  // commencer a la ligne 1).
  const premiereLigne = XLSX.utils.decode_range(feuille['!ref']).s.r + 1;

  const erreurs = [];
  const lignes = [];
  const clesVues = new Map();
  let ignoreesAge = 0;
  let ignoreesClassement = 0;
  let ignoreesInconnu = 0;

  for (let i = indexEntetes + 1; i < grille.length; i += 1) {
    const brute = grille[i];
    if (estVide(brute)) continue;
    const numeroLigne = premiereLigne + i;

    const lire = (champ) => (indexParChamp[champ] !== undefined ? brute[indexParChamp[champ]] : '');

    const numeroLicence = formaterNumeroLicence(normaliserTexte(lire('numeroLicence')));
    const nom = normaliserTexte(lire('nom'));
    const prenom = formaterPrenom(normaliserTexte(lire('prenom')));
    const sexeBrut = normaliserTexte(lire('sexe')).toUpperCase();
    // "M" (Masculin) accepte comme synonyme de "H" (Homme) : certains
    // exports (federaux notamment) utilisent cette lettre a la place —
    // demande explicite de l'organisateur. La base/le reste de l'appli
    // n'utilisent QUE "H"/"F" (cf. schema.sql), donc on normalise ici.
    const sexe = SEXES[sexeBrut];
    const classementBrut = normaliserTexte(lire('classement')).toUpperCase();
    const club = normaliserTexte(lire('club'));
    const groupeFamilialBrut = normaliserTexte(lire('groupeFamilial'));
    const anneeNaissanceBrut = normaliserTexte(lire('anneeNaissance'));

    if (!numeroLicence) {
      erreurs.push(`Ligne ${numeroLigne} (${nom} ${prenom}) : numéro de licence obligatoire.`);
      continue;
    }
    if (!nom || !prenom) {
      erreurs.push(`Ligne ${numeroLigne} : nom et prénom obligatoires.`);
      continue;
    }
    if (!sexe) {
      erreurs.push(`Ligne ${numeroLigne} (${nom} ${prenom}) : le sexe doit valoir "H", "M" ou "F" (valeur lue : "${sexeBrut}").`);
      continue;
    }

    let classement = CLASSEMENT_NC;
    // "95-D" (ecriture du classement feminin) equivaut a "95" pour une joueuse.
    const sansSuffixe = sexe === 'F' ? classementBrut.replace(/\s*-?\s*D$/, '') : classementBrut;
    if (sansSuffixe && sansSuffixe !== 'NC') {
      classement = Number(sansSuffixe);
      if (!estClassementValide(sexe, classement)) {
        const acceptees = sexe === 'F' ? `de 95-D à ${CLASSEMENT_FEMININ_MIN}-D pour une joueuse` : CLASSEMENTS_VALIDES.join(', ');
        erreurs.push(
          `Ligne ${numeroLigne} (${nom} ${prenom}) : classement invalide "${classementBrut}" (valeurs acceptées : ${acceptees} ou NC).`
        );
        continue;
      }
    }

    let groupeFamilial = null;
    if (groupeFamilialBrut) {
      groupeFamilial = Number(groupeFamilialBrut);
      if (!Number.isInteger(groupeFamilial)) {
        erreurs.push(`Ligne ${numeroLigne} (${nom} ${prenom}) : le groupe familial doit être un nombre entier.`);
        continue;
      }
    }

    if (!anneeNaissanceBrut && groupe === 'jeunes') {
      erreurs.push(`Ligne ${numeroLigne} (${nom} ${prenom}) : année de naissance obligatoire pour un import en catégorie jeunes.`);
      continue;
    }
    let anneeNaissance = null;
    if (anneeNaissanceBrut) {
      anneeNaissance = lireAnneeNaissance(anneeNaissanceBrut);
      if (!Number.isInteger(anneeNaissance) || anneeNaissance < 1900 || anneeNaissance > 2100) {
        erreurs.push(`Ligne ${numeroLigne} (${nom} ${prenom}) : année de naissance invalide ("${anneeNaissanceBrut}").`);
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
      erreurs.push(`Ligne ${numeroLigne} : le numéro de licence "${numeroLicence}" apparaît plusieurs fois dans le fichier (déjà en ligne ${clesVues.get(cle)}, pour ${nom} ${prenom}).`);
      continue;
    }
    clesVues.set(cle, numeroLigne);

    // Colonne absente du fichier : le classement deja connu sera conserve.
    const classementLu = indexParChamp.classement !== undefined;
    lignes.push({ numeroLicence, nom, prenom, sexe, classement, classementLu, club: club || null, groupeFamilial, anneeNaissance });
  }

  return { lignes, erreurs, ignoreesAge, ignoreesClassement, ignoreesInconnu };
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
  // Doublon ancien ("343862" et "0343862" en base) : la fiche au bon numero
  // l'emporte, l'autre ne peut pas prendre un numero deja utilise.
  const existantsParCle = new Map();
  existantsGlobal.forEach((j) => {
    const cle = normaliserCleJoueur(j.numero_licence);
    if (!existantsParCle.has(cle) || j.numero_licence.toLowerCase() === cle) existantsParCle.set(cle, j);
  });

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

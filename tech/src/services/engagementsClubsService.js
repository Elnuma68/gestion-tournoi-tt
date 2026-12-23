// ============================================================================
// Service - Stockage sur disque des documents d'engagement deposes par club
// (PDF, Word, image, ... peu importe le format : simple centralisation, pas
// d'analyse automatique du contenu).
//
// Stockage en diskStorage (et non memoryStorage comme pour l'import
// Excel/CSV de joueurs.js) : ces fichiers sont conserves tels quels, jamais
// parses en memoire, donc pas de raison de les bufferiser entierement avant
// de les reecrire sur disque.
//
// Dossier nomme d'apres le CLUB REEL (ex. "AMTT"), pas son id technique
// ("club_1") — plus facile a retrouver directement dans l'explorateur de
// fichiers sans avoir a deviner quel id correspond a quel club.
// ============================================================================

const path = require('path');
const fs = require('fs');
const multer = require('multer');
const { dossierDonnees } = require('../db/cheminsBase');
const clubsDb = require('../db/requetes/clubs');
const db = require('../db/connexion');

// Sous dossierDonnees (data/), pas a la racine d'AGR : toute la donnee
// utilisateur (base, documents, sauvegardes) reste regroupee au meme
// endroit, cf. cheminsBase.js.
const dossierDocumentsClubs = path.join(dossierDonnees, 'documents_clubs');

// Caracteres interdits dans un nom de dossier Windows, remplaces par un
// tiret ; un nom de dossier ne peut pas non plus se terminer par un point.
function nettoyerNomDossier(nom) {
  const nettoye = (nom || '')
    .trim()
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\.+$/, '')
    .slice(0, 80);
  return nettoye || 'club';
}

function dossierClub(clubId) {
  const club = clubsDb.obtenirClub(clubId);
  return path.join(dossierDocumentsClubs, nettoyerNomDossier(club ? club.nom : `club_${clubId}`));
}

// Migration : les dossiers crees avant l'ajout du nom du club au nom de
// dossier ("club_<id>" tout court) sont renommes vers le nouveau format des
// que possible, pour que les documents deja deposes restent atteignables
// sans avoir a les redeposer. Execute une seule fois, au chargement du
// module (meme principe que les migrations de schema, cf. db/connexion.js).
// Ne renomme jamais SUR un dossier deja existant (rare collision apres
// nettoyage de deux noms de club differents) : laisse l'ancien dossier tel
// quel dans ce cas plutot que de risquer de melanger deux clubs.
function migrerAnciensDossiers() {
  if (!fs.existsSync(dossierDocumentsClubs)) return;
  fs.readdirSync(dossierDocumentsClubs, { withFileTypes: true }).forEach((entree) => {
    if (!entree.isDirectory()) return;
    const correspondance = /^club_(\d+)$/.exec(entree.name);
    if (!correspondance) return;
    const club = clubsDb.obtenirClub(Number(correspondance[1]));
    if (!club) return; // club supprime depuis : dossier laisse tel quel
    const nouveauNom = nettoyerNomDossier(club.nom);
    if (nouveauNom === entree.name) return;
    const ancien = path.join(dossierDocumentsClubs, entree.name);
    const nouveau = path.join(dossierDocumentsClubs, nouveauNom);
    if (!fs.existsSync(nouveau)) fs.renameSync(ancien, nouveau);
  });
}
migrerAnciensDossiers();

function listerFichiersClub(clubId) {
  return db.prepare('SELECT nom_fichier_stocke AS nom FROM engagements_clubs WHERE club_id = ?').all(clubId).map((e) => e.nom);
}

function supprimerDossierVide(dossier) {
  if (fs.existsSync(dossier) && !fs.readdirSync(dossier).length) fs.rmdirSync(dossier);
}

// Fichier par fichier, car deux clubs peuvent partager un dossier (noms
// identiques une fois nettoyes). Si un fichier resiste (ex. ouvert sous
// Windows), tout est remis en place et l'erreur est transmise a l'appelant.
function deplacerFichiers(noms, ancien, nouveau) {
  if (nouveau === ancien) return;
  const fichiers = noms.filter((f) => fs.existsSync(path.join(ancien, f)));
  if (!fichiers.length) return;
  fs.mkdirSync(nouveau, { recursive: true });
  const deplaces = [];
  try {
    fichiers.forEach((f) => {
      fs.renameSync(path.join(ancien, f), path.join(nouveau, f));
      deplaces.push(f);
    });
  } catch (erreur) {
    deplaces.forEach((f) => fs.renameSync(path.join(nouveau, f), path.join(ancien, f)));
    supprimerDossierVide(nouveau);
    throw erreur;
  }
  supprimerDossierVide(ancien);
}

// Renomme un club ET deplace ses documents vers son nouveau dossier : ils
// restaient sinon dans l'ancien, introuvables. Si un document resiste,
// l'ancien nom est conserve.
const renommerClub = db.transaction((clubId, nom, referent) => {
  const ancien = dossierClub(clubId);
  clubsDb.modifierClub(clubId, nom, referent);
  deplacerFichiers(listerFichiersClub(clubId), ancien, dossierClub(clubId));
});

// Fusionne un club cree deux fois : ses joueurs, son suivi et ses documents
// passent au club conserve, puis il disparait. Retourne un message si la
// fusion est refusee (rien n'est alors modifie), null si elle est faite.
const fusionnerClubs = db.transaction((sourceId, cibleId) => {
  const source = clubsDb.obtenirClub(sourceId);
  const cible = clubsDb.obtenirClub(cibleId);
  if (!source || !cible) return 'Club introuvable.';
  if (source.id === cible.id) return 'Choisissez deux clubs différents.';

  const conflit = db
    .prepare(
      `SELECT 1 FROM engagements_clubs a JOIN engagements_clubs b ON b.phase_id = a.phase_id AND b.groupe = a.groupe
       WHERE a.club_id = ? AND b.club_id = ? LIMIT 1`
    )
    .get(source.id, cible.id);
  if (conflit) {
    return `« ${source.nom} » et « ${cible.nom} » ont chacun un document d'engagement pour le même tour : supprimez d'abord celui dont vous n'avez pas besoin.`;
  }

  db.prepare('UPDATE joueurs SET club_id = ? WHERE club_id = ?').run(cible.id, source.id);
  if (!cible.referent && source.referent) clubsDb.modifierClub(cible.id, cible.nom, source.referent);
  // "Traite" seulement si les deux l'etaient : au moindre doute, le club reste a verifier.
  db.prepare(
    `UPDATE clubs_traitement SET traite = 0
     WHERE club_id = ? AND phase_id IN (SELECT phase_id FROM clubs_traitement WHERE club_id = ? AND traite = 0)`
  ).run(cible.id, source.id);

  const fichiers = listerFichiersClub(source.id);
  db.prepare('UPDATE engagements_clubs SET club_id = ? WHERE club_id = ?').run(cible.id, source.id);
  deplacerFichiers(fichiers, dossierClub(source.id), dossierClub(cible.id));
  clubsDb.supprimerClub(source.id);
  return null;
});

// Repare, au chargement, les documents deja perdus par un renommage anterieur
// a renommerClub : le nom stocke commence par un horodatage, il suffit donc a
// retrouver le fichier. Ambigu ou introuvable : laisse tel quel.
function retrouverDocumentsPerdus() {
  if (!fs.existsSync(dossierDocumentsClubs)) return;
  const dossiers = fs
    .readdirSync(dossierDocumentsClubs, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => path.join(dossierDocumentsClubs, d.name));
  db.prepare('SELECT club_id, nom_fichier_stocke AS nom FROM engagements_clubs').all().forEach(({ club_id: clubId, nom }) => {
    const attendu = path.join(dossierClub(clubId), nom);
    if (fs.existsSync(attendu)) return;
    const trouves = dossiers.filter((d) => fs.existsSync(path.join(d, nom)));
    if (trouves.length !== 1) return;
    try {
      fs.mkdirSync(path.dirname(attendu), { recursive: true });
      fs.renameSync(path.join(trouves[0], nom), attendu);
      supprimerDossierVide(trouves[0]);
    } catch (erreur) {
      console.error('Document de club non déplacé :', erreur.message); // reessaye au prochain demarrage
    }
  });
}
retrouverDocumentsPerdus();

function cheminComplet(clubId, nomFichierStocke) {
  return path.join(dossierClub(clubId), nomFichierStocke);
}

// Enleve tout caractere pouvant servir a sortir du dossier cible ou a casser
// le systeme de fichiers (separateurs de chemin), sans autre restriction sur
// le type de fichier (besoin explicite : "PDF, WORD, PNG, ..." sans filtre).
function nettoyerNomFichier(nomOriginal) {
  return (nomOriginal || 'fichier').replace(/[\\/]/g, '_');
}

// busboy (utilise par multer) decode par defaut le nom de fichier envoye
// dans l'en-tete multipart en latin1, alors que les navigateurs modernes
// l'envoient en UTF-8 — un nom accentue ("complété.pdf") ressort donc mal
// encode ("complÃ©tÃ©.pdf"). Re-decodage manuel (pas d'option busboy
// equivalente dans la version utilisee ici). Sans effet sur un nom deja
// correct : le motif "Ã" suivi d'un octet de continuation (0x80-0xBF) est
// la signature precise d'un octet UTF-8 mal redecode, quasiment impossible
// a produire autrement — sur de l'ASCII pur (donc identique en latin1 et
// UTF-8), la fonction ne change de toute facon rien.
function corrigerEncodageNomFichier(nom) {
  if (!nom || !/Ã[\x80-\xBF]/.test(nom)) return nom;
  return Buffer.from(nom, 'latin1').toString('utf8');
}

// Corrige une bonne fois pour toutes les noms "originaux" deja enregistres
// avant l'ajout du re-decodage ci-dessus — idempotent (grace au motif
// reconnu par corrigerEncodageNomFichier), donc sans risque meme execute a
// chaque redemarrage. Ne touche pas le nom de fichier deja ecrit sur le
// disque (invisible pour l'utilisateur, seul nom_fichier_original compte :
// affiche dans l'appli et utilise comme nom de telechargement).
function corrigerEncodageEngagementsExistants() {
  const lignes = db.prepare('SELECT id, nom_fichier_original FROM engagements_clubs').all();
  const maj = db.prepare('UPDATE engagements_clubs SET nom_fichier_original = ? WHERE id = ?');
  lignes.forEach((ligne) => {
    const corrige = corrigerEncodageNomFichier(ligne.nom_fichier_original);
    if (corrige !== ligne.nom_fichier_original) maj.run(corrige, ligne.id);
  });
}
corrigerEncodageEngagementsExistants();

const stockage = multer.diskStorage({
  destination: (req, file, cb) => {
    const dossier = dossierClub(req.params.clubId);
    fs.mkdirSync(dossier, { recursive: true });
    cb(null, dossier);
  },
  filename: (req, file, cb) => {
    file.originalname = corrigerEncodageNomFichier(file.originalname);
    cb(null, `${Date.now()}_${nettoyerNomFichier(file.originalname)}`);
  },
});

const uploadEngagement = multer({ storage: stockage, limits: { fileSize: 25 * 1024 * 1024 } });

function supprimerFichierEngagement(clubId, nomFichierStocke) {
  const chemin = cheminComplet(clubId, nomFichierStocke);
  if (fs.existsSync(chemin)) fs.unlinkSync(chemin);
}

module.exports = {
  uploadEngagement,
  cheminComplet,
  renommerClub,
  fusionnerClubs,
  supprimerFichierEngagement,
};

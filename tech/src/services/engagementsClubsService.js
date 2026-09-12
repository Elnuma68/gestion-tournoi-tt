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
  supprimerFichierEngagement,
};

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
const { dossierBase } = require('../db/cheminsBase');
const clubsDb = require('../db/requetes/clubs');

const dossierDocumentsClubs = path.join(dossierBase, 'documents_clubs');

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

const stockage = multer.diskStorage({
  destination: (req, file, cb) => {
    const dossier = dossierClub(req.params.clubId);
    fs.mkdirSync(dossier, { recursive: true });
    cb(null, dossier);
  },
  filename: (req, file, cb) => {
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

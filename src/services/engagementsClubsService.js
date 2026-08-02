// ============================================================================
// Service - Stockage sur disque des documents d'engagement deposes par club
// (PDF, Word, image, ... peu importe le format : simple centralisation, pas
// d'analyse automatique du contenu).
//
// Stockage en diskStorage (et non memoryStorage comme pour l'import
// Excel/CSV de joueurs.js) : ces fichiers sont conserves tels quels, jamais
// parses en memoire, donc pas de raison de les bufferiser entierement avant
// de les reecrire sur disque.
// ============================================================================

const path = require('path');
const fs = require('fs');
const multer = require('multer');
const { dossierBase } = require('../db/cheminsBase');

const dossierDocumentsClubs = path.join(dossierBase, 'documents_clubs');

function dossierClub(clubId) {
  return path.join(dossierDocumentsClubs, `club_${clubId}`);
}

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

// ============================================================================
// Service - Sauvegarde et restauration de la base de donnees.
//
// Sauvegarde : realisee via `VACUUM INTO`, qui produit un instantane
// coherent en une seule instruction SANS interrompre le serveur (l'appli
// continue de tourner pendant la sauvegarde).
//
// Restauration : le singleton `db` (cf. db/connexion.js) est requis tel quel
// par une quinzaine de fichiers `requetes/*.js` — le fermer puis le rouvrir
// EN PLACE necessiterait de transformer tous ces acces directs en acces
// indirects, disproportionne pour une action d'administration rare. On
// ferme donc `db`, on remplace le fichier sur disque, puis on arrete le
// processus : l'utilisateur relance l'executable comme d'habitude (double-
// clic), ce qui rouvre proprement la base restauree au demarrage.
// ============================================================================

const path = require('path');
const fs = require('fs');
const db = require('../db/connexion');
const { dossierDonnees, cheminBase } = require('../db/cheminsBase');

// Sous dossierDonnees (data/), pas a la racine d'AGR : toute la donnee
// utilisateur (base, documents, sauvegardes) reste regroupee au meme
// endroit, cf. cheminsBase.js.
const dossierSauvegardes = path.join(dossierDonnees, 'sauvegardes');

function horodatage() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function listerSauvegardes() {
  if (!fs.existsSync(dossierSauvegardes)) return [];
  return fs
    .readdirSync(dossierSauvegardes)
    .filter((nom) => nom.endsWith('.sqlite'))
    .map((nom) => {
      const stats = fs.statSync(path.join(dossierSauvegardes, nom));
      return { nom, tailleOctets: stats.size, dateCreation: stats.mtime };
    })
    .sort((a, b) => b.dateCreation - a.dateCreation);
}

function creerSauvegardeAvecPrefixe(prefixe) {
  fs.mkdirSync(dossierSauvegardes, { recursive: true });
  const nomFichier = `${prefixe}_${horodatage()}.sqlite`;
  const chemin = path.join(dossierSauvegardes, nomFichier);
  try {
    db.prepare('VACUUM INTO ?').run(chemin);
  } catch (erreur) {
    // Repli si le binding de parametre est refuse par le moteur pour VACUUM
    // INTO : echappement manuel des quotes (chemin non controle par l'utilisateur,
    // toujours genere ici, donc sans risque d'injection).
    db.exec(`VACUUM INTO '${chemin.replace(/'/g, "''")}'`);
  }
  return nomFichier;
}

function creerSauvegarde() {
  return creerSauvegardeAvecPrefixe('tournoi');
}

// Nombre de sauvegardes AUTOMATIQUES conservees (les manuelles, prefixees
// "tournoi_", ne sont jamais elaguees automatiquement — seul l'utilisateur
// les supprime lui-meme). A 30 min d'intervalle (cf. server.js), 10 couvre
// les 5 dernieres heures glissantes, largement une journee de tournoi.
const RETENTION_AUTOMATIQUE = 10;

// Sauvegarde periodique (cf. server.js, setInterval) : meme mecanisme que le
// bouton manuel, prefixe different pour ne jamais se confondre avec les
// sauvegardes manuelles ni etre elaguee avec elles. Sans elagage, une
// journee de tournoi accumulerait une sauvegarde automatique toutes les
// 30 min sans jamais s'arreter.
function creerSauvegardeAutomatique() {
  const nomFichier = creerSauvegardeAvecPrefixe('auto');
  listerSauvegardes()
    .filter((s) => s.nom.startsWith('auto_'))
    .slice(RETENTION_AUTOMATIQUE)
    .forEach((s) => supprimerSauvegarde(s.nom));
  return nomFichier;
}

// Garde anti-traversee de chemin : le nom de fichier doit rester un simple
// nom, jamais un chemin (../, separateurs, ...).
function nomFichierValide(nomFichier) {
  return typeof nomFichier === 'string' && nomFichier.length > 0 && path.basename(nomFichier) === nomFichier;
}

function restaurerSauvegarde(nomFichier) {
  if (!nomFichierValide(nomFichier)) return false;
  const chemin = path.join(dossierSauvegardes, nomFichier);
  if (!fs.existsSync(chemin)) return false;

  db.pragma('wal_checkpoint(TRUNCATE)');
  db.close();

  ['-wal', '-shm'].forEach((suffixe) => {
    const cheminSidecar = cheminBase + suffixe;
    if (fs.existsSync(cheminSidecar)) fs.unlinkSync(cheminSidecar);
  });

  fs.copyFileSync(chemin, cheminBase);
  return true;
}

function supprimerSauvegarde(nomFichier) {
  if (!nomFichierValide(nomFichier)) return false;
  const chemin = path.join(dossierSauvegardes, nomFichier);
  if (!fs.existsSync(chemin)) return false;
  fs.unlinkSync(chemin);
  return true;
}

module.exports = {
  listerSauvegardes,
  creerSauvegarde,
  creerSauvegardeAutomatique,
  restaurerSauvegarde,
  supprimerSauvegarde,
};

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
const { cheminBase } = require('../db/cheminsBase');
const { dossierSauvegardes, creerInstantane, creerInstantaneAvantRestauration, demarrage } = require('../db/instantane');
const copieSauvegardeService = require('./copieSauvegardeService');

// Message de la derniere sauvegarde automatique si elle a echoue, sinon null.
let erreurSauvegarde = null;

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

// Nombre de sauvegardes conservees pour chaque prefixe cree SANS action de
// l'utilisateur (les manuelles, prefixees "tournoi_", ne sont jamais elaguees
// automatiquement — seul l'utilisateur les supprime lui-meme). A 30 min
// d'intervalle (cf. server.js), 10 "auto_" couvrent les 5 dernieres heures
// glissantes. Celles du demarrage sont comptees a part : relancer plusieurs
// fois l'application ne doit pas chasser les sauvegardes de la journee.
const RETENTION_PAR_PREFIXE = { auto_: 10, demarrage_: 5, 'avant-restauration_': 5 };

// L'horodatage du nom donne l'ordre chronologique, meme si la date du fichier
// a change (copie sur un autre support).
function sauvegardesAElaguer(noms) {
  return Object.entries(RETENTION_PAR_PREFIXE).flatMap(([prefixe, retention]) =>
    noms
      .filter((nom) => nom.startsWith(prefixe) && nom.endsWith('.sqlite'))
      .sort()
      .reverse()
      .slice(retention)
  );
}

function copierSurSecondSupport(nomFichier) {
  return copieSauvegardeService.copier(path.join(dossierSauvegardes, nomFichier), sauvegardesAElaguer);
}

// Bouton manuel : attend la copie, pour que son resultat soit a l'ecran.
async function creerSauvegarde() {
  const nomFichier = creerInstantane(db, 'tournoi');
  erreurSauvegarde = null;
  await copierSurSecondSupport(nomFichier);
  return nomFichier;
}

function elaguer() {
  sauvegardesAElaguer(listerSauvegardes().map((s) => s.nom)).forEach(supprimerSauvegarde);
}

// La sauvegarde du demarrage est deja prise par connexion.js, avant les
// migrations : reste le menage et la copie (cf. server.js). Rien a faire au
// tout premier lancement, sans base a sauvegarder.
async function finaliserSauvegardeDemarrage() {
  erreurSauvegarde = demarrage.erreur;
  if (!demarrage.nomFichier) return;
  try {
    elaguer();
  } catch (erreur) {
    console.error('Menage des sauvegardes impossible :', erreur);
  }
  await copierSurSecondSupport(demarrage.nomFichier);
}

// Sauvegarde periodique (cf. server.js). Un echec n'arrete jamais l'application : il est signale
// dans l'entete de toutes les pages (cf. obtenirAlerte).
async function creerSauvegardeAutomatique() {
  try {
    const nomFichier = creerInstantane(db, 'auto');
    erreurSauvegarde = null;
    elaguer();
    await copierSurSecondSupport(nomFichier);
    return nomFichier;
  } catch (erreur) {
    console.error('Erreur lors de la sauvegarde automatique :', erreur);
    erreurSauvegarde = erreur.message;
    return null;
  }
}

// Message a afficher sur toutes les pages, ou null si tout va bien.
function obtenirAlerte() {
  if (erreurSauvegarde) return `La dernière sauvegarde a échoué : ${erreurSauvegarde}`;
  const { derniereCopie } = copieSauvegardeService.obtenirEtat();
  if (derniereCopie && !derniereCopie.ok) return `Copie sur le second support impossible : ${derniereCopie.erreur}`;
  return null;
}

// Garde anti-traversee de chemin : le nom de fichier doit rester un simple
// nom, jamais un chemin (../, separateurs, ...).
function nomFichierValide(nomFichier) {
  return typeof nomFichier === 'string' && nomFichier.length > 0 && path.basename(nomFichier) === nomFichier;
}

// La base actuelle est d'abord mise de cote : une restauration faite par
// erreur se rattrape en restaurant ce fichier "avant-restauration_".
async function restaurerSauvegarde(nomFichier) {
  if (!nomFichierValide(nomFichier)) return false;
  const chemin = path.join(dossierSauvegardes, nomFichier);
  if (!fs.existsSync(chemin)) return false;

  const nomAvant = creerInstantaneAvantRestauration(db);

  db.pragma('wal_checkpoint(TRUNCATE)');
  db.close();

  ['-wal', '-shm'].forEach((suffixe) => {
    const cheminSidecar = cheminBase + suffixe;
    if (fs.existsSync(cheminSidecar)) fs.unlinkSync(cheminSidecar);
  });

  fs.copyFileSync(chemin, cheminBase);
  await copierSurSecondSupport(nomAvant);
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
  finaliserSauvegardeDemarrage,
  obtenirAlerte,
  restaurerSauvegarde,
  supprimerSauvegarde,
};

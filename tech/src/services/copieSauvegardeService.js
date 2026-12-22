// ============================================================================
// Service - Copie de chaque sauvegarde sur un second support (cle USB, disque
// externe, dossier reseau...) choisi par l'organisateur : si le disque du PC
// lache, les sauvegardes de data/sauvegardes disparaissent avec la base.
//
// Le dossier choisi est memorise dans un petit fichier a cote de la base, PAS
// dans la base : restaurer une ancienne sauvegarde ne doit pas faire oublier
// le second support, et une lettre de lecteur n'a de sens que sur ce PC.
//
// Copie asynchrone : une cle USB lente ne doit jamais figer l'application
// pendant la saisie d'un resultat.
// ============================================================================

const path = require('path');
const fs = require('fs');
const { modeDemo, cheminBase, dossierDonnees } = require('../db/cheminsBase');

const cheminReglage = path.join(path.dirname(cheminBase), 'copie-sauvegardes.json');
// Les copies de la demonstration ne se melangent jamais aux vraies.
const NOM_SOUS_DOSSIER = modeDemo ? 'sauvegardes_demo' : 'sauvegardes_tournoi';
// Au-dela, le support est considere comme injoignable (partage reseau coupe).
const DELAI_MAX_COPIE_MS = 30 * 1000;

// Resultat de la derniere copie depuis le lancement : null, ou
// { ok, date, erreur }.
let derniereCopie = null;
// Une seule copie a la fois.
let fileAttente = Promise.resolve();

function obtenirDossier() {
  try {
    return JSON.parse(fs.readFileSync(cheminReglage, 'utf8')).dossier || null;
  } catch (erreur) {
    if (erreur.code !== 'ENOENT') console.error('Reglage du second support illisible :', erreur);
    return null;
  }
}

// "Copier en tant que chemin d'acces" (Windows) ajoute des guillemets, et
// "E:" seul designe le dossier courant du lecteur, pas sa racine.
function nettoyerChemin(saisie) {
  const chemin = String(saisie || '').trim().replace(/^"(.*)"$/, '$1').trim();
  return /^[a-z]:$/i.test(chemin) ? `${chemin}\\` : chemin;
}

// Retourne un message d'erreur, ou null si le dossier est enregistre.
function definirDossier(saisie) {
  const dossier = nettoyerChemin(saisie);
  if (!path.isAbsolute(dossier)) return 'Indiquez le chemin complet du dossier, par exemple E:\\ pour une clé USB.';
  try {
    if (!fs.statSync(dossier).isDirectory()) return `« ${dossier} » n'est pas un dossier.`;
  } catch (erreur) {
    return `Dossier introuvable : « ${dossier} ». Vérifiez que la clé ou le disque est bien branché.`;
  }
  fs.writeFileSync(cheminReglage, JSON.stringify({ dossier }, null, 2));
  derniereCopie = null;
  return null;
}

function oublierDossier() {
  fs.rmSync(cheminReglage, { force: true });
  derniereCopie = null;
}

// Vrai si le dossier choisi est sur le meme disque que les sauvegardes : la
// copie ne protege alors pas d'une panne de ce disque.
function memeDisque(dossier) {
  try {
    return fs.statSync(dossier, { bigint: true }).dev === fs.statSync(dossierDonnees, { bigint: true }).dev;
  } catch (erreur) {
    return false; // support absent : deja signale par l'echec de la copie
  }
}

function obtenirEtat() {
  const dossier = obtenirDossier();
  if (!dossier) return { dossier: null };
  return { dossier, dossierCopies: path.join(dossier, NOM_SOUS_DOSSIER), memeDisque: memeDisque(dossier), derniereCopie };
}

// Copie sous un nom provisoire, vidage sur le support, puis renommage : une
// cle retiree en pleine copie ne laisse jamais un .sqlite tronque.
async function ecrireCopie(source, dossier) {
  const dossierCopies = path.join(dossier, NOM_SOUS_DOSSIER);
  await fs.promises.access(dossier);
  // Non recursif : ne recree pas le dossier choisi si son support est absent.
  await fs.promises.mkdir(dossierCopies).catch((erreur) => {
    if (erreur.code !== 'EEXIST') throw erreur;
  });
  const destination = path.join(dossierCopies, path.basename(source));
  const provisoire = `${destination}.partiel`;
  try {
    await fs.promises.copyFile(source, provisoire);
    const fichier = await fs.promises.open(provisoire, 'r+');
    try {
      await fichier.sync();
    } finally {
      await fichier.close();
    }
    await fs.promises.rename(provisoire, destination);
  } catch (erreur) {
    await fs.promises.rm(provisoire, { force: true }).catch(() => {});
    throw erreur;
  }
  return dossierCopies;
}

function expliquer(erreur) {
  if (erreur.code === 'ENOENT') return 'support absent ou débranché';
  if (erreur.code === 'ENOSPC') return 'plus de place sur le support';
  if (['EACCES', 'EPERM', 'EROFS'].includes(erreur.code)) return 'écriture refusée sur le support';
  return erreur.message;
}

async function copierMaintenant(source, aElaguer) {
  const dossier = obtenirDossier();
  if (!dossier) return;
  let minuterie;
  const delaiDepasse = new Promise((_, refuser) => {
    minuterie = setTimeout(() => refuser(new Error('le support ne répond pas')), DELAI_MAX_COPIE_MS);
  });
  try {
    const dossierCopies = await Promise.race([ecrireCopie(source, dossier), delaiDepasse]);
    derniereCopie = { ok: true, date: new Date() };
    // Un menage rate ne remet pas en cause la copie qui vient de reussir.
    try {
      const noms = await fs.promises.readdir(dossierCopies);
      for (const nom of aElaguer(noms)) await fs.promises.unlink(path.join(dossierCopies, nom));
    } catch (erreur) {
      console.error('Menage du second support impossible :', erreur);
    }
  } catch (erreur) {
    console.error('Erreur lors de la copie sur le second support :', erreur);
    derniereCopie = { ok: false, date: new Date(), erreur: expliquer(erreur) };
  } finally {
    clearTimeout(minuterie);
  }
}

// Ne rejette jamais : l'echec est garde dans l'etat, affiche a l'ecran.
// `aElaguer` recoit les noms presents et retourne ceux a supprimer.
function copier(source, aElaguer) {
  fileAttente = fileAttente.then(() => copierMaintenant(source, aElaguer));
  return fileAttente;
}

module.exports = { definirDossier, oublierDossier, obtenirEtat, copier };

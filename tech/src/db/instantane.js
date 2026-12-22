// ============================================================================
// Copie coherente de la base dans data/sauvegardes, via `VACUUM INTO` : une
// seule instruction, SANS interrompre le serveur.
//
// Separe de sauvegardeService car connexion.js en a besoin AVANT d'exporter
// `db` : la sauvegarde du demarrage est prise avant toute migration du schema,
// pour pouvoir revenir a l'etat d'avant une nouvelle version.
// ============================================================================

const path = require('path');
const fs = require('fs');
const { dossierDonnees, cheminBase } = require('./cheminsBase');

// Sous dossierDonnees (data/), pas a la racine d'AGR : toute la donnee
// utilisateur (base, documents, sauvegardes) reste regroupee au meme
// endroit, cf. cheminsBase.js.
const dossierSauvegardes = path.join(dossierDonnees, 'sauvegardes');

function horodatage() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

// VACUUM INTO refuse un fichier existant : suffixe si deux sauvegardes
// tombent dans la meme seconde (double-clic).
function nomLibre(prefixe) {
  fs.mkdirSync(dossierSauvegardes, { recursive: true });
  const base = `${prefixe}_${horodatage()}`;
  let nomFichier = `${base}.sqlite`;
  for (let i = 2; fs.existsSync(path.join(dossierSauvegardes, nomFichier)); i += 1) nomFichier = `${base}_${i}.sqlite`;
  return nomFichier;
}

function creerInstantane(db, prefixe) {
  const nomFichier = nomLibre(prefixe);
  const chemin = path.join(dossierSauvegardes, nomFichier);
  try {
    db.prepare('VACUUM INTO ?').run(chemin);
  } catch (erreur) {
    // Un echec en cours d'ecriture (disque plein) laisse un fichier tronque.
    fs.rmSync(chemin, { force: true });
    throw erreur;
  }
  return nomFichier;
}

// Avant de remplacer la base par une sauvegarde. Si la base est abimee (c'est
// peut-etre la raison de la restauration), VACUUM echoue : on garde alors le
// fichier tel quel plutot que d'empecher de restaurer.
function creerInstantaneAvantRestauration(db) {
  try {
    return creerInstantane(db, 'avant-restauration');
  } catch (erreur) {
    console.error('Base illisible, copie du fichier tel quel :', erreur);
    const nomFichier = nomLibre('avant-restauration');
    fs.copyFileSync(cheminBase, path.join(dossierSauvegardes, nomFichier));
    return nomFichier;
  }
}

// Sauvegarde du demarrage de ce processus : { nomFichier, erreur }.
const demarrage = { nomFichier: null, erreur: null };

// Un echec n'empeche pas de lancer l'application le jour du tournoi : il est
// signale a l'ecran (cf. sauvegardeService.finaliserSauvegardeDemarrage).
function creerInstantaneDemarrage(db) {
  try {
    demarrage.nomFichier = creerInstantane(db, 'demarrage');
  } catch (erreur) {
    console.error('Erreur lors de la sauvegarde du demarrage :', erreur);
    demarrage.erreur = erreur.message;
  }
}

module.exports = { dossierSauvegardes, creerInstantane, creerInstantaneAvantRestauration, creerInstantaneDemarrage, demarrage };

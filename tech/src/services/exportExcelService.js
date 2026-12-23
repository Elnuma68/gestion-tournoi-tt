// ============================================================================
// Service - Classeur Excel d'une competition : inscrits, joueurs presents par
// club et classements, pour trier, filtrer ou recopier les donnees.
// ============================================================================

const XLSX = require('xlsx');
const phasesDb = require('../db/requetes/phases');
const tournoisDb = require('../db/requetes/tournois');
const presencesClubsService = require('./presencesClubsService');
const { formaterClassement } = require('./texteService');
const classementTournoiService = require('./classementTournoiService');
const { categorieEntierementTerminee } = require('./arbreTableauService');

const LIBELLES_STATUT = { present: 'Présent', absent: 'Absent' };
const libelleGroupe = (type) => (type === 'age' ? 'Jeunes' : 'Adultes');

// Largeur de chaque colonne d'apres son contenu, et filtres sur les entetes.
function creerFeuille(lignes, { filtres = true } = {}) {
  const feuille = XLSX.utils.aoa_to_sheet(lignes);
  feuille['!cols'] = lignes[0].map((_, i) => ({
    wch: Math.min(40, Math.max(...lignes.map((l) => String(l[i] ?? '').length)) + 3),
  }));
  if (filtres) feuille['!autofilter'] = { ref: feuille['!ref'] };
  return feuille;
}

function feuilleInscrits(phases, lignes) {
  return creerFeuille([
    ['N° licence', 'Nom', 'Prénom', 'Sexe', 'Classement', 'Club', 'Groupe', 'Catégorie', ...phases.map((p) => p.nom)],
    ...lignes.map((l) => [
      l.numero_licence, l.nom, l.prenom, l.sexe, formaterClassement(l.sexe, l.classement), l.club_nom, libelleGroupe(l.categorie_type), l.categorie_nom,
      ...phases.map((_, i) => (l.inscrit[i] ? LIBELLES_STATUT[l.statuts[i]] || 'Inscrit' : '')),
    ]),
  ]);
}

function feuillePresents(phases, lignes) {
  const effectifs = presencesClubsService.compterPresents(phases, lignes);
  return creerFeuille(
    [
      ['Club', ...effectifs.colonnes, 'Total'],
      ...effectifs.clubs.map((c) => [c.club, ...c.nombres, c.total]),
      ['TOTAL GÉNÉRAL', ...effectifs.nombres, effectifs.total],
    ],
    { filtres: false } // un tri deplacerait la ligne de total
  );
}

// Categories terminees seulement : un classement partiel serait trompeur (meme
// regle que les PDF, cf. routes/documents.js).
function feuilleClassements(phases) {
  const lignes = [['Tour', 'Catégorie', 'Sexe', 'Rang', 'Nom', 'Prénom', 'Classement', 'Club', 'Points']];
  phases.forEach((phase) => {
    tournoisDb.listerTournoisParPhase(phase.id).filter((t) => categorieEntierementTerminee(t.id)).forEach((t) => {
      const classement = classementTournoiService.calculerEtEnregistrerClassement(t);
      ['H', 'F'].forEach((sexe) => {
        classement
          .filter((c) => c.joueur.sexe === sexe)
          .forEach((c) => lignes.push([phase.nom, t.categorie_nom, sexe, c.rang, c.joueur.nom, c.joueur.prenom, formaterClassement(c.joueur.sexe, c.joueur.classement), c.joueur.club_nom || '', c.points]));
      });
    });
  });
  return creerFeuille(lignes);
}

// Classement cumule des categories dont le dernier tour est termine.
function feuilleCumul(phases) {
  const lignes = [['Catégorie', 'Sexe', 'Rang', 'Nom', 'Prénom', 'Classement', 'Club', ...phases.map((p) => p.nom), 'Total']];
  const dernierTour = phases[phases.length - 1];
  tournoisDb.listerTournoisParPhase(dernierTour.id).filter((t) => categorieEntierementTerminee(t.id)).forEach((t) => {
    const cumul = classementTournoiService.calculerCumul(t) || [];
    ['H', 'F'].forEach((sexe) => {
      cumul
        .filter((c) => c.joueur.sexe === sexe)
        .forEach((c) => {
          const points = new Map(c.details.map((d) => [d.phaseNom, d.points]));
          lignes.push([t.categorie_nom, sexe, c.rang, c.joueur.nom, c.joueur.prenom, formaterClassement(c.joueur.sexe, c.joueur.classement), c.joueur.club_nom || '', ...phases.map((p) => points.get(p.nom) ?? ''), c.total]);
        });
    });
  });
  return creerFeuille(lignes);
}

function genererClasseur(competitionId) {
  const phases = phasesDb.listerPhasesParCompetition(competitionId);
  const lignes = presencesClubsService.listerLignes(phases);
  const classeur = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(classeur, feuilleInscrits(phases, lignes), 'Inscrits');
  XLSX.utils.book_append_sheet(classeur, feuillePresents(phases, lignes), 'Présents par club');
  XLSX.utils.book_append_sheet(classeur, feuilleClassements(phases), 'Classements');
  if (phases.length > 1) XLSX.utils.book_append_sheet(classeur, feuilleCumul(phases), 'Classement cumulé');
  return XLSX.write(classeur, { type: 'buffer', bookType: 'xlsx' });
}

module.exports = { genererClasseur };

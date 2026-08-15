// ============================================================================
// Route - Page d'accueil : tableau de bord des competitions
// ============================================================================

const express = require('express');
const router = express.Router();

const { listerCompetitions } = require('../db/requetes/competitions');
const { listerTournoisParCompetition } = require('../db/requetes/tournois');
const statsDb = require('../db/requetes/statistiques');

// Cartes d'accès rapide vers les grandes sections de l'application.
const MENUS = [
  { icone: '⚙️', titre: 'Paramétrage', description: 'Saisons, compétitions et catégories', lien: '/parametrage' },
  { icone: '👥', titre: 'Joueurs', description: 'Base des joueurs et inscriptions', lien: '/joueurs' },
  { icone: '✅', titre: 'Émargement', description: 'Présences et absences le jour J', lien: '/emargement' },
  { icone: '🎱', titre: 'Poules', description: 'Tirage au sort et redistribution', lien: '/poules' },
  { icone: '🔢', titre: 'Tables', description: 'Attribution des tables de jeu', lien: '/tables' },
  { icone: '🏆', titre: 'Tableaux', description: 'Tableaux finaux Haut / Bas', lien: '/tableaux' },
  { icone: '📊', titre: 'Résultats', description: 'Classements par tour et cumulés', lien: '/resultats' },
  { icone: '📄', titre: 'Documents', description: 'PDF à imprimer (poules, tableaux…)', lien: '/documents' },
  { icone: '📈', titre: 'Statistiques', description: 'Présences, absentéisme, répartition par club', lien: '/statistiques' },
  { icone: '❓', titre: 'Aide', description: 'Guide d\'utilisation de l\'application', lien: '/aide' },
];

router.get('/', (req, res) => {
  const competitions = listerCompetitions().map((competition) => {
    const tournois = listerTournoisParCompetition(competition.id);
    const nbTermines = tournois.filter((t) => t.statut === 'termine').length;
    return { ...competition, nbTournois: tournois.length, nbTermines };
  });

  const kpis = {
    joueurs: statsDb.compterJoueurs(),
    clubs: statsDb.compterClubs(),
    saisons: statsDb.compterSaisons(),
    competitions: statsDb.compterCompetitions(),
  };

  // Compétition de référence pour le détail des inscriptions : celle du tour
  // actif si un est sélectionné, sinon la plus récente.
  const competitionReferenceId = res.locals.phaseActif ? res.locals.phaseActif.competition_id : competitions[0]?.id;
  const competitionReference = competitions.find((c) => c.id === competitionReferenceId) || null;

  let statsParCategorie = [];
  if (competitionReference) {
    const lignes = statsDb.statsInscriptionsParTournoi(competitionReference.id);
    const parCategorie = new Map();
    lignes.forEach((ligne) => {
      if (!parCategorie.has(ligne.categorie_id)) {
        parCategorie.set(ligne.categorie_id, { categorieNom: ligne.categorie_nom, ordre: ligne.categorie_ordre, tours: [] });
      }
      parCategorie.get(ligne.categorie_id).tours.push(ligne);
    });
    statsParCategorie = [...parCategorie.values()].sort((a, b) => a.ordre - b.ordre);
  }

  res.render('accueil', {
    titre: 'Accueil',
    competitions,
    kpis,
    menus: MENUS,
    competitionReference,
    statsParCategorie,
  });
});

module.exports = router;

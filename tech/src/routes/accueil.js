// ============================================================================
// Route - Page d'accueil : tableau de bord des competitions
// ============================================================================

const express = require('express');
const router = express.Router();

const { listerCompetitions } = require('../db/requetes/competitions');
const statsDb = require('../db/requetes/statistiques');
const presencesDb = require('../db/requetes/presences');
const clubsTraitementDb = require('../db/requetes/clubsTraitement');
const statistiquesService = require('../services/statistiquesService');

// Cartes d'accès rapide vers les grandes sections de l'application — décrit
// l'ACTION qu'on y fait, pas juste le contenu de la page (cf. discussion).
const MENUS = [
  { icone: '⚙️', titre: 'Paramétrage', description: 'Configurer saisons, compétitions et catégories', lien: '/parametrage' },
  { icone: '👥', titre: 'Joueurs', description: 'Inscrire, importer et gérer les joueurs', lien: '/joueurs' },
  { icone: '✅', titre: 'Émargement', description: 'Confirmer les présences avant de tirer les poules', lien: '/emargement' },
  { icone: '🎯', titre: 'Pilotage', description: 'Suivre tables, prochains matchs et résultats sur une seule page', lien: '/pilotage' },
  { icone: '🎱', titre: 'Poules', description: 'Tirer au sort, ajuster et valider les poules', lien: '/poules' },
  { icone: '🔢', titre: 'Tables', description: 'Voir qui joue où et démarrer un match', lien: '/tables' },
  { icone: '🏆', titre: 'Tableaux', description: 'Suivre et saisir les résultats des tableaux finaux', lien: '/tableaux' },
  { icone: '📊', titre: 'Résultats', description: 'Classements par tour et cumulés sur la saison', lien: '/resultats' },
  { icone: '📄', titre: 'Documents', description: 'Feuilles de match, tableaux et classements à imprimer', lien: '/documents' },
  { icone: '📈', titre: 'Statistiques', description: 'Présences, absentéisme, répartition par club', lien: '/statistiques' },
  { icone: '❓', titre: 'Aide', description: 'Guide d\'utilisation de l\'application', lien: '/aide' },
];

router.get('/', (req, res) => {
  const competitions = listerCompetitions();

  const kpis = {
    joueurs: statsDb.compterJoueurs(),
    clubs: statsDb.compterClubs(),
    moyenneParCategorie: statsDb.moyenneJoueursParCategorie(),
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

  // Aperçu "aujourd'hui" du tour actif (repris du menu Statistiques, en
  // condensé) — presence toutes categories/groupes confondues, cf.
  // routes/statistiques.js.
  const phase = res.locals.phaseActif;
  const statsAujourdhui = phase ? statistiquesService.calculerStatsPresencePhase(presencesDb.listerPresencesPhase(phase.id)) : null;
  const clubsATraiter = phase ? clubsTraitementDb.compterClubsATraiter(phase.id) : null;

  res.render('accueil', {
    titre: 'Accueil',
    kpis,
    menus: MENUS,
    competitionReference,
    statsParCategorie,
    phase,
    statsAujourdhui,
    clubsATraiter,
  });
});

module.exports = router;

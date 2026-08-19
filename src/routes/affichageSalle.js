// ============================================================================
// Route - Écran salle : affichage public (TV/vidéoprojecteur) des catégories
// actuellement en cours (poules ou tableau final), pour que les joueurs
// retrouvent eux-mêmes leur poule/table/match sans avoir à demander à
// l'arbitre. INDÉPENDANT du tournoi actif de l'arbitre (cookies
// phaseActifId/groupeActif) : cet écran tourne sur un second appareil, il ne
// doit pas sauter de catégorie chaque fois que l'arbitre change d'onglet
// pour son propre travail — il balaie donc TOUTES les catégories de TOUTES
// les compétitions/tours, indépendamment de ce que l'arbitre regarde.
//
// Étape 1/plusieurs de cette fonctionnalité (cf. discussion) : uniquement la
// logique de sélection des catégories à montrer, vérifiée via une vue brute
// (tableau technique). Le gabarit visuel définitif plein écran/thème sombre/
// rotation viendra remplacer la vue actuelle dans une tâche suivante, sans
// changer cette logique de sélection.
// ============================================================================

const express = require('express');
const router = express.Router();

const tournoisDb = require('../db/requetes/tournois');
const poulesDb = require('../db/requetes/poules');
const presencesDb = require('../db/requetes/presences');

// Une catégorie est à montrer dès qu'elle a quitté l'étape de préparation —
// c'est-à-dire dès que l'arbitre a validé un tirage (cf. POST
// /poules/:id/valider, qui fait passer le statut à "poules_en_cours") : ce
// changement de statut EST déjà le signal de démarrage, pas besoin d'un
// bouton dédié pour ça. masque_ecran_salle est le complément manuel (cf.
// POST /poules/:id/affichage-salle/basculer) : permet à l'arbitre de
// retarder l'apparition publique d'une catégorie déjà validée.
function categorieAAfficher(tournoi) {
  return tournoi.statut !== 'preparation' && !tournoi.masque_ecran_salle;
}

// Se fie au statut texte du tournoi plutot qu'a la simple presence d'une
// ligne dans la table "tableaux" : cette ligne est creee ET le statut passe
// a "tableau_final" dans la MEME action (cf. routes/tableaux.js, POST
// /:tournoiId/generer), mais rien ne supprime la ligne "tableaux" si
// l'arbitre revient ensuite en arriere sur les poules (cf.
// /poules/:id/annuler-validation) — verifie sur la base de dev reelle, ou un
// tournoi "poules_en_cours" avait quand meme un vieux tableau orphelin. Le
// statut, lui, est toujours remis a jour de façon coherente a chaque etape.
function determinerEtape(tournoi) {
  return tournoi.statut === 'tableau_final' ? 'tableau' : 'poules';
}

router.get('/', (req, res) => {
  const tousLesTournois = tournoisDb.listerTousTournois();
  const categories = tousLesTournois.filter(categorieAAfficher).map((tournoi) => ({
    tournoi,
    etape: determinerEtape(tournoi),
    nbJoueursPresents: presencesDb.listerJoueursPresents(tournoi.id, tournoi.competition_id, tournoi.categorie_id).length,
    nbPoules: poulesDb.listerPoulesAvecJoueursEtPresence(tournoi.id).length,
  }));
  // Comptage informatif pour la vue technique uniquement (verifier que le
  // masquage manuel fonctionne bien) — la liste affichee reste "categories".
  const nbMasquees = tousLesTournois.filter((t) => t.statut !== 'preparation' && t.masque_ecran_salle).length;

  res.render('affichage/salle', {
    titre: 'Écran salle',
    cheminActuel: '/affichage',
    categories,
    nbMasquees,
  });
});

module.exports = router;

// ============================================================================
// Route - Résultats : classement du tournoi (H/F séparés), points par tour,
// et classement cumulé sur les 2 tours (cas d'usage 6)
// ============================================================================

const express = require('express');
const router = express.Router();

const tournoisDb = require('../db/requetes/tournois');
const classementTournoiService = require('../services/classementTournoiService');
const { categorieEntierementTerminee } = require('../services/arbreTableauService');
const { calculerClassementAjuste } = require('../services/categorieService');
const { calculerPodiumHaut, calculerPodiumBas } = require('../services/podiumService');

const TYPE_PAR_GROUPE = { adultes: 'classement', jeunes: 'age' };

router.get('/', (req, res) => {
  const phase = res.locals.phaseActif;
  const groupe = res.locals.groupeActif;

  if (!phase || !groupe) {
    return res.render('resultats/vue', { titre: 'Résultats', cheminActuel: '/resultats', phase: null });
  }

  // Le classement se calcule categorie par categorie : on garde ici un
  // selecteur de categorie, mais restreint aux categories du groupe actif
  // (le tournoi adulte et le tournoi jeune sont completement scindes).
  const typeGroupe = TYPE_PAR_GROUPE[groupe];
  const tournoisDuPhase = tournoisDb.listerTournoisParPhase(phase.id).filter((t) => t.categorie_type === typeGroupe);
  if (!tournoisDuPhase.length) {
    return res.render('resultats/vue', { titre: 'Résultats', cheminActuel: '/resultats', phase, groupe, tournoisDuPhase: [], tournoi: null });
  }

  const categorieId = req.query.categorieId ? Number(req.query.categorieId) : tournoisDuPhase[0].categorie_id;
  const tournoi = tournoisDuPhase.find((t) => t.categorie_id === categorieId) || tournoisDuPhase[0];

  const tournoiId = tournoi.id;

  const classement = classementTournoiService.calculerEtEnregistrerClassement(tournoi);
  const classementCumule = classementTournoiService.calculerCumul(tournoi);

  // Categorie terminee (Haut ET Bas s'il existe) : meme regle partagee que
  // /tableaux et /documents (cf. arbreTableauService.categorieEntierementTerminee)
  // — permet d'afficher ici le bouton "Terminer la categorie", et de
  // desactiver les boutons PDF tant que ce n'est pas fini (un classement
  // final ne doit jamais etre telechargeable avant l'heure). Les podiums,
  // eux, sont INDEPENDANTS l'un de l'autre : chacun apparait des que SA
  // PROPRE finale (Haut ou Bas) est jouee, sans attendre l'autre bracket —
  // meme regle que l'ecran salle, cf. services/podiumService.
  const categorieTerminee = categorieEntierementTerminee(tournoiId);
  const podiumHaut = calculerPodiumHaut(tournoi);
  const podiumBas = calculerPodiumBas(tournoi);

  res.render('resultats/vue', {
    titre: 'Résultats',
    cheminActuel: '/resultats',
    phase,
    groupe,
    tournoisDuPhase,
    tournoi,
    classement,
    classementHommes: classement.filter((c) => c.joueur.sexe === 'H'),
    classementFemmes: classement.filter((c) => c.joueur.sexe === 'F'),
    classementCumule,
    classementCumuleHommes: classementCumule ? classementCumule.filter((c) => c.joueur.sexe === 'H') : null,
    classementCumuleFemmes: classementCumule ? classementCumule.filter((c) => c.joueur.sexe === 'F') : null,
    categorieTerminee,
    // Classement +15 (plafonne), comme sur le PDF du classement feminin.
    classementFeminin: (joueur) => calculerClassementAjuste('F', joueur.classement),
    masqueEcranSalle: Boolean(tournoi.masque_ecran_salle),
    podiumHaut,
    podiumBas,
  });
});

module.exports = router;

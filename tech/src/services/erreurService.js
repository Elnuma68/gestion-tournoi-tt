// ============================================================================
// Service - Reponses d'erreur uniformes (validation, ressource introuvable,
// etat invalide) : un pop-up plutot qu'une page complete de remplacement.
//
// Avant : toutes les erreurs repondaient en statut 200 (res.render('erreur',
// ...) sans .status()), expres pour que htmx les echange comme un rendu
// normal — mais ca remplaçait TOUTE la page (formulaire en cours de saisie
// compris) par la page erreur.ejs generique, avec juste un bouton "Retour a
// l'accueil". Demande de l'organisateur : garder la page (et ce qu'il etait
// en train de saisir) intacte, afficher juste le message dans un pop-up.
//
// Nouveau comportement : statut 4xx (jamais 2xx) — htmx, par defaut, NE
// SWAPPE PAS le contenu sur une reponse non-2xx et declenche a la place
// l'evenement htmx:responseError, capte par public/js/erreurPopup.js pour
// afficher le message dans #dialog-erreur (cf. partials/dialog_erreur.ejs).
// Repli sur la page erreur.ejs complete si la requete ne vient PAS de htmx
// (rare : les quelques formulaires volontairement non-htmx de l'appli, ex.
// la restauration de sauvegarde qui arrete le process — pas de pop-up
// possible sans une page pour la porter de toute facon dans ce cas precis).
// ============================================================================

function envoyerErreur(req, res, message, statut = 400) {
  res.status(statut);
  if (req.get('HX-Request')) {
    res.type('text/plain; charset=utf-8').send(message);
  } else {
    res.render('erreur', { message, cheminActuel: req.path });
  }
}

module.exports = { envoyerErreur };

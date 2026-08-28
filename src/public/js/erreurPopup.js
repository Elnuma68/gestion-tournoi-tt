// Affiche en pop-up (partials/dialog_erreur.ejs) le message d'une reponse
// d'erreur htmx (statut 4xx, cf. services/erreurService.js) — htmx ne swap
// jamais le contenu sur une reponse non-2xx (comportement natif), la page en
// cours (formulaire compris) reste donc parfaitement intacte ; ce script se
// contente d'afficher le message qu'on aurait sinon perdu.
(function () {
  document.body.addEventListener('htmx:responseError', function (evenement) {
    var dialogue = document.getElementById('dialog-erreur');
    var champMessage = document.getElementById('dialog-erreur-message');
    if (!dialogue || !champMessage) return;
    var xhr = evenement.detail && evenement.detail.xhr;
    var texte = (xhr && xhr.responseText && xhr.responseText.trim()) || 'Une erreur est survenue.';
    champMessage.textContent = texte;
    dialogue.showModal();
  });
})();

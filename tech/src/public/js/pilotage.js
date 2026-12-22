// Page Pilotage : ouverture des pop-ups et rafraichissement periodique (durees
// des alertes, changements faits depuis un autre onglet).
(function () {
  var INTERVALLE_MS = 60000;
  var dialogueARouvrir = null;

  document.body.addEventListener('click', function (evenement) {
    var bouton = evenement.target.closest('[data-ouvrir], [data-demarrer-table]');
    if (!bouton) return;
    var numero = bouton.dataset.demarrerTable;
    var dialogue = document.getElementById(numero ? 'dialog-demarrer' : bouton.dataset.ouvrir);
    if (!dialogue) return;
    if (numero) {
      dialogue.querySelector('[data-numero-table]').textContent = numero;
      dialogue.querySelectorAll('input[name="numeroTable"]').forEach(function (champ) { champ.value = numero; });
    }
    dialogue.showModal();
  });

  // Confirmer une presence depuis une poule remplace toute la page : on rouvre
  // la meme poule, dont le classement reste a saisir.
  document.body.addEventListener('htmx:beforeSwap', function (evenement) {
    var chemin = evenement.detail.requestConfig && evenement.detail.requestConfig.path;
    var ouvert = document.querySelector('#pilotage-fragment dialog[open]');
    dialogueARouvrir = chemin === '/emargement/statut' && ouvert ? ouvert.id : null;
  });
  document.body.addEventListener('htmx:afterSwap', function () {
    var dialogue = dialogueARouvrir && document.getElementById(dialogueARouvrir);
    dialogueARouvrir = null;
    if (dialogue) dialogue.showModal();
  });

  // Jamais pendant une saisie : un pop-up ouvert serait ferme sous les doigts.
  function rafraichir() {
    var source = document.getElementById('pilotage-rafraichir');
    if (!source || document.hidden || document.querySelector('dialog[open]')) return;
    htmx.trigger(source, 'rafraichir');
  }
  // Pop-up ouvert entre l'envoi et la reponse du rafraichissement : on l'ignore.
  document.body.addEventListener('htmx:beforeSwap', function (evenement) {
    var source = evenement.detail.requestConfig && evenement.detail.requestConfig.elt;
    if (source && source.id === 'pilotage-rafraichir' && document.querySelector('dialog[open]')) evenement.detail.shouldSwap = false;
  });
  setInterval(rafraichir, INTERVALLE_MS);
  document.addEventListener('visibilitychange', rafraichir);
})();

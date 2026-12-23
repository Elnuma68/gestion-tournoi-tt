// Page Joueurs : nombre de joueurs coches, et boutons reserves a une selection
// (la suppression definitive reste cachee tant que rien n'est coche).
(function () {
  // htmx rejoue ce script a chaque remplacement du contenu.
  if (window.actualiserSelectionJoueurs) { window.actualiserSelectionJoueurs(); return; }
  window.actualiserSelectionJoueurs = actualiser;

  function actualiser() {
    var cases = document.querySelectorAll('.case-joueur');
    if (!cases.length) return;
    var nombre = document.querySelectorAll('.case-joueur:checked').length;
    document.querySelectorAll('[data-si-selection]').forEach(function (e) { e.hidden = !nombre; });
    document.querySelectorAll('[data-compteur-selection]').forEach(function (e) {
      e.hidden = !nombre;
      e.textContent = nombre + ' coché(s)';
    });
    document.querySelectorAll('[data-tout-cocher]').forEach(function (e) { e.checked = nombre === cases.length; });
  }

  document.body.addEventListener('change', function (evenement) {
    if (evenement.target.matches('[data-tout-cocher]')) {
      var coche = evenement.target.checked;
      document.querySelectorAll('.case-joueur').forEach(function (c) { c.checked = coche; });
    }
    if (evenement.target.matches('[data-tout-cocher], .case-joueur')) actualiser();
  });
  document.body.addEventListener('htmx:afterSettle', actualiser);
  actualiser();
})();

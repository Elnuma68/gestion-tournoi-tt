// Complement au pop-up de saisie d'une poule (cf.
// partials/carte_poule_resume.ejs, <dialog> ouvert via showModal()) : par
// defaut, <dialog> ne se ferme qu'a la touche Echap ou via un formulaire
// method="dialog" — pas au clic sur le fond (backdrop). Un clic dont la
// cible est le <dialog> lui-meme (et non un de ses descendants, qui recoit
// le clic en premier) vient forcement du fond.
(function () {
  document.body.addEventListener('click', function (evenement) {
    var cible = evenement.target;
    if (cible.tagName === 'DIALOG' && cible.open) cible.close();
  });
})();

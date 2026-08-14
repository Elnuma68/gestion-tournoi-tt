// Complement generique a TOUT <dialog> de l'application (pop-up de saisie
// d'une poule, pop-up de confirmation, ...), ouvert via showModal() : par
// defaut, <dialog> ne se ferme qu'a la touche Echap ou via un formulaire
// method="dialog" — pas au clic sur le fond (backdrop). Un clic dont la
// cible est le <dialog> lui-meme (et non un de ses descendants, qui recoit
// le clic en premier) vient forcement du fond. Charge globalement (cf.
// entete.ejs) : s'applique a tous les <dialog> de toutes les pages.
(function () {
  document.body.addEventListener('click', function (evenement) {
    var cible = evenement.target;
    if (cible.tagName === 'DIALOG' && cible.open) cible.close();
  });
})();

// Complement generique a TOUT groupe d'onglets "mode:js" (cf.
// onglets_categories.ejs) present sur une page ou l'echange htmx cible
// remplace le fragment contenant les onglets eux-memes (ex. vue-clubs sur
// Clubs, vue-tables sur Tables) : le serveur rend TOUJOURS le premier
// onglet actif par defaut, donc sans ce script, une action pendant qu'un
// onglet non-par-defaut est affiche (ex. "Cartes", "Plan de salle") ferait
// revenir sur le premier onglet apres chaque echange. Meme principe que
// tableauxHtmx.js (Tableau Haut/Bas), generalise a n'importe quel
// data-groupe plutot que d'en coder un en dur — charge APRES
// categorieSwitcher.js pour que sa propre reinitialisation (1er onglet par
// defaut) s'execute d'abord, avant d'etre eventuellement corrigee ici.
(function () {
  var ongletsActifsAvantEchange = [];

  document.body.addEventListener('htmx:beforeSwap', function () {
    ongletsActifsAvantEchange = Array.prototype.map
      .call(document.querySelectorAll('.onglets-categories[data-groupe]'), function (barre) {
        var actif = barre.querySelector('.onglet.actif[data-cible]');
        return actif ? { groupe: barre.dataset.groupe, cible: actif.dataset.cible } : null;
      })
      .filter(Boolean);
  });

  document.body.addEventListener('htmx:afterSwap', function () {
    ongletsActifsAvantEchange.forEach(function (etat) {
      var barre = document.querySelector('.onglets-categories[data-groupe="' + etat.groupe + '"]');
      var onglet = barre && barre.querySelector('.onglet[data-cible="' + etat.cible + '"]');
      if (onglet && !onglet.classList.contains('actif')) onglet.click();
    });
    ongletsActifsAvantEchange = [];
  });
})();

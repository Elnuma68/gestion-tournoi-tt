// Formulaire de placement des nouveaux joueurs (2nd tour, cf.
// poules/placement_nouveaux.ejs) : empeche visuellement de choisir la meme
// position pour 2 joueurs differents en desactivant, dans chaque <select>,
// les valeurs deja choisies par un AUTRE select — jamais sa propre valeur
// courante (sinon un select se viderait tout seul des qu'on le touche).
// Garde-fou cote client seulement : la vraie validation (contre une
// soumission sans JS ou trafiquee) reste faite cote serveur, cf.
// routes/poules.js lirePositionsNouveauxJoueurs.
(function () {
  function tousLesSelects() {
    return Array.prototype.slice.call(document.querySelectorAll('.select-position-nouveau'));
  }

  function recalculerOptions() {
    var selects = tousLesSelects();
    var joueurIdParValeur = {};
    selects.forEach(function (s) {
      if (s.value) joueurIdParValeur[s.value] = s.dataset.joueurId;
    });

    selects.forEach(function (select) {
      var valeurActuelle = select.value;
      Array.prototype.slice.call(select.options).forEach(function (option) {
        if (!option.value) return; // "— choisir —"
        var prisePar = joueurIdParValeur[option.value];
        option.disabled = Boolean(prisePar) && prisePar !== select.dataset.joueurId;
      });
      select.value = valeurActuelle; // jamais desactivee pour elle-meme : reste selectionnable
    });
  }

  tousLesSelects().forEach(function (select) {
    select.addEventListener('change', recalculerOptions);
  });
  recalculerOptions();
})();

// Chrono par table du Plan de salle (menu Tables, cf. case_table_plan.ejs) :
// demarre a l'attribution d'une poule/d'un match a une table, donne une
// idee des poules qui trainent en longueur. Chaque case occupee porte
// data-chrono-depuis="<secondes deja ecoulees au moment du rendu>" (calcule
// serveur, cf. tableService.construireGrilleTables — evite tout parsing de
// date/fuseau horaire cote client) ; ce script se contente d'incrementer
// localement chaque seconde, sans aller-retour serveur. Fonctionne aussi
// bien apres un echange htmx (re-scan a chaque htmx:afterSwap, les
// elements precedents ayant ete remplaces) qu'au chargement initial.
(function () {
  function formaterDuree(secondes) {
    var h = Math.floor(secondes / 3600);
    var m = Math.floor((secondes % 3600) / 60);
    var s = secondes % 60;
    var deux = function (n) { return String(n).padStart(2, '0'); };
    return h > 0 ? h + ':' + deux(m) + ':' + deux(s) : deux(m) + ':' + deux(s);
  }

  function demarrerChronos() {
    document.querySelectorAll('[data-chrono-depuis]').forEach(function (el) {
      var depart = Number(el.dataset.chronoDepuis) || 0;
      var debutLocal = Date.now();
      el.textContent = formaterDuree(depart);
      var minuteur = setInterval(function () {
        if (!el.isConnected) { clearInterval(minuteur); return; }
        var ecouleDepuisRendu = Math.floor((Date.now() - debutLocal) / 1000);
        el.textContent = formaterDuree(depart + ecouleDepuisRendu);
      }, 1000);
    });
  }

  demarrerChronos();
  document.body.addEventListener('htmx:afterSwap', demarrerChronos);
})();

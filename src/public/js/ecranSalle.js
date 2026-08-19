// Rotation automatique des diapositives de l'écran salle (cf.
// views/affichage/salle.ejs). Chaque diapo peut fixer sa propre duree via
// data-duree (ms) — une diapo avec plus a lire (ex. une page de poules
// detaillee, ajoutee dans une tache suivante) en aura besoin de plus qu'une
// carte de synthese. Sans data-duree, DUREE_PAR_DEFAUT s'applique.
(function () {
  var DUREE_PAR_DEFAUT = 12000;
  var diapos = Array.prototype.slice.call(document.querySelectorAll('.es-diapo'));
  var pastillesConteneur = document.getElementById('es-pastilles');
  var remplissage = document.getElementById('es-remplissage');
  if (!diapos.length || !pastillesConteneur || !remplissage) return;

  var minuteur = null;
  var indexActif = 0;

  diapos.forEach(function (_, i) {
    var p = document.createElement('span');
    p.className = 'es-pastille' + (i === 0 ? ' actif' : '');
    pastillesConteneur.appendChild(p);
  });
  var pastilles = Array.prototype.slice.call(pastillesConteneur.children);

  function afficher(index) {
    var duree = Number(diapos[index].dataset.duree) || DUREE_PAR_DEFAUT;
    diapos.forEach(function (d, i) { d.classList.toggle('actif', i === index); });
    pastilles.forEach(function (p, i) { p.classList.toggle('actif', i === index); });
    remplissage.classList.remove('court');
    void remplissage.offsetWidth; // force le reflow pour rejouer l'animation
    remplissage.style.setProperty('--es-duree-diapo', duree + 'ms');
    remplissage.classList.add('court');
    indexActif = index;
    clearTimeout(minuteur);
    if (diapos.length > 1) {
      minuteur = setTimeout(function () { afficher((indexActif + 1) % diapos.length); }, duree);
    }
  }

  afficher(0);

  var horloge = document.getElementById('es-horloge');
  if (horloge) {
    function majHorloge() {
      var maintenant = new Date();
      horloge.textContent = String(maintenant.getHours()).padStart(2, '0') + ':' + String(maintenant.getMinutes()).padStart(2, '0');
    }
    majHorloge();
    setInterval(majHorloge, 1000);
  }
})();

// Ecran "serpent" du 2nd tour (cf. poules/placement_nouveaux.ejs) : insere les
// joueurs absents du 1er tour et montre les poules obtenues. Seules leurs
// lignes bougent. La poule de chaque rang vient du serveur (data-poules) : la
// regle du serpent n'est ecrite qu'une fois, dans tirageService.
(function () {
  var ligneGlissee = null;

  function lignes(liste) { return Array.prototype.slice.call(liste.children); }

  function actualiser(serpent) {
    var poules = JSON.parse(serpent.dataset.poules);
    var places = lignes(serpent.querySelector('.serpent-liste'));
    var aPlacer = lignes(serpent.querySelector('.serpent-a-placer'));
    var noms = {};

    places.forEach(function (ligne, index) {
      var rang = ligne.querySelector('.serpent-rang');
      if (rang.tagName === 'INPUT') rang.value = index + 1;
      else rang.textContent = index + 1;
      ligne.querySelector('.serpent-poule').textContent = 'Poule ' + poules[index];
      (noms[poules[index]] = noms[poules[index]] || []).push(ligne);
    });
    aPlacer.forEach(function (ligne) { ligne.querySelector('.serpent-rang').value = ''; });
    serpent.querySelectorAll('input.serpent-rang').forEach(function (champ) { champ.max = poules.length; });

    var apercu = serpent.querySelector('.serpent-apercu');
    apercu.textContent = '';
    Object.keys(noms).forEach(function (numero) {
      var carte = document.createElement('div');
      var titre = document.createElement('strong');
      var liste = document.createElement('ol');
      titre.textContent = 'Poule ' + numero;
      noms[numero].forEach(function (ligne) {
        var joueur = document.createElement('li');
        joueur.textContent = ligne.querySelector('.serpent-nom').textContent + ' ';
        var details = document.createElement('span');
        details.className = 'joueur-details';
        details.textContent = ligne.dataset.details;
        joueur.appendChild(details);
        if (ligne.classList.contains('serpent-nouveau')) joueur.className = 'serpent-nouveau';
        liste.appendChild(joueur);
      });
      carte.append(titre, liste);
      apercu.appendChild(carte);
    });

    serpent.querySelector('.serpent-attente').hidden = !aPlacer.length;
    serpent.querySelector('.serpent-valider').disabled = aPlacer.length > 0;
    serpent.querySelector('input[name="ordre"]').value = places.map(function (l) { return l.dataset.joueurId; }).join(',');
  }

  function placer(ligne, index) {
    var serpent = ligne.closest('.serpent');
    var liste = serpent.querySelector('.serpent-liste');
    var autres = lignes(liste).filter(function (l) { return l !== ligne; });
    liste.insertBefore(ligne, autres[Math.max(index, 0)] || null);
    actualiser(serpent);
    ligne.scrollIntoView({ block: 'nearest' });
  }

  document.addEventListener('change', function (e) {
    if (!e.target.matches('input.serpent-rang')) return;
    var place = parseInt(e.target.value, 10);
    if (place) placer(e.target.closest('.serpent-ligne'), place - 1);
    else actualiser(e.target.closest('.serpent'));
  });

  document.addEventListener('click', function (e) {
    var bouton = e.target.closest('.serpent [data-sens]');
    if (bouton) {
      var ligne = bouton.closest('.serpent-ligne');
      placer(ligne, lignes(ligne.parentNode).indexOf(ligne) + Number(bouton.dataset.sens));
      bouton.focus();
      return;
    }
    if (e.target.closest('.serpent-placer-fin')) {
      lignes(e.target.closest('.serpent').querySelector('.serpent-a-placer')).forEach(function (l) { placer(l, Infinity); });
    }
  });

  document.addEventListener('dragstart', function (e) {
    ligneGlissee = e.target.closest ? e.target.closest('.serpent-nouveau[draggable]') : null;
    if (ligneGlissee) ligneGlissee.classList.add('en-glissement');
  });
  document.addEventListener('dragend', function () {
    if (ligneGlissee) ligneGlissee.classList.remove('en-glissement');
    ligneGlissee = null;
  });
  document.addEventListener('dragover', function (e) {
    if (ligneGlissee && e.target.closest('.serpent-liste')) e.preventDefault();
  });
  // Depose sur un joueur : prend sa place, il recule d'un rang.
  document.addEventListener('drop', function (e) {
    var liste = ligneGlissee && e.target.closest('.serpent-liste');
    if (!liste) return;
    e.preventDefault();
    var cible = e.target.closest('.serpent-ligne');
    if (cible) placer(ligneGlissee, lignes(liste).indexOf(cible));
  });

  // htmx:load : au chargement de la page et a chaque fragment insere.
  document.addEventListener('htmx:load', function (e) {
    var racine = e.detail.elt;
    var serpent = racine.matches('.serpent') ? racine : racine.querySelector('.serpent');
    if (serpent) actualiser(serpent);
  });
})();

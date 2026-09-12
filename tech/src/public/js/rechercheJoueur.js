// Recherche rapide "où est ce joueur ?" (barre de recherche globale, cf.
// entete.ejs) : interroge /joueurs/rechercher au fil de la frappe (debounce),
// affiche un menu deroulant avec la localisation de chaque joueur trouve
// (poule, table(s), tableau) sans quitter la page.
(function () {
  var champ = document.getElementById('recherche-joueur-champ');
  var resultats = document.getElementById('recherche-joueur-resultats');
  if (!champ || !resultats) return;

  var minuteur = null;

  function libelleLocalisation(loc) {
    var texteTable = '';
    if (loc.tables && loc.tables.length) {
      texteTable = ' (table ' + loc.tables.join(' et ') + ')';
    } else if (loc.tableAttendue) {
      // Une table est normalement attendue a ce stade (poule en cours, ou
      // match de tableau avec les 2 adversaires connus) mais aucune n'est
      // encore attribuee — le signaler explicitement plutot que de le
      // laisser deviner (demande explicite de l'organisateur).
      texteTable = ' (aucune table attribuée)';
    }
    return loc.categorieNom + ' — ' + loc.statut + texteTable;
  }

  function afficherResultats(joueurs) {
    if (!joueurs.length) {
      resultats.innerHTML = '<div class="recherche-joueur-vide">Aucun joueur trouvé.</div>';
      resultats.hidden = false;
      return;
    }
    resultats.innerHTML = joueurs
      .map(function (j) {
        var localisations = j.localisations.length
          ? j.localisations.map(function (loc) { return '<div class="recherche-joueur-loc">' + libelleLocalisation(loc) + '</div>'; }).join('')
          : '<div class="recherche-joueur-loc">Aucune catégorie inscrite ce tour.</div>';
        return (
          '<div class="recherche-joueur-item">' +
          '<div class="recherche-joueur-nom">' + j.nom + ' ' + j.prenom + (j.clubNom ? ' <span class="recherche-joueur-club">· ' + j.clubNom + '</span>' : '') + '</div>' +
          localisations +
          '</div>'
        );
      })
      .join('');
    resultats.hidden = false;
  }

  function lancerRecherche(valeur) {
    if (valeur.trim().length < 2) {
      resultats.hidden = true;
      resultats.innerHTML = '';
      return;
    }
    fetch('/joueurs/rechercher?q=' + encodeURIComponent(valeur))
      .then(function (r) { return r.json(); })
      .then(afficherResultats)
      .catch(function () { resultats.hidden = true; });
  }

  champ.addEventListener('input', function () {
    clearTimeout(minuteur);
    var valeur = champ.value;
    minuteur = setTimeout(function () { lancerRecherche(valeur); }, 220);
  });

  champ.addEventListener('focus', function () {
    if (resultats.innerHTML) resultats.hidden = false;
  });

  document.addEventListener('click', function (evenement) {
    if (evenement.target === champ || resultats.contains(evenement.target)) return;
    resultats.hidden = true;
  });

  champ.addEventListener('keydown', function (evenement) {
    if (evenement.key === 'Escape') {
      resultats.hidden = true;
      champ.blur();
    }
  });
})();

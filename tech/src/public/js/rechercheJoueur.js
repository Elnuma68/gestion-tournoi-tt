// Recherche rapide "où est ce joueur ?" (barre de recherche globale, cf.
// entete.ejs) : interroge /joueurs/rechercher au fil de la frappe (debounce),
// affiche un menu deroulant avec la localisation de chaque joueur trouve
// (poule, table(s), tableau) sans quitter la page. Un clic sur une
// localisation ouvre la poule ou le match concerne.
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

  // Un joueur de l'autre groupe (Adultes/Jeunes) n'est visible qu'apres avoir
  // change de tournoi actif : le clic passe alors par ce changement.
  function localisationCliquable(loc) {
    var texte = libelleLocalisation(loc);
    if (loc.groupe === champ.dataset.groupe) {
      return '<a class="recherche-joueur-loc" href="' + loc.lien + '">' + texte + '</a>';
    }
    return (
      '<form method="post" action="/tournoi-actif/' + champ.dataset.phaseId + '/' + loc.groupe + '">' +
      '<input type="hidden" name="retour" value="' + loc.lien + '">' +
      '<button type="submit" class="recherche-joueur-loc" title="Passe au tournoi ' + (loc.groupe === 'jeunes' ? 'Jeunes' : 'Adultes') + '">' + texte + '</button>' +
      '</form>'
    );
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
          ? j.localisations.map(localisationCliquable).join('')
          : '<div class="recherche-joueur-loc">Aucune catégorie inscrite ce tour.</div>';
        return (
          '<div class="recherche-joueur-item">' +
          '<div class="recherche-joueur-nom">' + j.nom + ' ' + j.prenom + ' <span class="recherche-joueur-club">· ' + j.classement + ' · ' + (j.clubNom || 'Sans club') + '</span>' + '</div>' +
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

  // Arrivee depuis un resultat (#resume-poule-<id> ou #match-<id>) : ouvre la
  // poule, ou affiche le match en evidence, au besoin dans le Tableau Bas.
  // L'ancre est ensuite retiree : actualiser la page ne rouvre pas la poule.
  function montrerCible() {
    if (!/^#(resume-poule|match)-\d+$/.test(location.hash)) return;
    var cible = document.querySelector(location.hash);
    history.replaceState(history.state, '', location.pathname + location.search);
    if (!cible) return;
    resultats.hidden = true;
    if (cible.classList.contains('carte-poule-resume')) {
      cible.click();
      return;
    }
    var panneau = cible.closest('[data-panneau-groupe^="bracket-"]');
    if (panneau && panneau.hidden) {
      document.querySelector('[data-groupe="' + panneau.dataset.panneauGroupe + '"] [data-cible="' + panneau.dataset.panneau + '"]').click();
    }
    document.querySelectorAll('.match-cherche').forEach(function (m) { m.classList.remove('match-cherche'); });
    cible.classList.add('match-cherche');
    cible.scrollIntoView({ block: 'center', inline: 'center' });
  }
  // "load" : les onglets doivent deja etre en place (cf. categorieSwitcher.js).
  window.addEventListener('load', montrerCible);
  window.addEventListener('hashchange', montrerCible);

  champ.addEventListener('keydown', function (evenement) {
    if (evenement.key === 'Escape') {
      resultats.hidden = true;
      champ.blur();
    }
  });
})();

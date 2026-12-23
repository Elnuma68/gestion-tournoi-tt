// Bouton mode sombre (cf. entete.ejs) — le theme lui-meme est deja applique
// avant ce script (script inline dans <head>, cf. entete.ejs) pour eviter un
// flash de theme clair ; ce fichier ne gere que le clic et le libelle du
// bouton. Le bouton vit dans <header>, hors #contenu : jamais remplace par
// un echange htmx, pas besoin de reecouter sur htmx:load.
(function () {
  function libelle(theme) {
    return theme === 'dark' ? 'Mode clair' : 'Mode sombre';
  }

  function afficher(bouton, theme) {
    bouton.textContent = theme === 'dark' ? '☀️' : '🌙';
    bouton.title = libelle(theme);
    bouton.setAttribute('aria-label', libelle(theme));
  }

  document.addEventListener('DOMContentLoaded', function () {
    var bouton = document.getElementById('bouton-mode-sombre');
    if (!bouton) return;

    afficher(bouton, document.documentElement.dataset.theme);

    bouton.addEventListener('click', function () {
      var actuel = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
      var nouveau = actuel === 'dark' ? 'light' : 'dark';
      document.documentElement.dataset.theme = nouveau;
      localStorage.setItem('theme', nouveau);
      afficher(bouton, nouveau);
    });
  });
})();

// Menus "Préparer" et "Après" de l'entete (<details>) : un seul ouvert a la
// fois, refermes par un clic ailleurs ou par Echap.
(function () {
  function fermer(saufCelui) {
    document.querySelectorAll('.nav-groupe[open]').forEach(function (menu) {
      if (menu !== saufCelui) menu.open = false;
    });
  }
  document.addEventListener('click', function (evenement) {
    fermer(evenement.target.closest('.nav-groupe'));
  });
  document.addEventListener('keydown', function (evenement) {
    var menu = evenement.key === 'Escape' && document.querySelector('.nav-groupe[open]');
    if (!menu) return;
    menu.open = false;
    menu.querySelector('summary').focus();
  });
})();

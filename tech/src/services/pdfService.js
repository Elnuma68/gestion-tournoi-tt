// ============================================================================
// Service - Génération des documents PDF (pdfkit, pur JS, sans dépendance
// externe — important pour la portabilité clé USB).
//
// Chaque fonction écrit directement dans la réponse HTTP (res) : elle règle
// les en-têtes, crée le document, le remplit puis le termine.
// ============================================================================

const fs = require('fs');
const PDFDocument = require('pdfkit');
const categoriesDb = require('../db/requetes/categories');
const categorieService = require('./categorieService');
const { CLASSEMENTS_VALIDES } = require('../db/classementsValides');

// "Echelon" de la feuille de match officielle : liste des classements valides
// de la categorie, du plus fort au plus faible numeriquement (ex. categorie
// "80-75-70" -> "70, 75 et 80"). Sans objet pour les categories d'age
// (jeunes) : on affiche alors simplement le nom de la categorie. Utilisee par
// toutes les feuilles de match officielles (poules ET tableaux).
function formaterEchelon(tournoi) {
  if (tournoi.categorie_type !== 'classement') return tournoi.categorie_nom;
  const categorie = categoriesDb.obtenirCategorie(tournoi.categorie_id);
  const valeurs = CLASSEMENTS_VALIDES.filter(
    (v) =>
      (categorie.borne_forte === null || categorie.borne_forte === undefined || v >= categorie.borne_forte) &&
      (categorie.borne_faible === null || categorie.borne_faible === undefined || v <= categorie.borne_faible)
  ).sort((a, b) => a - b);
  if (valeurs.length <= 1) return String(valeurs[0] ?? '');
  return `${valeurs.slice(0, -1).join(', ')} et ${valeurs[valeurs.length - 1]}`;
}

function demarrerDocument(res, nomFichier) {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${nomFichier}"`);
  const doc = new PDFDocument({ size: 'A4', margin: 40 });
  doc.pipe(res);
  return doc;
}

// Nom de fichier lisible (date du tour + catégorie plutôt que l'id interne
// du tournoi) — ex. "tableaux-10102025-959085.pdf". phase_date est au format
// ISO (AAAA-MM-JJ) en base ; categorie_code est deja compact (ex. "95-90-85"),
// il suffit d'enlever les tirets.
function nomFichierDocument(prefixe, tournoi) {
  const [annee, mois, jour] = (tournoi.phase_date || '').split('-');
  const dateCompacte = annee && mois && jour ? `${jour}${mois}${annee}` : 'date';
  const categorieCompacte = (tournoi.categorie_code || tournoi.categorie_nom || '').replace(/[^a-zA-Z0-9]/g, '');
  return `${prefixe}-${dateCompacte}-${categorieCompacte}.pdf`;
}

function entete(doc, titre, sousTitre) {
  doc.fontSize(16).font('Helvetica-Bold').text(titre, { align: 'center' });
  if (sousTitre) {
    doc.moveDown(0.2);
    doc.fontSize(11).font('Helvetica').fillColor('#555').text(sousTitre, { align: 'center' });
    doc.fillColor('black');
  }
  doc.moveDown(1);
}

// Dessine une table simple (largeurs de colonnes fixes, une ligne par
// entrée). Une colonne peut avoir `type: 'case'` pour dessiner une case a
// cocher (rectangle vide) au lieu de texte. `options.afficherEntete: false`
// saute la ligne d'entete initiale (utile quand plusieurs tables partagent
// un seul en-tete de colonnes deja affiche plus haut, cf. emargement par
// club) — l'en-tete reapparait quand meme automatiquement a chaque saut de
// page, pour que les colonnes restent lisibles en cours de liste.
function tableauSimple(doc, colonnes, lignes, options = {}) {
  const { afficherEntete = true } = options;
  const largeurPage = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const largeurs = colonnes.map((c) => (c.largeur ? c.largeur : largeurPage / colonnes.length));

  function ligneEntete() {
    doc.font('Helvetica-Bold').fontSize(9.5);
    let x = doc.page.margins.left;
    const y = doc.y;
    colonnes.forEach((c, i) => {
      doc.text(c.titre, x, y, { width: largeurs[i] });
      x += largeurs[i];
    });
    doc.moveDown(0.4);
    doc.moveTo(doc.page.margins.left, doc.y).lineTo(doc.page.width - doc.page.margins.right, doc.y).strokeColor('#ccc').stroke();
    doc.moveDown(0.3);
  }

  if (afficherEntete) ligneEntete();
  doc.font('Helvetica').fontSize(9.5);

  lignes.forEach((ligne) => {
    if (doc.y > doc.page.height - doc.page.margins.bottom - 40) {
      doc.addPage();
      ligneEntete();
      doc.font('Helvetica').fontSize(9.5);
    }
    let x = doc.page.margins.left;
    const yDepart = doc.y;
    colonnes.forEach((c, i) => {
      if (c.type === 'case') {
        const cote = 10;
        doc.rect(x + 2, yDepart, cote, cote).lineWidth(0.75).strokeColor('#333').stroke();
        doc.strokeColor('black');
      } else {
        // height = une seule ligne + ellipsis : sans ca, un texte trop long
        // pour la largeur de colonne (ex. un nom de club a rallonge) passait
        // a la ligne au lieu d'etre tronque, chevauchant la ligne suivante
        // du tableau (moveDown ci-dessous avance d'une hauteur fixe, sans
        // tenir compte d'un retour a la ligne) — bug constate sur les
        // resultats/classements, corrige ici une bonne fois pour toutes les
        // colonnes plutot que club par club.
        doc.text(String(ligne[c.champ] ?? ''), x, yDepart, { width: largeurs[i], height: doc.currentLineHeight(), ellipsis: true });
      }
      x += largeurs[i];
    });
    doc.moveDown(0.6);
  });

  // Chaque cellule ci-dessus positionne doc.x explicitement (derniere valeur
  // = x de la derniere colonne, potentiellement tres a droite) : pdfkit
  // reutilise ensuite ce doc.x pour tout .text(...) SANS position explicite
  // qui suivrait (ex. le titre de la poule/section suivante) — sans ce
  // reset, ce texte se retrouverait decale a droite au lieu de repartir de
  // la marge gauche.
  doc.x = doc.page.margins.left;
}

// --- 1. Liste d'émargement ---------------------------------------------------
// Joueurs tries par club (ordre alphabetique) puis nom de famille au sein du
// club (cf. presencesDb.listerPresencesTournoiParClub) — une case a cocher
// remplace la signature pour un pointage rapide le jour J.
//
// remplirListeEmargement(doc, ...) fait le travail ; genererListeEmargement
// l'enveloppe pour UN tournoi (telechargement direct depuis Documents,
// cf. routes/documents.js) ; genererListeEmargementGroupe l'enchaine pour
// TOUTES les categories d'un groupe dans un seul document (bouton
// d'impression directement depuis la page Emargement, cf. routes/emargement.js)
// — meme principe de separation que genererClassementPdf/remplirClassementPdf.
// Dessine "a la main" (pas via tableauSimple, generique et partagee avec le
// classement) : ce format a besoin d'un comportement propre au saut de page
// (rappeler le nom du club en cours) que tableauSimple n'a pas a connaitre.
// Police et interlignage volontairement compacts (police reduite, hauteur de
// ligne fixe plutot qu'un moveDown proportionnel a la police) — demande
// explicite de l'organisateur : la personne qui emarge le jour J n'est pas a
// l'aise avec beaucoup de pages, mais la liste doit rester lisible (pas de
// reduction de police excessive pour autant).
const EMARGEMENT_TAILLE_POLICE = 8.5;
const EMARGEMENT_HAUTEUR_LIGNE = 14;

function remplirListeEmargement(doc, tournoi, joueurs) {
  entete(doc, 'Liste d\'émargement', `${tournoi.competition_nom} — ${tournoi.phase_nom} — ${tournoi.categorie_nom}`);

  const largeurPage = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const colonnes = [
    { titre: 'Nom', champ: 'nom', largeur: 155 },
    { titre: 'Prénom', champ: 'prenom', largeur: 105 },
    { titre: 'Cl.', champ: 'classement', largeur: 45 },
    { titre: 'Sexe', champ: 'sexe', largeur: 40 },
    { titre: 'Présent', champ: null, largeur: 65, type: 'case' },
    { titre: 'Absent', champ: null, largeur: 65, type: 'case' },
  ];
  // Marge de securite supplementaire par rapport a la marge bas de page
  // configuree : garde une vraie zone blanche avant le bord physique de la
  // feuille pour ne pas se faire tronquer par la zone non imprimable de
  // l'imprimante (variable d'un modele a l'autre, souvent plus grande que la
  // marge logique du PDF).
  const MARGE_SECURITE_IMPRESSION = 8;
  const limiteBasPage = doc.page.height - doc.page.margins.bottom - MARGE_SECURITE_IMPRESSION;

  // Regroupe les joueurs (deja tries club puis nom, cf.
  // presencesDb.listerPresencesTournoiParClub) par club consecutif — chaque
  // groupe est precede du nom du club en grand et centre, pour le reperer
  // d'un coup d'oeil en tournant les pages.
  const groupes = [];
  joueurs.forEach((j) => {
    const dernier = groupes[groupes.length - 1];
    if (dernier && dernier.club === j.club_nom) dernier.joueurs.push(j);
    else groupes.push({ club: j.club_nom, joueurs: [j] });
  });

  // Nom du club en tete de groupe — extrait en fonction plutot qu'inline
  // pour pouvoir le rappeler identique en cas de saut de page en plein
  // milieu d'un club nombreux (sinon la page suivante reprend sans rappel de
  // club, illisible pour quelqu'un qui emarge poste par poste).
  function dessinerNomClub(club) {
    doc.font('Helvetica-Bold').fontSize(12).fillColor('#1d4ed8')
      .text(club || 'Sans club', doc.page.margins.left, doc.y, { align: 'center', width: largeurPage });
    doc.fillColor('black');
    return doc.y + 3;
  }

  function dessinerEnteteColonnes(y) {
    doc.font('Helvetica-Bold').fontSize(EMARGEMENT_TAILLE_POLICE);
    let x = doc.page.margins.left;
    let yLigne = y;
    colonnes.forEach((c) => {
      doc.text(c.titre, x, y, { width: c.largeur });
      yLigne = doc.y; // hauteur reellement rendue par pdfkit a cette police, pas une estimation
      x += c.largeur;
    });
    doc.moveTo(doc.page.margins.left, yLigne).lineTo(doc.page.margins.left + largeurPage, yLigne).strokeColor('#ccc').lineWidth(0.75).stroke();
    doc.strokeColor('black');
    return yLigne + 4;
  }

  function dessinerCadre(yHaut, yBas) {
    // Le cadre reste a l'interieur des marges de la page (pas de debordement,
    // meme leger) : un cadre dessine au-dela de la marge configuree se
    // retrouvait tronque a l'impression sur certaines imprimantes dont la
    // zone non imprimable reelle est plus grande que cette marge.
    doc.rect(doc.page.margins.left - 2, yHaut - 4, largeurPage + 4, yBas - yHaut + 2)
      .strokeColor('#cbd5e1').lineWidth(0.75).stroke();
    doc.strokeColor('black');
  }

  // Hauteur necessaire pour le nom du club + l'entete de colonnes + au
  // moins 1 ligne, utilisee pour decider d'un saut de page AVANT de
  // commencer un nouveau club (evite un nom de club/entete orphelin en tout
  // bas d'une page, suivi d'un rappel sur la page suivante sans aucune ligne
  // en dessous sur la 1ere page). Interroge les vraies metriques de police
  // pdfkit (currentLineHeight) plutot que des hauteurs devinees a la main,
  // qui sous-estimaient legerement la hauteur reelle et laissaient passer
  // exactement ce cas orphelin lors des tests.
  doc.font('Helvetica-Bold').fontSize(12);
  const hauteurNomClub = doc.currentLineHeight();
  doc.font('Helvetica-Bold').fontSize(EMARGEMENT_TAILLE_POLICE);
  const hauteurEnteteColonnes = doc.currentLineHeight();
  const HAUTEUR_ENTETE_GROUPE = hauteurNomClub + 3 + hauteurEnteteColonnes + 4;

  groupes.forEach((groupe, index) => {
    if (doc.y + HAUTEUR_ENTETE_GROUPE + EMARGEMENT_HAUTEUR_LIGNE > limiteBasPage) doc.addPage();
    else if (index > 0) doc.moveDown(0.6);

    doc.x = doc.page.margins.left;
    let y = dessinerNomClub(groupe.club);
    let yHautCadre = y;
    y = dessinerEnteteColonnes(y);

    groupe.joueurs.forEach((j) => {
      if (y + EMARGEMENT_HAUTEUR_LIGNE > limiteBasPage) {
        dessinerCadre(yHautCadre, y);
        doc.addPage();
        y = dessinerNomClub(groupe.club); // rappel du club sur la page suivante
        yHautCadre = y;
        y = dessinerEnteteColonnes(y);
      }

      let x = doc.page.margins.left;
      doc.font('Helvetica').fontSize(EMARGEMENT_TAILLE_POLICE);
      doc.text(j.nom, x, y, { width: colonnes[0].largeur });
      x += colonnes[0].largeur;
      doc.text(j.prenom, x, y, { width: colonnes[1].largeur });
      x += colonnes[1].largeur;
      doc.text(String(j.classement), x, y, { width: colonnes[2].largeur });
      x += colonnes[2].largeur;
      doc.text(j.sexe, x, y, { width: colonnes[3].largeur });
      x += colonnes[3].largeur;
      doc.rect(x + 2, y, 10, 10).lineWidth(0.75).strokeColor('#333').stroke();
      x += colonnes[4].largeur;
      doc.rect(x + 2, y, 10, 10).lineWidth(0.75).strokeColor('#333').stroke();
      doc.strokeColor('black');

      y += EMARGEMENT_HAUTEUR_LIGNE;
    });

    dessinerCadre(yHautCadre, y);
    doc.x = doc.page.margins.left;
    doc.y = y + 2;
  });
}

function genererListeEmargement(res, tournoi, joueurs) {
  const doc = demarrerDocument(res, nomFichierDocument('emargement', tournoi));
  remplirListeEmargement(doc, tournoi, joueurs);
  doc.end();
}

// categoriesAvecJoueurs : [{ tournoi, joueurs }] (une entree par categorie du
// groupe actif, cf. routes/emargement.js) — chaque categorie sur sa propre
// page (une feuille par catégorie reste plus pratique a distribuer/tenir
// club par club le jour J qu'un enchainement continu sans repere).
function genererListeEmargementGroupe(res, phase, groupe, categoriesAvecJoueurs) {
  // Une seule categorie (impression ciblee depuis l'apercu, cf.
  // routes/emargement.js) : meme convention de nom de fichier que le
  // telechargement individuel depuis Documents, plutot que le nom generique
  // du groupe entier.
  const nomFichier =
    categoriesAvecJoueurs.length === 1
      ? nomFichierDocument('emargement', categoriesAvecJoueurs[0].tournoi)
      : `${`emargement-${phase.competition_nom}-${phase.nom}-${groupe}`.replace(/[^a-zA-Z0-9]/g, '-').replace(/-+/g, '-')}.pdf`;
  const doc = demarrerDocument(res, nomFichier);

  categoriesAvecJoueurs.forEach(({ tournoi, joueurs }, index) => {
    if (index > 0) doc.addPage();
    remplirListeEmargement(doc, tournoi, joueurs);
  });

  doc.end();
}

// --- 1bis. Récapitulatif des présences par club ------------------------------
// Document a part (pas une variante des feuilles d'emargement), destine a la
// tresoriere : 2 tours ET les 2 groupes (jeunes/adultes) y apparaissent COTE
// A COTE par joueur, plutot qu'une vue d'ensemble categorie par categorie.
// Mise en page en 2 colonnes de page (comme genererTableauxPdf) et police
// compacte : pense pour tenir sur 1 a 2 pages meme avec un nombre important
// de joueurs, plutot qu'une longue liste verticale a 1 seule colonne.
//
// clubs : [{ club, totalAdultes, totalJeunes, lignes: [{ nom, prenom,
// categorie_nom, categorie_ordre, categorie_type, statuts: [statutTour1,
// statutTour2, ...] }] }] (cf. routes/documents.js, deja trie club puis
// categorie puis nom ; totalAdultes/totalJeunes deja calcules, affiches a
// cote du nom du club). statut ∈ 'present'|'absent'|null
// (non renseigne — emargement pas encore fait pour ce tour) — pas d'etat
// "incertain" ici (demande explicite : a ce stade la presence doit deja
// etre tranchee, cf. routes/documents.js).
function genererPresencesTresoriere(res, competition, phases, clubs) {
  const nomFichier = `presences-${competition.nom}`.replace(/[^a-zA-Z0-9]/g, '-').replace(/-+/g, '-') + '.pdf';
  const doc = demarrerDocument(res, nomFichier);
  entete(doc, 'Récapitulatif des présences', `${competition.nom} — ${phases.map((p) => p.nom).join(' puis ')} — toutes catégories (jeunes et adultes)`);
  doc.font('Helvetica').fontSize(8).fillColor('#555')
    .text('P Présent   A Absent   — Non renseigné', { align: 'center' });
  doc.fillColor('black');
  doc.moveDown(0.5);

  const TAILLE = 7.5;
  const HAUTEUR_LIGNE = 11;
  const largeurPageDisponible = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const gouttiere = 18;
  const largeurColonnePage = (largeurPageDisponible - gouttiere) / 2;
  const xColonnesPage = [doc.page.margins.left, doc.page.margins.left + largeurColonnePage + gouttiere];
  const limiteBasPage = doc.page.height - doc.page.margins.bottom;
  const yHautColonnes = doc.y;

  const largeurTour = 24;
  const lNom = largeurColonnePage * 0.28;
  const lPrenom = largeurColonnePage * 0.24;
  const lCategorie = largeurColonnePage - lNom - lPrenom - largeurTour * phases.length;

  // Hauteurs reelles des polices utilisees (pas une estimation a la main,
  // cf. le meme correctif applique a remplirListeEmargement) : evite un nom
  // de club/en-tete orphelin en bas de colonne.
  doc.font('Helvetica-Bold').fontSize(8.5);
  const hauteurNomClub = doc.currentLineHeight();
  doc.font('Helvetica-Bold').fontSize(TAILLE);
  const hauteurEntete = doc.currentLineHeight();
  const HAUTEUR_ENTETE_CLUB = hauteurNomClub + 2 + hauteurEntete + 2;

  let colonnePage = 0;
  let y = yHautColonnes;

  function passerColonneSuivante() {
    if (colonnePage === 0) {
      colonnePage = 1;
      y = yHautColonnes;
    } else {
      doc.addPage();
      colonnePage = 0;
      y = doc.page.margins.top;
    }
  }

  // Lettres plutot que symboles (✓/⚠/✗) : les polices standard de pdfkit
  // (Helvetica, WinAnsiEncoding) ne couvrent pas ces caracteres Unicode et
  // les rendent en glyphes corrompus — constate a l'affichage, corrige ici.
  // L'em-dash (—) fait en revanche partie de WinAnsi, deja utilise sans
  // probleme ailleurs dans l'appli.
  function libelleStatut(s) {
    if (s === 'present') return 'P';
    if (s === 'absent') return 'A';
    return '—';
  }

  function dessinerEnteteColonnes(x, yy) {
    doc.font('Helvetica-Bold').fontSize(TAILLE);
    let xx = x;
    doc.text('Nom', xx, yy, { width: lNom });
    xx += lNom;
    doc.text('Prénom', xx, yy, { width: lPrenom });
    xx += lPrenom;
    doc.text('Catégorie', xx, yy, { width: lCategorie });
    xx += lCategorie;
    let yLigne = yy;
    phases.forEach((p, i) => {
      doc.text(p.nom.replace(/tour/i, '').trim() || `T${i + 1}`, xx, yy, { width: largeurTour, align: 'center' });
      yLigne = doc.y;
      xx += largeurTour;
    });
    doc.moveTo(x, yLigne).lineTo(x + largeurColonnePage, yLigne).strokeColor('#ccc').lineWidth(0.5).stroke();
    doc.strokeColor('black');
    return yLigne + 2;
  }

  function dessinerNomClub(x, yy, groupeClub) {
    const libelleEffectif = ` (${groupeClub.totalAdultes} adulte${groupeClub.totalAdultes > 1 ? 's' : ''} ; ${groupeClub.totalJeunes} jeune${groupeClub.totalJeunes > 1 ? 's' : ''})`;
    doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#1d4ed8')
      .text(groupeClub.club || 'Sans club', x, yy, { width: largeurColonnePage, continued: true });
    doc.font('Helvetica').fillColor('#555').text(libelleEffectif);
    doc.fillColor('black');
    return doc.y + 2;
  }

  clubs.forEach((groupeClub) => {
    if (y + HAUTEUR_ENTETE_CLUB + HAUTEUR_LIGNE > limiteBasPage) passerColonneSuivante();

    let x = xColonnesPage[colonnePage];
    y = dessinerNomClub(x, y, groupeClub);
    y = dessinerEnteteColonnes(x, y);

    groupeClub.lignes.forEach((ligne) => {
      if (y + HAUTEUR_LIGNE > limiteBasPage) {
        passerColonneSuivante();
        x = xColonnesPage[colonnePage];
        y = dessinerNomClub(x, y, groupeClub);
        y = dessinerEnteteColonnes(x, y);
      }

      let xx = x;
      doc.font('Helvetica').fontSize(TAILLE);
      // ellipsis: force une seule ligne quelle que soit la longueur du nom
      // (ex. nom compose long) — la hauteur de ligne est fixe (HAUTEUR_LIGNE),
      // un retour a la ligne sans ce garde-fou ferait deborder sur la ligne
      // suivante (constate a l'affichage avec un nom compose de 17 caracteres).
      doc.text(ligne.nom, xx, y, { width: lNom, height: HAUTEUR_LIGNE, ellipsis: true });
      xx += lNom;
      doc.text(ligne.prenom, xx, y, { width: lPrenom, height: HAUTEUR_LIGNE, ellipsis: true });
      xx += lPrenom;
      doc.text(ligne.categorie_nom, xx, y, { width: lCategorie, height: HAUTEUR_LIGNE, ellipsis: true });
      xx += lCategorie;
      ligne.statuts.forEach((s) => {
        doc.text(libelleStatut(s), xx, y, { width: largeurTour, align: 'center' });
        xx += largeurTour;
      });

      y += HAUTEUR_LIGNE;
    });

    y += 5;
  });

  doc.end();
}

// --- 2. Feuilles de matchs de poule (norme du club, cf. template/feuille_de_match_poules.pdf) --
// Grille dessinee "a la main" (rectangles + texte positionnes) plutot que le
// flux automatique de pdfkit : necessaire pour reproduire fidelement la
// feuille officielle (entete, tableau des joueurs, grille des rencontres
// adaptee 3/4 joueurs avec cases grisees, lignes Victoires/Classement,
// classement final, cadre juge-arbitre).

// Dessine une cellule bordee (rectangle + texte centre verticalement),
// eventuellement remplie d'une couleur de fond.
function cellule(doc, texte, x, y, largeur, hauteur, options = {}) {
  const { gras, fond, align = 'left', taille = 8.5 } = options;
  if (fond) {
    doc.rect(x, y, largeur, hauteur).fill(fond);
  }
  doc.rect(x, y, largeur, hauteur).strokeColor('black').lineWidth(0.75).stroke();
  if (texte !== null && texte !== undefined && texte !== '') {
    doc.fillColor('black').font(gras ? 'Helvetica-Bold' : 'Helvetica').fontSize(taille);
    const hauteurTexte = doc.heightOfString(String(texte), { width: largeur - 6, align });
    doc.text(String(texte), x + 3, y + Math.max(2, (hauteur - hauteurTexte) / 2), { width: largeur - 6, align });
  }
  doc.fillColor('black');
}

// Descripteur complet d'un joueur tel qu'affiche sur la feuille officielle :
// "NOM Prenom Club Classement".
function descripteurJoueur(j) {
  return `${j.nom} ${j.prenom} ${j.club_nom || ''} ${j.classement}`.replace(/\s+/g, ' ').trim();
}

function dateFr(iso) {
  if (!iso) return '';
  const [annee, mois, jour] = iso.split('-');
  if (!annee || !mois || !jour) return iso;
  return `${jour}.${mois}.${annee}`;
}

// Position (1..4) du joueur qui arbitre chaque rencontre d'une poule de 4 —
// UN des deux joueurs qui ne jouent pas ce match precis, mais pas toujours
// le meme des deux (ordre fixe du club), dans le meme ordre que
// ORDRE_RENCONTRES_4 (matchsPoule.js) : [1v4, 2v3, 1v3, 2v4, 1v2, 3v4].
const ARBITRE_RENCONTRES_4 = [2, 1, 4, 3, 4, 1];

// Pour une poule de 3, l'arbitre est mecaniquement le seul joueur qui ne
// joue pas ce match (positions 1+2+3 = 6, donc 6 - posA - posB).
function arbitreRencontre(nombreJoueurs, indexMatch, posA, posB) {
  if (nombreJoueurs === 4) return ARBITRE_RENCONTRES_4[indexMatch] ?? '';
  if (nombreJoueurs === 3) return 6 - posA - posB;
  return '';
}

function remplirFeuillesPoules(doc, tournoi, poules) {
  const xGauche = doc.page.margins.left;
  const largeurPage = doc.page.width - doc.page.margins.left - doc.page.margins.right;

  poules.forEach((poule, indexPoule) => {
    if (indexPoule > 0) doc.addPage();
    const nombreJoueurs = poule.joueurs.length;
    let y = doc.page.margins.top;

    // --- Titre --------------------------------------------------------------
    cellule(doc, null, xGauche, y, largeurPage, 22, { fond: 'black' });
    doc.fillColor('white');
    doc.font('Helvetica-Bold').fontSize(12).text('Individuels FSCF-AGR', xGauche, y + 5, { width: largeurPage, align: 'center' });
    doc.fillColor('black');
    y += 22 + 14;

    // --- Bloc entete (Tour / Poule / Echelon, puis Date / Lieu / Categorie) --
    const largeursEntete = [70, 88, 45, 145, 58, largeurPage - 70 - 88 - 45 - 145 - 58];
    const ligneEntete = (cellules, yLigne) => {
      let x = xGauche;
      cellules.forEach((c, i) => {
        cellule(doc, c.texte, x, yLigne, largeursEntete[i], 22, { gras: c.gras, fond: c.fond, align: c.align || 'left', taille: 9 });
        x += largeursEntete[i];
      });
    };
    ligneEntete(
      [
        { texte: 'Tour n°', gras: true, fond: '#d9d9d9' },
        { texte: tournoi.phase_ordre, align: 'center' },
        { texte: 'Poule', gras: true, fond: '#d9d9d9' },
        { texte: `Poule ${poule.numero}`, align: 'center' },
        { texte: 'Echelon', gras: true, fond: '#d9d9d9' },
        { texte: tournoi.echelon, align: 'center' },
      ],
      y
    );
    y += 22;
    ligneEntete(
      [
        { texte: 'Date', gras: true, fond: '#d9d9d9' },
        { texte: dateFr(tournoi.phase_date), align: 'center' },
        { texte: 'Lieu', gras: true, fond: '#d9d9d9' },
        { texte: tournoi.phase_lieu, align: 'center' },
        { texte: 'Catégorie', gras: true, fond: '#d9d9d9' },
        { texte: tournoi.categorieLabel, align: 'center' },
      ],
      y
    );
    y += 22;
    // Table(s) de jeu de la poule, en entete plutot qu'en colonne dans la
    // grille des rencontres ci-dessous (une seule valeur pour toute la
    // poule, pas besoin de la repeter ligne par ligne).
    ligneEntete(
      [
        { texte: 'Table', gras: true, fond: '#d9d9d9' },
        { texte: poule.tables.length ? poule.tables.join(' et ') : '', align: 'center' },
      ],
      y
    );
    y += 22 + 18;

    // --- Tableau des joueurs de la poule (N° / NOM Prenom, Association, Classement) --
    const largeurNumero = 26;
    cellule(doc, 'N°', xGauche, y, largeurNumero, 18, { gras: true, fond: '#d9d9d9', align: 'center' });
    cellule(doc, 'NOM Prénom, Association, Classement', xGauche + largeurNumero, y, largeurPage - largeurNumero, 18, {
      gras: true,
      fond: '#d9d9d9',
      align: 'center',
    });
    y += 18;
    poule.joueurs.forEach((j) => {
      cellule(doc, j.position, xGauche, y, largeurNumero, 20, { fond: '#d9d9d9', align: 'center' });
      cellule(doc, descripteurJoueur(j), xGauche + largeurNumero, y, largeurPage - largeurNumero, 20, { align: 'center' });
      y += 20;
    });
    y += 18;

    // --- Grille des rencontres (adaptee au nombre de joueurs de la poule) ----
    const positionDuJoueur = new Map(poule.joueurs.map((j) => [j.id, j.position]));
    const joueurParId = new Map(poule.joueurs.map((j) => [j.id, j]));
    const largeurArbitre = 32;
    const largeurPartie = 16; // x2 sous-colonnes
    const largeurJoueur = 138; // x2 sous-colonnes
    const largeurPos = 18;
    const nombreSets = 5;
    const largeurResultats = largeurPage - largeurArbitre - largeurPartie * 2 - largeurJoueur * 2 - largeurPos * nombreJoueurs;
    const largeurSet = largeurResultats / nombreSets;

    let x = xGauche;
    cellule(doc, 'Arb.', x, y, largeurArbitre, 24, { gras: true, fond: '#d9d9d9', align: 'center', taille: 7.5 });
    x += largeurArbitre;
    cellule(doc, 'Parties', x, y, largeurPartie * 2, 24, { gras: true, fond: '#d9d9d9', align: 'center', taille: 7.5 });
    x += largeurPartie * 2;
    cellule(doc, 'Joueurs', x, y, largeurJoueur * 2, 24, { gras: true, fond: '#d9d9d9', align: 'center' });
    x += largeurJoueur * 2;
    cellule(doc, 'Résultats (par set)', x, y, largeurResultats, 24, { gras: true, fond: '#d9d9d9', align: 'center', taille: 7.5 });
    x += largeurResultats;
    for (let p = 1; p <= nombreJoueurs; p += 1) {
      cellule(doc, String(p), x, y, largeurPos, 24, { gras: true, fond: '#d9d9d9', align: 'center' });
      x += largeurPos;
    }
    y += 24;

    const hauteurLigneMatch = 24;
    poule.matchs.forEach((m, indexMatch) => {
      const posA = positionDuJoueur.get(m.joueur1_id);
      const posB = positionDuJoueur.get(m.joueur2_id);
      let xx = xGauche;

      cellule(doc, arbitreRencontre(nombreJoueurs, indexMatch, posA, posB), xx, y, largeurArbitre, hauteurLigneMatch, {
        align: 'center',
        taille: 8,
      });
      xx += largeurArbitre;
      cellule(doc, posA, xx, y, largeurPartie, hauteurLigneMatch, { align: 'center' });
      xx += largeurPartie;
      cellule(doc, posB, xx, y, largeurPartie, hauteurLigneMatch, { align: 'center' });
      xx += largeurPartie;
      cellule(doc, descripteurJoueur(joueurParId.get(m.joueur1_id)), xx, y, largeurJoueur, hauteurLigneMatch, { taille: 8 });
      xx += largeurJoueur;
      cellule(doc, descripteurJoueur(joueurParId.get(m.joueur2_id)), xx, y, largeurJoueur, hauteurLigneMatch, { taille: 8 });
      xx += largeurJoueur;
      for (let s = 0; s < nombreSets; s += 1) {
        cellule(doc, '', xx, y, largeurSet, hauteurLigneMatch);
        xx += largeurSet;
      }

      for (let p = 1; p <= nombreJoueurs; p += 1) {
        const concerne = p === posA || p === posB;
        cellule(doc, '', xx, y, largeurPos, hauteurLigneMatch, { fond: concerne ? null : '#d9d9d9' });
        xx += largeurPos;
      }
      y += hauteurLigneMatch;
    });

    // --- Total Victoires / Classement (a completer par le juge-arbitre) -----
    const largeurLabelBas = largeurArbitre + largeurPartie * 2 + largeurJoueur * 2 + largeurResultats;
    ['Total Victoires', 'Classement'].forEach((libelle) => {
      cellule(doc, libelle, xGauche, y, largeurLabelBas, 20, { gras: true, fond: '#d9d9d9', align: 'center', taille: 8 });
      let xp = xGauche + largeurLabelBas;
      for (let p = 1; p <= nombreJoueurs; p += 1) {
        cellule(doc, '', xp, y, largeurPos, 20);
        xp += largeurPos;
      }
      y += 20;
    });
    y += 20;

    // --- Classement final (a completer) + cadre juge-arbitre ----------------
    const largeurClassementFinal = 220;
    cellule(doc, null, xGauche, y, largeurClassementFinal, 16, { fond: 'black' });
    doc.fillColor('white').font('Helvetica-Bold').fontSize(9).text('Classement Final', xGauche, y + 3.5, { width: largeurClassementFinal, align: 'center' });
    doc.fillColor('black');
    let yClassement = y + 16;
    cellule(doc, 'N°', xGauche, yClassement, 26, 16, { gras: true, fond: '#d9d9d9', align: 'center', taille: 8 });
    cellule(doc, 'Nom Prénom', xGauche + 26, yClassement, largeurClassementFinal - 26, 16, { gras: true, fond: '#d9d9d9', align: 'center', taille: 8 });
    yClassement += 16;
    for (let p = 1; p <= nombreJoueurs; p += 1) {
      cellule(doc, p, xGauche, yClassement, 26, 16, { align: 'center' });
      cellule(doc, '', xGauche + 26, yClassement, largeurClassementFinal - 26, 16);
      yClassement += 16;
    }

    const xJugeArbitre = xGauche + largeurPage - 220;
    const yJugeArbitre = y;
    cellule(doc, 'NOM et Prénom du Juge-Arbitre', xJugeArbitre, yJugeArbitre, 220, 16, { gras: true, fond: '#d9d9d9', align: 'center', taille: 8 });
    cellule(doc, '', xJugeArbitre, yJugeArbitre + 16, 220, 24);
    cellule(doc, 'Signature', xJugeArbitre, yJugeArbitre + 40, 220, 16, { gras: true, fond: '#d9d9d9', align: 'center', taille: 8 });
    cellule(doc, '', xJugeArbitre, yJugeArbitre + 56, 220, 40);
  });
}

function genererFeuillesPoules(res, tournoi, poules) {
  const doc = demarrerDocument(res, nomFichierDocument('feuilles-poules', tournoi));
  remplirFeuillesPoules(doc, tournoi, poules);
  doc.end();
}

// --- 2bis. Feuilles de match individuelles du tableau final (norme du club, --
// cf. template/feuille_de_match_tableaux.pdf) — 4 fiches par page A4 (grille
// 2x2, traits pointillés pour découper), jamais moins : raison écologique/
// économique explicite de l'organisateur, imposée côté selection (cf.
// routes/tableaux.js, qui refuse tout multiple non exact de 4 avant d'appeler
// cette fonction — ELLE ne revérifie pas ce nombre, elle fait juste 4 par
// page quel que soit le total reçu).

// Repartit 2 champs "label + valeur" sur une largeur donnee, a poids egal par
// defaut (utilise pour Tour/Table, Categorie/Echelon, Arbitre/Heure).
function ligneChamps(doc, x, y, largeurTotale, paires, hauteur = 15, taille = 7.5) {
  const totalPoids = paires.reduce((s, p) => s + (p.poidsLabel || 1) + (p.poidsValeur || 1.4), 0);
  let xx = x;
  paires.forEach((p) => {
    const wLabel = (largeurTotale * (p.poidsLabel || 1)) / totalPoids;
    const wValeur = (largeurTotale * (p.poidsValeur || 1.4)) / totalPoids;
    cellule(doc, p.label, xx, y, wLabel, hauteur, { gras: true, fond: '#d9d9d9', taille, align: 'center' });
    xx += wLabel;
    cellule(doc, p.valeur, xx, y, wValeur, hauteur, { align: 'center', taille });
    xx += wValeur;
  });
}

// "NOM Prenom Club Classement" a partir des champs joueurN_* de
// listerMatchsImprimablesTournoi (forme differente de descripteurJoueur, qui
// attend un objet joueur direct plutot que des champs prefixes joueur1_/joueur2_).
function descripteurJoueurTableau(m, n) {
  const nom = n === 1 ? m.joueur1_nom : m.joueur2_nom;
  const prenom = n === 1 ? m.joueur1_prenom : m.joueur2_prenom;
  const club = n === 1 ? m.joueur1_club : m.joueur2_club;
  const classement = n === 1 ? m.joueur1_classement : m.joueur2_classement;
  return `${nom} ${prenom} ${club || ''} ${classement}`.replace(/\s+/g, ' ').trim();
}

// Libelle de tour ABREGE pour les fiches de match imprimees (place limitee
// sur un quart de page) — fraction systematique ("1/8", "1/32"...) plutot
// que le nom en toutes lettres utilise partout ailleurs dans l'appli
// (ecran salle, PDF tableaux...), demande explicite de l'organisateur.
// Pas de fraction "1/1" pour la finale (n'aurait pas de sens) : "FINALE".
function libelleTourAbrege(numero, totalToursElimination) {
  const restant = totalToursElimination - numero;
  return restant === 0 ? 'FINALE' : `1/${2 ** restant}`;
}

// Dessine une fiche complete dans le rectangle (x, y, largeur, hauteur) fourni
// — jamais de flux automatique pdfkit ici, tout est positionne a la main pour
// tenir dans un quart de page tout en restant fidele au format officiel.
// m === null -> fiche VIERGE (aucun match connu a l'avance, cf.
// genererFeuillesMatchsTableau) : seuls Catégorie/Echelon restent prérempli
// (constants pour tout le lot imprimé) — Tour/Table/Arbitre/joueurs sont
// laissés vides pour une saisie manuelle par l'arbitre, le moment venu.
function dessinerFicheMatchTableau(doc, x, y, largeur, hauteur, tournoi, m, libelleTour, libelleBracket) {
  doc.rect(x, y, largeur, hauteur).strokeColor('#888').lineWidth(1).stroke();
  const xi = x + 10;
  const li = largeur - 20;
  let yy = y + 12;

  cellule(doc, null, xi, yy, li, 19, { fond: 'black' });
  doc.fillColor('white').font('Helvetica-Bold').fontSize(10).text('Individuels FSCF-AGR', xi, yy + 5, { width: li, align: 'center' });
  doc.fillColor('black');
  yy += 19 + 8;

  ligneChamps(doc, xi, yy, li, [
    { label: 'Tour', valeur: m ? `${libelleTour} ${libelleBracket}`.trim() : '', poidsLabel: 0.7, poidsValeur: 2.2 },
    { label: 'Table', valeur: m ? m.numero_table || '' : '', poidsLabel: 0.7, poidsValeur: 0.8 },
  ], 19, 9);
  yy += 19;
  ligneChamps(doc, xi, yy, li, [
    { label: 'Catégorie', valeur: tournoi.categorieLabel, poidsLabel: 1.15 },
    { label: 'Echelon', valeur: tournoi.echelon, poidsLabel: 0.9 },
  ], 19, 8);
  yy += 19;
  ligneChamps(doc, xi, yy, li, [{ label: 'Arbitre', valeur: '', poidsLabel: 0.6, poidsValeur: 3 }], 20, 9);
  yy += 20 + 10;

  // --- Grille joueurs / manches --------------------------------------------
  // Plus de largeur au joueur qu'aux manches (celles-ci n'ont besoin que
  // d'assez de place pour un score ecrit a la main) : un "NOM Prenom Club
  // Classement" complet tient rarement sur une seule ligne a cette echelle,
  // hauteurJoueur est donc dimensionnee pour absorber un retour a la ligne
  // sans deborder de la cellule.
  const largeurManches = li * 0.36;
  const largeurJoueur = li - largeurManches;
  const largeurManche = largeurManches / 5;
  const hauteurJoueur = 34;

  cellule(doc, 'Joueur', xi, yy, largeurJoueur, 16, { gras: true, fond: '#f5c98b', align: 'center', taille: 8 });
  for (let s = 1; s <= 5; s += 1) {
    cellule(doc, String(s), xi + largeurJoueur + (s - 1) * largeurManche, yy, largeurManche, 16, {
      gras: true, fond: '#f5c98b', align: 'center', taille: 8,
    });
  }
  yy += 16;

  cellule(doc, m ? descripteurJoueurTableau(m, 1) : '', xi, yy, largeurJoueur, hauteurJoueur, { taille: 8.5 });
  for (let s = 0; s < 5; s += 1) cellule(doc, '', xi + largeurJoueur + s * largeurManche, yy, largeurManche, hauteurJoueur);
  yy += hauteurJoueur;

  cellule(doc, 'contre', xi, yy, li, 14, { fond: '#f5c98b', align: 'center', taille: 8 });
  yy += 14;

  cellule(doc, m ? descripteurJoueurTableau(m, 2) : '', xi, yy, largeurJoueur, hauteurJoueur, { taille: 8.5 });
  for (let s = 0; s < 5; s += 1) cellule(doc, '', xi + largeurJoueur + s * largeurManche, yy, largeurManche, hauteurJoueur);
  yy += hauteurJoueur + 10;

  // --- Cartons (compact, 1 ligne par joueur) -------------------------------
  const largeurCartonsLabel = li - li * 0.4;
  const largeurCarton = (li * 0.4) / 3;
  cellule(doc, 'Cartons', xi, yy, largeurCartonsLabel, 14, { gras: true, fond: '#d9d9d9', taille: 8 });
  ['J', 'J+R1', 'J+R2'].forEach((c, i) => cellule(doc, c, xi + largeurCartonsLabel + i * largeurCarton, yy, largeurCarton, 14, { gras: true, fond: '#d9d9d9', align: 'center', taille: 7 }));
  yy += 14;
  [1, 2].forEach(() => {
    cellule(doc, '', xi, yy, largeurCartonsLabel, 16);
    for (let i = 0; i < 3; i += 1) cellule(doc, '', xi + largeurCartonsLabel + i * largeurCarton, yy, largeurCarton, 16);
    yy += 16;
  });
  yy += 10;

  doc.font('Helvetica').fontSize(8).fillColor('black').text('Signature de l\'Arbitre :', xi, yy, { width: li });
}

// matchs : issus de matchsTableauDb.listerMatchsImprimablesTournoi, filtres
// et selectionnes cote route (routes/tableaux.js) — n'importe quel nombre
// (plus de contrainte de multiple de 4, cf. routes/tableaux.js). tournoi
// doit porter echelon + categorieLabel (memes conventions que
// genererFeuillesPoules). Une feuille A4 contient toujours 4 fiches : si le
// nombre selectionne n'est pas un multiple de 4, les emplacements restants
// de la derniere feuille sont completes par des fiches VIERGES (cf.
// dessinerFicheMatchTableau, m === null) — jamais une feuille a moitie
// coupee, et les vierges serviront pour un match determine plus tard.
// minimumFiches : permet d'imprimer un lot de fiches ENTIEREMENT vierges
// (ex. 4, une feuille complete) sans aucun match selectionne — cf. le
// bouton dedie sur la page de selection.
function genererFeuillesMatchsTableau(res, tournoi, matchs, minimumFiches = 0) {
  const doc = demarrerDocument(res, nomFichierDocument('feuilles-matchs-tableau', tournoi));
  const xGauche = doc.page.margins.left;
  const yHaut = doc.page.margins.top;
  const largeurPage = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  // Marge de securite supplementaire en bas de grille : sans elle, le cadre
  // des 2 fiches du bas se retrouve exactement sur la marge bas configuree
  // (zero espace de tolerance) et se fait tronquer a l'impression sur les
  // imprimantes dont la zone non imprimable reelle depasse cette marge. Les
  // fiches ont largement la place necessaire (contenu bien plus compact que
  // la hauteur disponible), cette reduction ne coupe donc rien.
  const MARGE_SECURITE_IMPRESSION = 14;
  const hauteurPage = doc.page.height - doc.page.margins.top - doc.page.margins.bottom - MARGE_SECURITE_IMPRESSION;
  const gouttiere = 12;
  const largeurFiche = (largeurPage - gouttiere) / 2;
  const hauteurFiche = (hauteurPage - gouttiere) / 2;
  const totalToursElimination = (m) => Math.log2(m.taille);

  const totalFiches = Math.max(minimumFiches, Math.ceil(matchs.length / 4) * 4);
  for (let index = 0; index < totalFiches; index += 1) {
    const m = matchs[index] || null;
    const dansPage = index % 4;
    if (dansPage === 0 && index > 0) doc.addPage();
    if (dansPage === 0) {
      // Traits pointilles de decoupe, dessines une seule fois par page.
      doc.dash(3, { space: 2 }).strokeColor('#bbb').lineWidth(0.75);
      doc.moveTo(xGauche + largeurFiche + gouttiere / 2, yHaut).lineTo(xGauche + largeurFiche + gouttiere / 2, yHaut + hauteurPage).stroke();
      doc.moveTo(xGauche, yHaut + hauteurFiche + gouttiere / 2).lineTo(xGauche + largeurPage, yHaut + hauteurFiche + gouttiere / 2).stroke();
      doc.undash().strokeColor('black');
    }
    const colonne = dansPage % 2;
    const ligne = Math.floor(dansPage / 2);
    const x = xGauche + colonne * (largeurFiche + gouttiere);
    const y = yHaut + ligne * (hauteurFiche + gouttiere);
    const libelleBracket = m ? (m.type_bracket === 'haut' ? 'HAUT' : 'BAS') : '';
    const libelleTour = m ? libelleTourAbrege(m.tour, totalToursElimination(m)) : '';
    dessinerFicheMatchTableau(doc, x, y, largeurFiche, hauteurFiche, tournoi, m, libelleTour, libelleBracket);
  }

  doc.end();
}

// --- Résultats des poules (classement déjà saisi dans l'appli) --------------
// Distinct de genererFeuillesPoules (feuille de match VIERGE, format officiel
// federal a completer a la main pendant le tournoi) : ici, un recapitulatif
// COMPACT du classement deja saisi (1er/2e/3e/4e), plusieurs poules par page
// — pense pour etre affiche/imprime une fois les poules terminees, pas pour
// suivre les matchs en cours.
function remplirResultatsPoulesPdf(doc, tournoi, poules) {
  entete(doc, 'Résultats des poules', `${tournoi.competition_nom} — ${tournoi.phase_nom} — ${tournoi.categorie_nom}`);

  poules.forEach((poule) => {
    // Garde le titre de la poule sur la meme page qu'au moins sa 1ere ligne.
    if (doc.y > doc.page.height - doc.page.margins.bottom - 90) doc.addPage();

    const libelleTables = poule.tables && poule.tables.length ? ` — Table ${poule.tables.map((a) => a.numero_table).join(' et ')}` : '';
    doc.font('Helvetica-Bold').fontSize(12).text(`Poule ${poule.numero}${libelleTables}`);
    doc.moveDown(0.3);

    const lignes = poule.classement.map((c) => ({
      rang: c.rang,
      joueur: `${c.joueur.nom} ${c.joueur.prenom}${c.joueur.absent ? ' (absent)' : ''}`,
      classement: c.joueur.classement,
      club: c.joueur.club_nom || '',
    }));
    tableauSimple(
      doc,
      [
        { titre: 'Rang', champ: 'rang', largeur: 40 },
        { titre: 'Joueur', champ: 'joueur', largeur: 220 },
        { titre: 'Classement', champ: 'classement', largeur: 70 },
        { titre: 'Club', champ: 'club', largeur: 120 },
      ],
      lignes
    );
    doc.moveDown(0.7);
  });
}

function genererResultatsPoulesPdf(res, tournoi, poules) {
  const doc = demarrerDocument(res, nomFichierDocument('resultats-poules', tournoi));
  remplirResultatsPoulesPdf(doc, tournoi, poules);
  doc.end();
}

// Au-dela des quarts, le nom usuel est la fraction du nombre de matchs de ce
// tour (8 matchs = 1/8, 16 matchs = 1/16, ...) plutot qu'un numero de tour
// brut qui ne dit rien de la position dans le tableau. Nombre de matchs de ce
// tour = 2^restant (ex. restant=3 -> 8 matchs -> "1/8", cf. Finale/Demi/Quart
// qui sont les cas restant=0/1/2 de cette meme progression). Le tour 0
// (avant-tour, s'il existe) suit exactement la meme progression : restant =
// totalToursElimination (aucun tour retranche), ce qui donne bien "1/32"
// avant un 1er tour "1/16", "1/16" avant un 1er tour "1/8", etc. — jamais de
// cas Finale/Demi/Quart en pratique a ce niveau (un avant-tour n'existe que
// pour un tableau d'au moins 8 places, cf. placementQualifiesReference).
function nomTour(numero, totalToursElimination) {
  const restant = totalToursElimination - numero;
  if (restant === 0) return 'Finale';
  if (restant === 1) return 'Demi-finales';
  if (restant === 2) return 'Quarts de finale';
  if (restant === 3) return 'Huitièmes de finale';
  return `1/${2 ** restant}`;
}

// Case d'un match dans l'arborescence dessinee : 2 lignes joueur (nom du
// vainqueur en gras plutot qu'un marqueur textuel), separees par un filet.
function dessinerCaseMatch(doc, x, yCentre, largeur, hauteur, m) {
  const y = yCentre - hauteur / 2;
  doc.rect(x, y, largeur, hauteur).strokeColor('#aaa').lineWidth(0.75).stroke();
  doc.moveTo(x, yCentre).lineTo(x + largeur, yCentre).strokeColor('#ddd').stroke();

  [1, 2].forEach((n) => {
    const joueurId = n === 1 ? m.joueur1_id : m.joueur2_id;
    const autreId = n === 1 ? m.joueur2_id : m.joueur1_id;
    const classementJoueur = n === 1 ? m.joueur1_classement : m.joueur2_classement;
    const nom = joueurId
      ? `${n === 1 ? m.joueur1_nom : m.joueur2_nom} ${n === 1 ? m.joueur1_prenom : m.joueur2_prenom} (${classementJoueur})`
      : autreId || m.sansJoueur
        ? '—'
        : 'En attente';
    const estGagnant = Boolean(m.vainqueur_id && m.vainqueur_id === joueurId);
    doc
      .font(estGagnant ? 'Helvetica-Bold' : 'Helvetica')
      .fontSize(7.5)
      .fillColor('black')
      .text(nom, x + 3, y + (n === 1 ? 2 : hauteur / 2 + 2), { width: largeur - 6, height: hauteur / 2 - 3, ellipsis: true });
  });
}

// Connecteur "en U" classique entre deux cases d'un tour et la case du tour
// suivant qu'elles alimentent (branche coudee, comme un vrai bracket imprime).
function dessinerConnecteur(doc, xGauche, yA, yB, xDroite) {
  const xMid = (xGauche + xDroite) / 2;
  doc.strokeColor('#aaa').lineWidth(0.75);
  doc.moveTo(xGauche, yA).lineTo(xMid, yA).stroke();
  doc.moveTo(xGauche, yB).lineTo(xMid, yB).stroke();
  doc.moveTo(xMid, yA).lineTo(xMid, yB).stroke();
  doc.moveTo(xMid, (yA + yB) / 2).lineTo(xDroite, (yA + yB) / 2).stroke();
}

// Dessine l'arborescence complete d'un tableau (Haut ou Bas) sur une page
// dediee au format paysage (plus de place en largeur pour les colonnes de
// tours, et en hauteur pour un 1er tour a 16 matchs) — demande explicite :
// une vue "en arbre" du tableau, en plus de la liste textuelle.
function dessinerArborescence(doc, titre, tours) {
  const tourAvant = tours.find((t) => t.numero === 0);
  const toursElimination = tours.filter((t) => t.numero >= 1).sort((a, b) => a.numero - b.numero);
  if (!toursElimination.length) return;

  doc.addPage({ size: 'A4', layout: 'landscape', margin: 30 });
  doc.font('Helvetica-Bold').fontSize(13).fillColor('#1d4ed8').text(titre);
  doc.fillColor('black');
  doc.moveDown(0.3);

  const margeGauche = doc.page.margins.left;
  const largeurDispo = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const yDepart = doc.y + 4;
  const hauteurDispo = doc.page.height - doc.page.margins.bottom - yDepart;

  const hauteurCase = 24;
  const decalageAvantTour = tourAvant ? 1 : 0;
  const nbColonnes = toursElimination.length + decalageAvantTour;
  const largeurColonne = largeurDispo / nbColonnes;
  const largeurCase = Math.min(largeurColonne - 16, 130);

  const tour1 = toursElimination[0];
  const nbMatchsTour1 = tour1.matchs.length;
  const espacement = hauteurDispo / nbMatchsTour1;

  // Positions verticales (centre de case) du 1er tour, reparties
  // uniformement — conservees a part pour pouvoir aligner l'avant-tour
  // dessus une fois les tours suivants traites.
  const positionsTour1 = new Map();
  tour1.matchs
    .slice()
    .sort((a, b) => a.position_dans_tour - b.position_dans_tour)
    .forEach((m, i) => {
      positionsTour1.set(m.position_dans_tour, yDepart + espacement * i + espacement / 2);
    });

  let positionsCourantes = positionsTour1;
  toursElimination.forEach((tour, indexTour) => {
    const x = margeGauche + largeurColonne * (indexTour + decalageAvantTour);
    const positionsSuivantes = new Map();
    tour.matchs
      .slice()
      .sort((a, b) => a.position_dans_tour - b.position_dans_tour)
      .forEach((m) => {
        let yCentre;
        if (indexTour === 0) {
          yCentre = positionsCourantes.get(m.position_dans_tour);
        } else {
          const yA = positionsCourantes.get(2 * m.position_dans_tour - 1);
          const yB = positionsCourantes.get(2 * m.position_dans_tour);
          yCentre = (yA + yB) / 2;
          dessinerConnecteur(doc, x - (largeurColonne - largeurCase), yA, yB, x);
        }
        dessinerCaseMatch(doc, x, yCentre, largeurCase, hauteurCase, m);
        positionsSuivantes.set(m.position_dans_tour, yCentre);
      });
    positionsCourantes = positionsSuivantes;
  });

  // Avant-tour : une case par match preliminaire, alignee verticalement sur
  // la case du 1er tour qu'elle alimente (slot_cible), avec une ligne de
  // connexion — les matchs du 1er tour sans avant-tour n'ont simplement
  // aucune case en face.
  if (tourAvant) {
    const xAT = margeGauche;
    const xTour1 = margeGauche + largeurColonne * decalageAvantTour;
    tourAvant.matchs.forEach((mAT) => {
      const m1 = tour1.matchs.find((m) => m.slot_a === mAT.slot_cible || m.slot_b === mAT.slot_cible);
      if (!m1) return;
      const yCentre = positionsTour1.get(m1.position_dans_tour);
      dessinerConnecteur(doc, xAT + largeurCase, yCentre, yCentre, xTour1);
      dessinerCaseMatch(doc, xAT, yCentre, largeurCase, hauteurCase, mAT);
    });
  }

  // Libelles des tours en tete de colonne.
  const totalToursElimination = toursElimination.length;
  doc.font('Helvetica-Bold').fontSize(8).fillColor('#555');
  if (tourAvant) doc.text(nomTour(0, totalToursElimination), margeGauche, yDepart - 12, { width: largeurCase, align: 'center' });
  toursElimination.forEach((tour, indexTour) => {
    const x = margeGauche + largeurColonne * (indexTour + decalageAvantTour);
    doc.text(nomTour(tour.numero, totalToursElimination), x, yDepart - 12, { width: largeurCase, align: 'center' });
  });
  doc.fillColor('black');
}

// --- 3. Tableaux finaux Haut/Bas (liste par tour + arborescence, imprimable) --
// haut/bas sont chacun optionnels : permet d'imprimer les deux tableaux
// separement (cf. routes/documents.js) ou ensemble (page separee pour
// chacun) selon ce qui est fourni. Chaque tableau fourni produit : 1) la
// liste textuelle par tour (facile a lire/annoter match par match), avec
// l'entete general en tete de la toute premiere page ; 2) l'arbre complet
// (vue d'ensemble) sur sa propre page paysage. Liste avant arbre et entete
// fusionnee dans la 1ere page (plutot qu'une page de garde separee) : 2
// pages par tableau au lieu de 3 — moins de papier a l'impression.
function remplirTableauxPdf(doc, tournoi, { haut, bas }) {
  let enteteGeneraleEcrite = false;

  function ecrireBracket(titre, tours) {
    if (!enteteGeneraleEcrite) {
      entete(doc, 'Tableaux finaux', `${tournoi.competition_nom} — ${tournoi.phase_nom} — ${tournoi.categorie_nom}`);
      enteteGeneraleEcrite = true;
    } else {
      doc.addPage();
    }

    doc.font('Helvetica-Bold').fontSize(13).fillColor('#1d4ed8').text(titre);
    doc.fillColor('black');
    doc.moveDown(0.4);

    // --- Liste des rencontres sur 2 colonnes : en une seule colonne, les
    // lignes "Joueur vs Joueur" (courtes) laissaient toute la moitie droite
    // de la page vide. On remplit la hauteur disponible d'une colonne avant
    // de passer a la suivante (puis une nouvelle page si la 2e colonne est
    // pleine aussi), comme un programme de tournoi imprime.
    const largeurPageDisponible = doc.page.width - doc.page.margins.left - doc.page.margins.right;
    const gouttiere = 24;
    const largeurColonne = (largeurPageDisponible - gouttiere) / 2;
    const xColonnes = [doc.page.margins.left, doc.page.margins.left + largeurColonne + gouttiere];
    const yHautColonnes = doc.y;
    const yLimite = doc.page.height - doc.page.margins.bottom;
    let colonne = 0;

    function passerColonneSuivante() {
      if (colonne === 0) {
        colonne = 1;
        doc.y = yHautColonnes;
      } else {
        doc.addPage();
        colonne = 0;
        doc.y = doc.page.margins.top;
      }
    }

    const totalToursElimination = tours.filter((t) => t.numero >= 1).length;
    tours.forEach((tour) => {
      doc.font('Helvetica-Bold').fontSize(11);
      // Garde le titre du tour avec au moins sa 1ere rencontre dans la meme
      // colonne (pas de titre orphelin en bas de colonne).
      if (doc.y + doc.currentLineHeight(true) * 3.5 > yLimite) passerColonneSuivante();
      doc.text(nomTour(tour.numero, totalToursElimination), xColonnes[colonne], doc.y, { width: largeurColonne });
      doc.moveDown(0.2);

      doc.font('Helvetica').fontSize(10.5);
      tour.matchs.forEach((m) => {
        if (doc.y + doc.currentLineHeight(true) > yLimite) passerColonneSuivante();
        const estGagnant = (id) => Boolean(m.vainqueur_id && m.vainqueur_id === id);
        const nom1 = m.joueur1_id ? `${m.joueur1_nom} ${m.joueur1_prenom} (${m.joueur1_classement})` : m.sansJoueur ? '—' : 'En attente';
        const nom2 = m.joueur2_id ? `${m.joueur2_nom} ${m.joueur2_prenom} (${m.joueur2_classement})` : m.sansJoueur ? '—' : 'En attente';
        doc.font(estGagnant(m.joueur1_id) ? 'Helvetica-Bold' : 'Helvetica')
          .text(nom1, xColonnes[colonne], doc.y, { width: largeurColonne, continued: true });
        doc.font('Helvetica').text('  vs  ', { continued: true });
        doc.font(estGagnant(m.joueur2_id) ? 'Helvetica-Bold' : 'Helvetica').text(nom2);
        doc.moveDown(0.3);
      });
      doc.moveDown(0.5);
    });
  }

  function ecrireTableauComplet(titre, tours) {
    ecrireBracket(titre, tours);
    // dessinerArborescence demarre elle-meme une nouvelle page (paysage).
    dessinerArborescence(doc, `${titre} — arborescence`, tours);
  }

  if (haut) ecrireTableauComplet('Tableau Haut (1ers / 2èmes)', haut);
  if (bas) ecrireTableauComplet('Tableau Bas (3èmes / 4èmes)', bas);
}

function genererTableauxPdf(res, tournoi, { haut, bas }) {
  const doc = demarrerDocument(res, nomFichierDocument('tableaux', tournoi));
  remplirTableauxPdf(doc, tournoi, { haut, bas });
  doc.end();
}

// --- 4. Classement (masculin / feminin uniquement, pas de general) -----------
// Chaque sexe a son propre bareme de points (100 au 1er homme ET a la 1ere
// femme, 99 aux 2emes, etc.) — cf. pointsService.calculerClassementTournoi.
// Remplit un document PDF deja cree (doc) avec le contenu du classement —
// separee de genererClassementPdf pour etre reutilisable que la destination
// soit une reponse HTTP (telechargement depuis /documents) ou un fichier sur
// disque (export groupe vers le dossier de restitution, cf.
// genererClassementPdfVersFichier ci-dessous).
function remplirClassementPdf(doc, tournoi, classementHommes, classementFemmes, classementCumuleHommes, classementCumuleFemmes) {
  entete(doc, 'Classement', `${tournoi.competition_nom} — ${tournoi.phase_nom} — ${tournoi.categorie_nom}`);

  function ecrireListe(titre, liste, estFeminin) {
    const lignes = liste.map((c) => ({
      rang: c.rang !== null ? c.rang : '—',
      joueur: `${c.joueur.nom} ${c.joueur.prenom}${!c.present ? ' (absent)' : ''}`,
      // Classement feminin : affiche ici le classement ajuste (+15, plafonne
      // a 95), a la demande explicite de l'utilisateur pour ce document —
      // derogation au principe general (PDF = classement saisi, cf.
      // categorieService.calculerClassementAjuste et son usage pour la
      // categorie/le tirage).
      classement: estFeminin ? categorieService.calculerClassementAjuste('F', c.joueur.classement) : c.joueur.classement,
      club: c.joueur.club_nom || '',
      points: c.points,
    }));
    doc.font('Helvetica-Bold').fontSize(12).text(titre);
    doc.moveDown(0.3);
    tableauSimple(
      doc,
      [
        { titre: 'Rang', champ: 'rang', largeur: 40 },
        { titre: 'Joueur', champ: 'joueur', largeur: 180 },
        { titre: 'Classement', champ: 'classement', largeur: 65 },
        { titre: 'Club', champ: 'club', largeur: 130 },
        { titre: 'Points', champ: 'points', largeur: 50 },
      ],
      lignes
    );
    doc.moveDown(0.6);
  }

  ecrireListe('Classement masculin', classementHommes, false);
  // Page separee pour le classement feminin (affichage/impression
  // independants l'un de l'autre, ex. sur des panneaux distincts).
  doc.addPage();
  ecrireListe('Classement féminin', classementFemmes, true);

  if (classementCumuleHommes && classementCumuleFemmes) {
    // Nouvelle page seulement si la suite ne tient vraiment plus (entete +
    // au moins une ligne) — pas systematiquement, pour limiter le nombre de
    // pages a l'impression.
    if (doc.y > doc.page.height - doc.page.margins.bottom - 90) doc.addPage();
    doc.font('Helvetica-Bold').fontSize(13).fillColor('#1d4ed8').text('Classement cumulé — 1er + 2nd tour');
    doc.fillColor('black');
    doc.moveDown(0.4);

    function ecrireListeCumule(titre, liste, estFeminin) {
      const lignes = liste.map((c) => ({
        rang: c.rang,
        joueur: `${c.joueur.nom} ${c.joueur.prenom}`,
        classement: estFeminin ? categorieService.calculerClassementAjuste('F', c.joueur.classement) : c.joueur.classement,
        club: c.joueur.club_nom || '',
        detail: c.details.map((d) => `${d.phaseNom}: ${d.points}`).join(' + '),
        total: c.total,
      }));
      doc.font('Helvetica-Bold').fontSize(12).text(titre);
      doc.moveDown(0.3);
      tableauSimple(
        doc,
        [
          { titre: 'Rang', champ: 'rang', largeur: 35 },
          { titre: 'Joueur', champ: 'joueur', largeur: 120 },
          { titre: 'Classement', champ: 'classement', largeur: 60 },
          { titre: 'Club', champ: 'club', largeur: 95 },
          { titre: 'Détail', champ: 'detail', largeur: 145 },
          { titre: 'Total', champ: 'total', largeur: 45 },
        ],
        lignes
      );
      doc.moveDown(0.6);
    }

    ecrireListeCumule('Masculin', classementCumuleHommes, false);
    ecrireListeCumule('Féminin', classementCumuleFemmes, true);
  }
}

function genererClassementPdf(res, tournoi, classementHommes, classementFemmes, classementCumuleHommes, classementCumuleFemmes) {
  const doc = demarrerDocument(res, nomFichierDocument('classement', tournoi));
  remplirClassementPdf(doc, tournoi, classementHommes, classementFemmes, classementCumuleHommes, classementCumuleFemmes);
  doc.end();
}

// PDF minimal reutilise a la place d'un classement (officiel ou general)
// tant que la categorie n'est pas ENTIEREMENT terminee (cf. routes/documents.js,
// arbreTableauService.categorieEntierementTerminee) — un classement "final"
// telechargeable n'a de sens qu'une fois le tableau final entierement joue
// (Haut ET Bas) ; avant ca, montrer un classement partiel serait trompeur.
function genererMessageCategorieNonTerminee(res, tournoi, slugFichier, titre) {
  const doc = demarrerDocument(res, nomFichierDocument(slugFichier, tournoi));
  entete(doc, titre, `${tournoi.competition_nom} — ${tournoi.phase_nom} — ${tournoi.categorie_nom}`);
  doc.font('Helvetica').fontSize(11).fillColor('black').text("Ce tournoi n'est pas encore terminé : ce classement sera disponible une fois le tableau final complet.");
  doc.end();
}

// --- 4bis. Classement général (tous sexes confondus) -------------------------
// Vue purement informative en plus des classements officiels masculin/
// féminin (jamais persistée, cf. pointsService.calculerClassementGeneralTournoi)
// — demande explicite de l'organisateur pour voir le classement d'une
// catégorie sans distinction de sexe.
function genererClassementGeneralPdf(res, tournoi, classementGeneral) {
  const doc = demarrerDocument(res, nomFichierDocument('classement-general', tournoi));
  entete(doc, 'Classement général', `${tournoi.competition_nom} — ${tournoi.phase_nom} — ${tournoi.categorie_nom}`);

  const lignes = classementGeneral.map((c) => ({
    rang: c.rang !== null ? c.rang : '—',
    joueur: `${c.joueur.nom} ${c.joueur.prenom}${!c.present ? ' (absent)' : ''}`,
    sexe: c.joueur.sexe === 'F' ? 'F' : 'H',
    classement: c.joueur.classement,
    club: c.joueur.club_nom || '',
    points: c.points,
  }));
  tableauSimple(
    doc,
    [
      { titre: 'Rang', champ: 'rang', largeur: 35 },
      { titre: 'Joueur', champ: 'joueur', largeur: 155 },
      { titre: 'Sexe', champ: 'sexe', largeur: 35 },
      { titre: 'Classement', champ: 'classement', largeur: 65 },
      { titre: 'Club', champ: 'club', largeur: 125 },
      { titre: 'Points', champ: 'points', largeur: 45 },
    ],
    lignes
  );
  doc.end();
}

// Variante fichier (pas de reponse HTTP) — utilisee par l'export groupe des
// classements vers le dossier de restitution (cf. routes/documents.js,
// POST /export-tout). L'ecriture sur disque etant asynchrone, on attend la
// fin effective du flux avant de resoudre, pour que l'appelant sache que le
// fichier est bien complet avant de passer a la categorie suivante.
function genererClassementPdfVersFichier(cheminFichier, tournoi, classementHommes, classementFemmes, classementCumuleHommes, classementCumuleFemmes) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40 });
    const flux = fs.createWriteStream(cheminFichier);
    flux.on('finish', resolve);
    flux.on('error', reject);
    doc.pipe(flux);
    remplirClassementPdf(doc, tournoi, classementHommes, classementFemmes, classementCumuleHommes, classementCumuleFemmes);
    doc.end();
  });
}

// Meme principe que genererClassementPdfVersFichier ci-dessus, factorise ici
// pour les 4 autres documents concernes par l'export groupe par serie/tour
// (cf. routes/documents.js, POST /export-tour et /export-serie) : ecrit un
// PDF neuf directement sur disque au lieu de le streamer vers une reponse
// HTTP, en reutilisant les memes fonctions "remplirXxx" que le telechargement
// individuel pour ne jamais dupliquer la mise en page.
function genererDocVersFichier(cheminFichier, remplir) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40 });
    const flux = fs.createWriteStream(cheminFichier);
    flux.on('finish', resolve);
    flux.on('error', reject);
    doc.pipe(flux);
    remplir(doc);
    doc.end();
  });
}

function genererListeEmargementVersFichier(cheminFichier, tournoi, joueurs) {
  return genererDocVersFichier(cheminFichier, (doc) => remplirListeEmargement(doc, tournoi, joueurs));
}

function genererFeuillesPoulesVersFichier(cheminFichier, tournoi, poules) {
  return genererDocVersFichier(cheminFichier, (doc) => remplirFeuillesPoules(doc, tournoi, poules));
}

function genererResultatsPoulesPdfVersFichier(cheminFichier, tournoi, poules) {
  return genererDocVersFichier(cheminFichier, (doc) => remplirResultatsPoulesPdf(doc, tournoi, poules));
}

function genererTableauxPdfVersFichier(cheminFichier, tournoi, { haut, bas }) {
  return genererDocVersFichier(cheminFichier, (doc) => remplirTableauxPdf(doc, tournoi, { haut, bas }));
}

module.exports = {
  genererListeEmargement,
  genererListeEmargementGroupe,
  genererPresencesTresoriere,
  genererFeuillesPoules,
  genererResultatsPoulesPdf,
  genererTableauxPdf,
  genererClassementPdf,
  genererClassementGeneralPdf,
  genererMessageCategorieNonTerminee,
  genererClassementPdfVersFichier,
  genererListeEmargementVersFichier,
  genererFeuillesPoulesVersFichier,
  genererResultatsPoulesPdfVersFichier,
  genererTableauxPdfVersFichier,
  genererFeuillesMatchsTableau,
  nomTour,
  formaterEchelon,
};

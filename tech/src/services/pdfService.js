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

// bufferPages : les numeros de page ("2 / 5") ne s'ecrivent qu'une fois le
// nombre total connu (cf. numeroterPages).
const OPTIONS_DOCUMENT = { size: 'A4', margin: 40, bufferPages: true };

function demarrerDocument(res, nomFichier, options = {}) {
  // Un en-tete HTTP n'accepte que de l'ASCII : nom sans accents en repli, nom
  // exact en version encodee.
  const nomAscii = nomFichier.normalize('NFD').replace(/[^\x20-\x7e]/g, '');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${nomAscii}"; filename*=UTF-8''${encodeURIComponent(nomFichier)}`);
  const doc = new PDFDocument({ ...OPTIONS_DOCUMENT, ...options });
  doc.pipe(res);
  return doc;
}

// Pied de page des documents a plusieurs pages (une feuille isolee reste
// identifiable une fois affichee ou distribuee).
function numeroterPages(doc, libelle) {
  const { start, count } = doc.bufferedPageRange();
  if (count < 2) return;
  for (let i = 0; i < count; i += 1) {
    doc.switchToPage(start + i);
    const { left, right, bottom } = doc.page.margins;
    const largeur = doc.page.width - left - right;
    // Ecrire dans la marge du bas ferait sinon ajouter une page a pdfkit.
    doc.page.margins.bottom = 0;
    const y = doc.page.height - bottom + 8;
    doc.font('Helvetica').fontSize(8).fillColor('#555');
    doc.text(libelle, left, y, { width: largeur - 60, height: doc.currentLineHeight(), ellipsis: true });
    doc.text(`${i + 1} / ${count}`, left, y, { width: largeur, align: 'right' });
    doc.fillColor('black');
    doc.page.margins.bottom = bottom;
  }
}

// "2026-10-10" -> "10-10-2026", vide si la date n'est pas renseignee.
function dateNomFichier(iso) {
  const [annee, mois, jour] = (iso || '').split('-');
  return annee && mois && jour ? `${jour}-${mois}-${annee}` : '';
}

// Nom de fichier lisible, sans caractere interdit par Windows, ex.
// "Classement - 95-90-85 - 1er tour - 10-10-2026.pdf".
function composerNomFichier(...morceaux) {
  return `${morceaux.filter(Boolean).join(' - ').replace(/[\\/:*?"<>|]/g, '-')}.pdf`;
}

function nomFichierDocument(titre, tournoi) {
  const categorie = tournoi.categorie_nom.replace(/ - /g, '-'); // "95 - 90 - 85" : tirets deja pris par les separateurs
  return composerNomFichier(titre, categorie, tournoi.phase_nom, dateNomFichier(tournoi.phase_date));
}

const libelleTournoi = (tournoi) => `${tournoi.competition_nom} — ${tournoi.phase_nom} — ${tournoi.categorie_nom}`;

// Sous-titre des documents dont le titre donne deja la categorie.
const libelleTour = (tournoi) =>
  [tournoi.competition_nom, tournoi.phase_nom, dateFr(tournoi.phase_date), tournoi.phase_lieu].filter(Boolean).join(' — ');

function entete(doc, titre, sousTitre) {
  doc.fontSize(16).font('Helvetica-Bold').text(titre, { align: 'center' });
  if (sousTitre) {
    doc.moveDown(0.2);
    doc.fontSize(11).font('Helvetica').fillColor('#555').text(sousTitre, { align: 'center' });
    doc.fillColor('black');
  }
  doc.moveDown(1);
}

// Dessine une table simple (une ligne par entrée). Une colonne sans `largeur`
// prend la place restante de la page ; `align` vaut pour son titre et ses
// valeurs. Une colonne peut avoir `type: 'case'` pour dessiner une case a
// cocher (rectangle vide) au lieu de texte. `options.afficherEntete: false`
// saute la ligne d'entete initiale (utile quand plusieurs tables partagent
// un seul en-tete de colonnes deja affiche plus haut, cf. emargement par
// club) — l'en-tete reapparait quand meme automatiquement a chaque saut de
// page, pour que les colonnes restent lisibles en cours de liste.
const TAILLE_DEUX_LIGNES = 8;

function tableauSimple(doc, colonnes, lignes, options = {}) {
  const { afficherEntete = true } = options;
  const largeurPage = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const largeurFixe = colonnes.reduce((total, c) => total + (c.largeur || 0), 0);
  const largeurLibre = (largeurPage - largeurFixe) / Math.max(1, colonnes.filter((c) => !c.largeur).length);
  const largeurs = colonnes.map((c) => c.largeur || largeurLibre);

  function ligneEntete() {
    doc.font('Helvetica-Bold').fontSize(9.5);
    let x = doc.page.margins.left;
    const y = doc.y;
    let yBas = y;
    colonnes.forEach((c, i) => {
      doc.text(c.titre, x, y, { width: largeurs[i] - 4, align: c.align });
      yBas = Math.max(yBas, doc.y); // titre sur plusieurs lignes
      x += largeurs[i];
    });
    doc.y = yBas;
    doc.moveDown(0.4);
    doc.moveTo(doc.page.margins.left, doc.y).lineTo(doc.page.width - doc.page.margins.right, doc.y).strokeColor('#ccc').stroke();
    doc.moveDown(0.3);
  }

  if (afficherEntete) ligneEntete();
  doc.font('Helvetica').fontSize(9.5);
  const hauteurLigne = doc.currentLineHeight();

  lignes.forEach((ligne) => {
    if (doc.y > doc.page.height - doc.page.margins.bottom - 40) {
      doc.addPage();
      ligneEntete();
      doc.font('Helvetica').fontSize(9.5);
    }
    let x = doc.page.margins.left;
    const yDepart = doc.y;
    // `fond` : ligne mise en avant (podium), plus haute et ecrite plus gros.
    const texteCellule = (c) => String(ligne[c.champ] ?? '');
    // Un texte trop long (club, nom compose) passe sur deux lignes plutot que
    // de devenir illisible.
    doc.font(ligne.gras ? 'Helvetica-Bold' : 'Helvetica').fontSize(TAILLE_DEUX_LIGNES);
    const surDeuxLignes = colonnes.map((c, i) => c.type !== 'case' && doc.widthOfString(texteCellule(c)) > largeurs[i] - 4);
    const hauteurDeuxLignes = doc.currentLineHeight(true) * 2;
    const hauteurTexte = Math.max(ligne.fond ? hauteurLigne * 1.5 : hauteurLigne, surDeuxLignes.includes(true) ? hauteurDeuxLignes : 0);
    if (ligne.fond) {
      doc.rect(x - 4, yDepart - 3, largeurPage + 8, hauteurTexte + 4).fill(ligne.fond);
      doc.fillColor('black');
    }
    colonnes.forEach((c, i) => {
      if (c.type === 'case') {
        const cote = 10;
        doc.rect(x + 2, yDepart, cote, cote).lineWidth(0.75).strokeColor('#333').stroke();
        doc.strokeColor('black');
      } else if (surDeuxLignes[i]) {
        const largeur = largeurs[i] - 4;
        let taille = TAILLE_DEUX_LIGNES;
        doc.fontSize(taille);
        while (taille > 6 && doc.heightOfString(texteCellule(c), { width: largeur }) > doc.currentLineHeight(true) * 2 + 1) {
          taille -= 0.25;
          doc.fontSize(taille);
        }
        const hauteur = Math.min(doc.heightOfString(texteCellule(c), { width: largeur }), doc.currentLineHeight(true) * 2);
        // +1 : pdfkit ne garde la 2e ligne que si elle tient largement.
        doc.text(texteCellule(c), x, yDepart + (hauteurTexte - hauteur) / 2, { width: largeur, height: hauteur + 1, ellipsis: true, align: c.align });
      } else {
        ecrireSurUneLigne(doc, texteCellule(c), x, yDepart, largeurs[i] - 4, hauteurTexte, ligne.fond ? 11 : 9.5, c.align);
      }
      x += largeurs[i];
    });
    if (ligne.gras) doc.font('Helvetica');
    doc.fontSize(9.5);
    doc.y = yDepart + hauteurTexte + hauteurLigne * 0.6;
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
function remplirListeEmargement(doc, tournoi, joueurs) {
  entete(doc, `Émargement — ${tournoi.categorie_nom}`, libelleTour(tournoi));

  const gauche = doc.page.margins.left;
  const largeurPage = doc.page.width - gauche - doc.page.margins.right;
  const colonnes = [
    { titre: 'Présent', largeur: 48, type: 'case' },
    { titre: 'Absent', largeur: 48, type: 'case' },
    { titre: 'Nom', valeur: (j) => j.nom, largeur: 160, gras: true },
    { titre: 'Prénom', valeur: (j) => j.prenom, largeur: 118 },
    { titre: 'Classement', valeur: (j) => j.classement, largeur: 58 },
    { titre: 'Sexe', valeur: (j) => j.sexe, largeur: 33 },
    { titre: 'Licence', valeur: (j) => j.numero_licence, largeur: 50 },
  ];
  // Vraie zone blanche avant le bord de la feuille : certaines imprimantes
  // tronquent plus que la marge du PDF.
  const MARGE_SECURITE_IMPRESSION = 8;
  const limiteBasPage = doc.page.height - doc.page.margins.bottom - MARGE_SECURITE_IMPRESSION;
  let y = doc.y;

  // Joueurs deja tries club puis nom (cf.
  // presencesDb.listerPresencesTournoiParClub).
  const groupes = [];
  joueurs.forEach((j) => {
    const club = j.club_nom || 'Sans club';
    const dernier = groupes[groupes.length - 1];
    if (dernier && dernier.club === club) dernier.joueurs.push(j);
    else groupes.push({ club, joueurs: [j] });
  });

  // Lignes aerees, sauf si les resserrer evite une page : la personne qui
  // emarge ne doit pas jongler avec les feuilles.
  const AERE = { ligne: 16, club: 20, ecart: 5 };
  const SERRE = { ligne: 13, club: 16, ecart: 3 };
  const nombrePages = (d) => {
    const hauteur = joueurs.length * d.ligne + groupes.length * (d.club + d.ecart);
    const premierePage = limiteBasPage - y - 18;
    return hauteur <= premierePage ? 1 : 1 + Math.ceil((hauteur - premierePage) / (limiteBasPage - doc.page.margins.top - 18 - d.club));
  };
  const dimensions = nombrePages(SERRE) < nombrePages(AERE) ? SERRE : AERE;

  // Un seul en-tete de colonnes par page, au lieu d'un par club.
  function dessinerEnteteColonnes() {
    doc.rect(gauche, y, largeurPage, 16).fill('#e5e7eb');
    doc.fillColor('black').font('Helvetica-Bold');
    let x = gauche;
    colonnes.forEach((c) => {
      ecrireSurUneLigne(doc, c.titre, x + 4, y, c.largeur - 6, 16, 8.5);
      x += c.largeur;
    });
    y += 18;
  }

  function nouvellePage() {
    doc.addPage();
    y = doc.page.margins.top;
    dessinerEnteteColonnes();
  }

  // Rappele en haut de page si un club nombreux est coupe : sans lui, la page
  // suivante serait illisible pour quelqu'un qui emarge club par club.
  function dessinerClub(groupe, suite) {
    const n = groupe.joueurs.length;
    doc.font('Helvetica-Bold').fillColor('#1d4ed8');
    ecrireSurUneLigne(doc, `${groupe.club}${suite ? ' (suite)' : ''}`, gauche, y, largeurPage - 80, dimensions.club, 12);
    doc.font('Helvetica').fillColor('#555');
    ecrireSurUneLigne(doc, `${n} inscrit${n > 1 ? 's' : ''}`, gauche + largeurPage - 80, y, 76, dimensions.club, 9, 'right');
    doc.fillColor('black');
    y += dimensions.club;
    doc.moveTo(gauche, y).lineTo(gauche + largeurPage, y).strokeColor('#1d4ed8').lineWidth(0.75).stroke();
  }

  function dessinerLigne(j) {
    let x = gauche;
    colonnes.forEach((c) => {
      if (c.type === 'case') doc.rect(x + 14, y + (dimensions.ligne - 10) / 2, 10, 10).lineWidth(0.75).strokeColor('#333').stroke();
      else if (j) {
        doc.font(c.gras ? 'Helvetica-Bold' : 'Helvetica');
        ecrireSurUneLigne(doc, String(c.valeur(j) ?? ''), x + 4, y, c.largeur - 8, dimensions.ligne, 9.5);
      }
      x += c.largeur;
    });
    y += dimensions.ligne;
    doc.moveTo(gauche, y).lineTo(gauche + largeurPage, y).strokeColor('#cbd5e1').lineWidth(0.5).stroke();
    doc.strokeColor('black');
  }

  dessinerEnteteColonnes();
  groupes.forEach((groupe) => {
    // Un nom de club n'est jamais laisse seul en bas de page.
    if (y + dimensions.club + Math.min(2, groupe.joueurs.length) * dimensions.ligne > limiteBasPage) nouvellePage();
    dessinerClub(groupe, false);
    groupe.joueurs.forEach((j) => {
      if (y + dimensions.ligne > limiteBasPage) {
        nouvellePage();
        dessinerClub(groupe, true);
      }
      dessinerLigne(j);
    });
    y += dimensions.ecart;
  });

  // Lignes vides pour les ajouts sur place, seulement si la page a la place.
  const NB_AJOUTS = 3;
  if (y + dimensions.club + NB_AJOUTS * dimensions.ligne <= limiteBasPage) {
    doc.font('Helvetica-Bold').fillColor('#555');
    ecrireSurUneLigne(doc, 'Ajouts sur place', gauche, y, largeurPage, dimensions.club, 10);
    doc.fillColor('black');
    y += dimensions.club;
    for (let i = 0; i < NB_AJOUTS; i += 1) dessinerLigne(null);
  }
  doc.x = gauche;
  doc.y = y;
}

function genererListeEmargement(res, tournoi, joueurs) {
  const doc = demarrerDocument(res, nomFichierDocument('Émargement', tournoi));
  remplirListeEmargement(doc, tournoi, joueurs);
  numeroterPages(doc, libelleTournoi(tournoi));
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
      ? nomFichierDocument('Émargement', categoriesAvecJoueurs[0].tournoi)
      : composerNomFichier('Émargement', groupe === 'jeunes' ? 'Jeunes' : 'Adultes', phase.nom);
  const doc = demarrerDocument(res, nomFichier);

  categoriesAvecJoueurs.forEach(({ tournoi, joueurs }, index) => {
    if (index > 0) doc.addPage();
    remplirListeEmargement(doc, tournoi, joueurs);
  });

  numeroterPages(doc, `${phase.competition_nom} — ${phase.nom}`);
  doc.end();
}

// --- 1bis. Récapitulatif des présences par club ------------------------------
// Destine a la tresoriere : la liste nominative des presents, club par club,
// tous groupes confondus. Rien d'autre (ni absents, ni decompte par tour).
// Mise en page en 2 colonnes, pour tenir sur peu de pages.
//
// toursJoues : noms des tours emarges ; clubs : [{ club, joueurs: [{ nom, prenom,
// categories: [texte par tour] }] }] (cf. presencesClubsService.listerPresentsParClub).
function genererPresencesTresoriere(res, competition, { toursJoues, clubs }) {
  const doc = demarrerDocument(res, composerNomFichier('Présents par club', competition.nom));
  entete(doc, 'Présents par club', [competition.nom, ...(toursJoues.length ? [toursJoues.join(' et ')] : [])].join(' — '));

  if (!clubs.length) {
    doc.font('Helvetica').fontSize(11).text('Aucun joueur marqué présent pour le moment.', { align: 'center' });
  }

  const TAILLE = 8.5;
  const HAUTEUR_LIGNE = 13;
  const HAUTEUR_TITRE_CLUB = HAUTEUR_LIGNE + 11; // nom du club + noms des tours
  const GOUTTIERE = 18;
  const gauche = doc.page.margins.left;
  const largeurColonne = (doc.page.width - gauche - doc.page.margins.right - GOUTTIERE) / 2;
  const largeurTour = 49;
  const largeurClassement = 18;
  const largeurNom = largeurColonne - largeurClassement - largeurTour * toursJoues.length;
  const xTour = (i) => xColonne() + largeurNom + largeurClassement + i * largeurTour;
  const limiteBas = doc.page.height - doc.page.margins.bottom;

  let colonne = 0;
  let yHaut = doc.y;
  let y = yHaut;
  const xColonne = () => gauche + colonne * (largeurColonne + GOUTTIERE);

  function passerColonneSuivante() {
    if (colonne === 0) {
      colonne = 1;
    } else {
      doc.addPage();
      colonne = 0;
      yHaut = doc.page.margins.top;
    }
    y = yHaut;
  }

  function dessinerTitreClub(c, suite) {
    const x = xColonne();
    doc.font('Helvetica-Bold').fillColor('#1d4ed8');
    ecrireSurUneLigne(doc, `${c.club} (${c.joueurs.length})${suite ? ' — suite' : ''}`, x, y, largeurColonne, HAUTEUR_LIGNE, 10);
    y += HAUTEUR_LIGNE;
    doc.font('Helvetica').fillColor('#555');
    toursJoues.forEach((nom, i) => ecrireSurUneLigne(doc, nom, xTour(i), y, largeurTour - 4, 10, 7.5));
    doc.fillColor('black');
    y += 10;
    doc.moveTo(x, y).lineTo(x + largeurColonne, y).strokeColor('#ccc').lineWidth(0.5).stroke().strokeColor('black');
    y += 1;
  }

  clubs.forEach((c) => {
    // Un club ne commence pas en bas de colonne pour deux ou trois noms.
    const lignesMinimum = Math.min(c.joueurs.length, 5);
    if (y + HAUTEUR_TITRE_CLUB + lignesMinimum * HAUTEUR_LIGNE > limiteBas) passerColonneSuivante();
    dessinerTitreClub(c, false);
    c.joueurs.forEach((j) => {
      if (y + HAUTEUR_LIGNE > limiteBas) {
        passerColonneSuivante();
        dessinerTitreClub(c, true);
      }
      doc.font('Helvetica');
      ecrireSurUneLigne(doc, `${j.nom} ${j.prenom}`, xColonne(), y, largeurNom - 4, HAUTEUR_LIGNE, TAILLE);
      ecrireSurUneLigne(doc, String(j.classement), xColonne() + largeurNom, y, largeurClassement - 4, HAUTEUR_LIGNE, TAILLE);
      j.categories.forEach((texte, i) =>
        ecrireSurUneLigne(doc, texte, xTour(i), y, largeurTour - 4, HAUTEUR_LIGNE, 7.5)
      );
      y += HAUTEUR_LIGNE;
    });
    y += 8;
  });

  numeroterPages(doc, competition.nom);
  doc.end();
}

// --- 1ter. Joueurs inscrits, une page par club, a faire verifier avant le jour J --
// clubs : [{ club, joueurs }] (cf. presencesClubsService.grouperInscritsParClub).
function genererInscritsParClub(res, phase, clubs) {
  const doc = demarrerDocument(
    res,
    composerNomFichier('Inscrits', clubs.length === 1 && clubs[0].club, phase.competition_nom, phase.nom, dateNomFichier(phase.date))
  );
  const sousTitre = [phase.competition_nom, phase.nom, phase.lieu].filter(Boolean).join(' — ');
  const colonnes = [
    { titre: 'Nom', champ: 'nom', largeur: 135 },
    { titre: 'Prénom', champ: 'prenom', largeur: 100 },
    { titre: 'Classement', champ: 'classement', largeur: 62 },
    { titre: 'Catégorie', champ: 'categorie_nom' },
    { titre: 'Licence', champ: 'numero_licence', largeur: 60 },
    { titre: 'Sexe', champ: 'sexe', largeur: 32 },
  ];

  clubs.forEach(({ club, joueurs }, index) => {
    if (index > 0) doc.addPage();
    entete(doc, 'Joueurs inscrits', sousTitre);
    const gauche = doc.page.margins.left;
    const largeur = doc.page.width - gauche - doc.page.margins.right;
    doc.font('Helvetica-Bold').fontSize(15).fillColor('#1d4ed8').text(club, gauche, doc.y, { width: largeur });
    doc.moveDown(0.2);
    doc.font('Helvetica').fontSize(9.5).fillColor('#555').text('Merci de vérifier cette liste et de signaler toute erreur ou absence avant le tournoi.');
    doc.fillColor('black').moveDown(1);

    [['Adultes', 'classement', phase.date], ['Jeunes', 'age', phase.date_jeunes || phase.date]].forEach(([titre, type, date]) => {
      const liste = joueurs.filter((j) => j.categorie_type === type);
      if (!liste.length) return;
      if (doc.y > doc.page.height - doc.page.margins.bottom - 100) doc.addPage();
      doc.font('Helvetica-Bold').fontSize(12).text([`${titre} (${liste.length})`, dateFr(date)].filter(Boolean).join(' — '));
      doc.moveDown(0.3);
      tableauSimple(doc, colonnes, liste);
      doc.moveDown(0.8);
    });

    const NB_LIGNES = 4;
    const ECART = 24;
    if (doc.y + 20 + NB_LIGNES * ECART > doc.page.height - doc.page.margins.bottom) doc.addPage();
    doc.font('Helvetica-Bold').fontSize(10).text('Corrections ou absences prévues :');
    for (let i = 1; i <= NB_LIGNES; i += 1) {
      const y = doc.y + i * ECART;
      doc.moveTo(gauche, y).lineTo(gauche + largeur, y).strokeColor('#94a3b8').lineWidth(0.5).stroke();
    }
    doc.strokeColor('black');
  });
  numeroterPages(doc, sousTitre);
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
    doc.fillColor('black').font(gras ? 'Helvetica-Bold' : 'Helvetica');
    ecrireAjuste(doc, String(texte), x + 3, y, largeur - 6, hauteur, taille, align);
  }
  doc.fillColor('black');
}

// Ecrit un texte centre verticalement dans une hauteur donnee. Trop long (nom
// de club a rallonge), sa police est reduite jusqu'a ce qu'il tienne, puis il
// est coupe par "…" : il ne deborde jamais sur la case voisine.
function ecrireAjuste(doc, texte, x, y, largeur, hauteur, taille, align = 'left') {
  const TAILLE_MIN = 6;
  const hauteurDispo = hauteur - 3;
  let t = taille;
  doc.fontSize(t);
  while (t > TAILLE_MIN && doc.heightOfString(texte, { width: largeur, align }) > hauteurDispo) {
    t -= 0.5;
    doc.fontSize(t);
  }
  const hauteurTexte = Math.min(hauteurDispo, doc.heightOfString(texte, { width: largeur, align }));
  doc.text(texte, x, y + Math.max(1.5, (hauteur - hauteurTexte) / 2), { width: largeur, height: hauteurDispo, ellipsis: true, align });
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
  const doc = demarrerDocument(res, nomFichierDocument('Feuilles de poules', tournoi));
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

// Case d'un joueur sur une fiche de match : son nom en grand, son club et son
// classement sur une ligne a part (champs joueurN_* de
// listerMatchsImprimablesTournoi).
function celluleJoueurTableau(doc, m, n, x, y, largeur, hauteur) {
  cellule(doc, '', x, y, largeur, hauteur);
  if (!m) return;
  const hauteurNom = hauteur * 0.58;
  doc.font('Helvetica-Bold');
  ecrireAjuste(doc, `${m[`joueur${n}_nom`]} ${m[`joueur${n}_prenom`]}`, x + 4, y + 2, largeur - 8, hauteurNom, 12);
  doc.font('Helvetica');
  const details = [m[`joueur${n}_club`], `Cl. ${m[`joueur${n}_classement`]}`].filter(Boolean).join(' — ');
  ecrireAjuste(doc, details, x + 4, y + hauteurNom, largeur - 8, hauteur - hauteurNom, 8.5);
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
  // d'assez de place pour un score ecrit a la main). Les 2 lignes de joueurs se
  // partagent toute la hauteur laissee libre par le reste de la fiche.
  const largeurManches = li * 0.36;
  const largeurJoueur = li - largeurManches;
  const largeurManche = largeurManches / 5;
  const HAUTEUR_SOUS_GRILLE = 10 + 14 + 32 + 10 + 34; // cartons + signature
  const hauteurJoueur = Math.floor((y + hauteur - yy - 16 - 14 - HAUTEUR_SOUS_GRILLE) / 2);

  cellule(doc, 'Joueur', xi, yy, largeurJoueur, 16, { gras: true, fond: '#f5c98b', align: 'center', taille: 8 });
  for (let s = 1; s <= 5; s += 1) {
    cellule(doc, String(s), xi + largeurJoueur + (s - 1) * largeurManche, yy, largeurManche, 16, {
      gras: true, fond: '#f5c98b', align: 'center', taille: 8,
    });
  }
  yy += 16;

  celluleJoueurTableau(doc, m, 1, xi, yy, largeurJoueur, hauteurJoueur);
  for (let s = 0; s < 5; s += 1) cellule(doc, '', xi + largeurJoueur + s * largeurManche, yy, largeurManche, hauteurJoueur);
  yy += hauteurJoueur;

  cellule(doc, 'contre', xi, yy, li, 14, { fond: '#f5c98b', align: 'center', taille: 8 });
  yy += 14;

  celluleJoueurTableau(doc, m, 2, xi, yy, largeurJoueur, hauteurJoueur);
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
  const doc = demarrerDocument(res, nomFichierDocument('Fiches de match', tournoi));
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
// A afficher au mur : deux poules cote a cote, jamais coupees entre deux pages.
function remplirResultatsPoulesPdf(doc, tournoi, poules) {
  entete(doc, `Résultats des poules — ${tournoi.categorie_nom}`, libelleTour(tournoi));

  const HAUTEUR_TITRE = 21;
  const HAUTEUR_JOUEUR = 28;
  const GOUTTIERE = 18;
  const gauche = doc.page.margins.left;
  const largeur = (doc.page.width - gauche - doc.page.margins.right - GOUTTIERE) / 2;
  const limiteBas = doc.page.height - doc.page.margins.bottom;
  let y = doc.y;

  function dessinerPoule(poule, x) {
    const tables = (poule.tables || []).map((a) => a.numero_table).join(' et ');
    doc.rect(x, y, largeur, HAUTEUR_TITRE).fill('#1d4ed8');
    doc.fillColor('white').font('Helvetica-Bold');
    ecrireSurUneLigne(doc, `Poule ${poule.numero}`, x + 8, y, largeur - 110, HAUTEUR_TITRE, 12.5);
    doc.font('Helvetica');
    const etat = [tables && `Table ${tables}`, !poule.pouleComplete && 'en cours'].filter(Boolean).join(' — ');
    ecrireSurUneLigne(doc, etat, x + largeur - 108, y, 100, HAUTEUR_TITRE, 9, 'right');
    doc.fillColor('black');

    poule.classement.forEach((c, i) => {
      const yLigne = y + HAUTEUR_TITRE + i * HAUTEUR_JOUEUR;
      const classe = poule.pouleComplete && !c.joueur.absent;
      if (classe && c.rang <= 2) doc.rect(x, yLigne, largeur, HAUTEUR_JOUEUR).fill('#dcfce7');
      doc.rect(x, yLigne, largeur, HAUTEUR_JOUEUR).strokeColor('#94a3b8').lineWidth(0.5).stroke();
      doc.fillColor('black').font('Helvetica-Bold');
      ecrireSurUneLigne(doc, classe ? String(c.rang) : '—', x + 4, yLigne, 22, HAUTEUR_JOUEUR, 15, 'center');
      ecrireSurUneLigne(doc, `${c.joueur.nom} ${c.joueur.prenom}${c.joueur.absent ? ' (absent)' : ''}`, x + 32, yLigne + 2, largeur - 38, 14, 11);
      doc.font('Helvetica').fillColor('#333');
      ecrireSurUneLigne(doc, `${c.joueur.classement} — ${c.joueur.club_nom || 'Sans club'}`, x + 32, yLigne + 15, largeur - 38, 11, 9);
      doc.fillColor('black');
    });
  }

  for (let i = 0; i < poules.length; i += 2) {
    const paire = poules.slice(i, i + 2);
    const hauteur = HAUTEUR_TITRE + Math.max(...paire.map((p) => p.classement.length)) * HAUTEUR_JOUEUR;
    if (y + hauteur > limiteBas) {
      doc.addPage();
      y = doc.page.margins.top;
    }
    paire.forEach((poule, cote) => dessinerPoule(poule, gauche + cote * (largeur + GOUTTIERE)));
    y += hauteur + 14;
  }

  doc.font('Helvetica').fillColor('#555');
  if (y + 12 < limiteBas) ecrireSurUneLigne(doc, 'Fond vert : qualifiés pour le tableau Haut.', gauche, y, 300, 12, 8.5);
  doc.fillColor('black');
}

function genererResultatsPoulesPdf(res, tournoi, poules) {
  const doc = demarrerDocument(res, nomFichierDocument('Résultats des poules', tournoi));
  remplirResultatsPoulesPdf(doc, tournoi, poules);
  numeroterPages(doc, libelleTournoi(tournoi));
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

// Case d'un match dans l'arborescence dessinee : 2 lignes joueur separees par
// un filet, le vainqueur en gras sur fond vert.
function dessinerCaseMatch(doc, x, yCentre, largeur, hauteur, m) {
  const y = yCentre - hauteur / 2;
  // Place suffisante : classement et club sous le nom. Sinon (grand tableau),
  // tout sur la meme ligne.
  const surDeuxLignes = hauteur >= 34;
  const taille = Math.min(10.5, hauteur * (surDeuxLignes ? 0.25 : 0.32));
  const estGagnant = (id) => Boolean(m.vainqueur_id && m.vainqueur_id === id);

  [1, 2].forEach((n) => {
    if (!estGagnant(m[`joueur${n}_id`])) return;
    doc.rect(x, n === 1 ? y : yCentre, largeur, hauteur / 2).fill('#dcfce7');
  });
  doc.rect(x, y, largeur, hauteur).strokeColor('#777').lineWidth(0.75).stroke();
  doc.moveTo(x, yCentre).lineTo(x + largeur, yCentre).strokeColor('#bbb').stroke();

  [1, 2].forEach((n) => {
    const joueurId = m[`joueur${n}_id`];
    // Sans joueur : "Exempt" des que l'adversaire est qualifie d'office, "—" si
    // la place reste vide des deux cotes, sinon le joueur n'est pas encore connu.
    const nom = joueurId
      ? `${m[`joueur${n}_nom`]} ${m[`joueur${n}_prenom`]}`
      : m.vainqueur_id
        ? 'Exempt'
        : m.sansJoueur
          ? '—'
          : 'En attente';
    const yJoueur = n === 1 ? y : yCentre;
    const police = estGagnant(joueurId) ? 'Helvetica-Bold' : 'Helvetica';
    doc.font(police).fillColor(joueurId ? 'black' : '#777');
    if (!joueurId) {
      ecrireSurUneLigne(doc, nom, x + 4, yJoueur, largeur - 8, hauteur / 2, taille);
      return;
    }
    const details = `${m[`joueur${n}_classement`]} · ${m[`joueur${n}_club`] || 'Sans club'}`;
    if (surDeuxLignes) {
      ecrireSurUneLigne(doc, nom, x + 4, yJoueur + 1, largeur - 8, hauteur * 0.29, taille);
      doc.font('Helvetica').fillColor('#444');
      ecrireSurUneLigne(doc, details, x + 4, yJoueur + hauteur * 0.29, largeur - 8, hauteur * 0.19, Math.min(8, taille - 1.5));
      return;
    }
    // Le nom est prioritaire : il prend jusqu'a 72 % de la largeur.
    const texteDetails = ` (${m[`joueur${n}_classement`]}) ${m[`joueur${n}_club`] || 'Sans club'}`;
    doc.fontSize(taille);
    const largeurNom = Math.min(doc.widthOfString(nom) + 1, (largeur - 8) * 0.72);
    ecrireSurUneLigne(doc, nom, x + 4, yJoueur, largeurNom, hauteur / 2, taille);
    doc.font('Helvetica').fillColor('#444');
    ecrireSurUneLigne(doc, texteDetails, x + 4 + largeurNom, yJoueur, largeur - 8 - largeurNom, hauteur / 2, taille - 0.5);
  });
  doc.fillColor('black');
}

// Une seule ligne, centree verticalement : police reduite si besoin, puis "…".
function ecrireSurUneLigne(doc, texte, x, y, largeur, hauteur, taille, align = 'left') {
  let t = taille;
  doc.fontSize(t);
  while (t > 6 && doc.widthOfString(texte) > largeur) {
    t -= 0.25;
    doc.fontSize(t);
  }
  const hauteurLigne = doc.currentLineHeight();
  doc.text(texte, x, y + (hauteur - hauteurLigne) / 2 + 0.5, { width: largeur, height: hauteurLigne, ellipsis: true, align });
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
// tours, et en hauteur pour un 1er tour a 16 matchs).
function dessinerArborescence(doc, tournoi, titre, tours) {
  const tourAvant = tours.find((t) => t.numero === 0);
  const toursElimination = tours.filter((t) => t.numero >= 1).sort((a, b) => a.numero - b.numero);
  if (!toursElimination.length) return;

  doc.addPage({ size: 'A4', layout: 'landscape', margin: 30 });
  const margeGauche = doc.page.margins.left;
  const largeurDispo = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  doc.font('Helvetica-Bold').fontSize(15).fillColor('#1d4ed8').text(titre, margeGauche, doc.page.margins.top);
  doc.font('Helvetica').fontSize(10).fillColor('#555').text(libelleTournoi(tournoi));
  doc.fillColor('black');

  const yLibelles = doc.y + 8; // noms des tours, en tete de colonne
  const yDepart = yLibelles + 14;
  const hauteurDispo = doc.page.height - doc.page.margins.bottom - yDepart;

  const decalageAvantTour = tourAvant ? 1 : 0;
  const nbColonnes = toursElimination.length + decalageAvantTour;
  const largeurColonne = (largeurDispo + 18) / nbColonnes; // pas de connecteur apres la finale
  const largeurCase = Math.min(largeurColonne - 18, 210);

  const tour1 = toursElimination[0];
  const nbMatchsTour1 = tour1.matchs.length;
  const espacement = hauteurDispo / nbMatchsTour1;
  const hauteurCase = Math.min(espacement - 4, 46);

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
    // Deux avant-tours peuvent alimenter le meme match (un par joueur) : l'un
    // au-dessus de l'autre, dans la hauteur prevue pour une seule case.
    const cible = (mAT) => tour1.matchs.find((m) => m.slot_a === mAT.slot_cible || m.slot_b === mAT.slot_cible);
    tourAvant.matchs.forEach((mAT) => {
      const m1 = cible(mAT);
      if (!m1) return;
      const yCentre = positionsTour1.get(m1.position_dans_tour);
      const enDouble = tourAvant.matchs.filter((autre) => cible(autre) === m1).length > 1;
      const yCase = enDouble ? yCentre + (m1.slot_a === mAT.slot_cible ? -1 : 1) * (espacement / 4) : yCentre;
      const hauteurAT = enDouble ? Math.min(hauteurCase, espacement / 2 - 2) : hauteurCase;
      dessinerConnecteur(doc, xAT + largeurCase, yCase, yCase, xTour1);
      dessinerCaseMatch(doc, xAT, yCase, largeurCase, hauteurAT, mAT);
    });
  }

  // Vainqueur du tableau, au-dessus de la finale (cette colonne est vide).
  const finale = toursElimination[toursElimination.length - 1].matchs[0];
  if (finale && finale.vainqueur_id) {
    const n = finale.vainqueur_id === finale.joueur1_id ? 1 : 2;
    const x = margeGauche + largeurColonne * (nbColonnes - 1);
    const hauteurCadre = 52;
    const y = Math.max(yDepart, positionsCourantes.get(finale.position_dans_tour) - hauteurCase / 2 - 14 - hauteurCadre);
    doc.rect(x, y, largeurCase, hauteurCadre).fill('#1d4ed8');
    doc.fillColor('white').font('Helvetica').fontSize(9).text('Vainqueur', x, y + 6, { width: largeurCase, align: 'center' });
    doc.font('Helvetica-Bold');
    ecrireSurUneLigne(doc, `${finale[`joueur${n}_nom`]} ${finale[`joueur${n}_prenom`]}`, x + 5, y + 17, largeurCase - 10, 18, 13, 'center');
    doc.font('Helvetica');
    ecrireSurUneLigne(doc, `${finale[`joueur${n}_classement`]} · ${finale[`joueur${n}_club`] || 'Sans club'}`, x + 5, y + 35, largeurCase - 10, 12, 9, 'center');
    doc.fillColor('black');
  }

  // Libelles des tours en tete de colonne.
  const totalToursElimination = toursElimination.length;
  doc.font('Helvetica-Bold').fontSize(9).fillColor('#555');
  if (tourAvant) doc.text(nomTour(0, totalToursElimination), margeGauche, yLibelles, { width: largeurCase, align: 'center' });
  toursElimination.forEach((tour, indexTour) => {
    const x = margeGauche + largeurColonne * (indexTour + decalageAvantTour);
    doc.text(nomTour(tour.numero, totalToursElimination), x, yLibelles, { width: largeurCase, align: 'center' });
  });
  doc.fillColor('black');
}

// --- 3. Tableaux finaux Haut/Bas (arborescence, une page paysage chacun) ------
// haut/bas sont chacun optionnels : permet d'imprimer les deux tableaux
// separement (cf. routes/documents.js) ou ensemble. Pas de liste des rencontres
// en plus de l'arbre : elle disait la meme chose sur deux fois plus de pages.
// Le document doit etre cree sans premiere page (OPTIONS_TABLEAUX) : c'est
// dessinerArborescence qui ajoute les siennes.
const OPTIONS_TABLEAUX = { autoFirstPage: false };

function remplirTableauxPdf(doc, tournoi, { haut, bas }) {
  if (haut) dessinerArborescence(doc, tournoi, 'Tableau Haut (1ers et 2es de poule)', haut);
  if (bas) dessinerArborescence(doc, tournoi, 'Tableau Bas (3es et 4es de poule)', bas);
}

function genererTableauxPdf(res, tournoi, { haut, bas }) {
  const suffixe = haut && bas ? 'Tableaux' : haut ? 'Tableau Haut' : 'Tableau Bas';
  const doc = demarrerDocument(res, nomFichierDocument(suffixe, tournoi), OPTIONS_TABLEAUX);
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
// Les trois premiers ressortent, en couleur comme en noir et blanc.
function miseEnAvantPodium(rang) {
  const fond = { 1: '#fde68a', 2: '#e5e7eb', 3: '#f5d0a9' }[rang];
  return fond ? { fond, gras: true } : {};
}

function remplirClassementPdf(doc, tournoi, classementHommes, classementFemmes, classementCumuleHommes, classementCumuleFemmes) {
  const titreDocument = `Classement — ${tournoi.categorie_nom}`;
  entete(doc, titreDocument, libelleTour(tournoi));

  // Un titre reste avec son entete de colonnes et au moins 3 lignes.
  function garderEnsemble() {
    if (doc.y > doc.page.height - doc.page.margins.bottom - 130) doc.addPage();
  }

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
      ...miseEnAvantPodium(c.rang),
    }));
    doc.font('Helvetica-Bold').fontSize(12).text(titre);
    doc.moveDown(0.3);
    tableauSimple(
      doc,
      [
        { titre: 'Rang', champ: 'rang', largeur: 40 },
        { titre: 'Joueur', champ: 'joueur', largeur: 180 },
        { titre: 'Classement', champ: 'classement', largeur: 65 },
        { titre: 'Club', champ: 'club' },
        { titre: 'Points', champ: 'points', largeur: 50, align: 'right' },
      ],
      lignes
    );
    doc.moveDown(0.6);
  }

  if (classementHommes.length) ecrireListe('Classement masculin', classementHommes, false);
  if (classementFemmes.length) {
    // A la suite si toute la liste tient sur la page, sinon page a part.
    const HAUTEUR_TITRES = 48;
    if (doc.y + HAUTEUR_TITRES + classementFemmes.length * 20 + 20 > doc.page.height - doc.page.margins.bottom) {
      doc.addPage();
      entete(doc, titreDocument, libelleTour(tournoi));
    }
    ecrireListe('Classement féminin', classementFemmes, true);
  }

  if (classementCumuleHommes && classementCumuleFemmes) {
    // Page a part : ce classement porte sur les deux tours, il s'affiche seul.
    doc.addPage();
    entete(doc, titreDocument, libelleTour(tournoi));
    doc.font('Helvetica-Bold').fontSize(13).fillColor('#1d4ed8').text('Classement cumulé des deux tours');
    doc.fillColor('black');
    doc.moveDown(0.4);

    // Une colonne de points par tour ("1er tour", "2nd tour"), vide pour un tour
    // non joue.
    const toursCumules = [
      ...new Set([...classementCumuleHommes, ...classementCumuleFemmes].flatMap((c) => c.details.map((d) => d.phaseNom))),
    ].sort();

    function ecrireListeCumule(titre, liste, estFeminin) {
      const lignes = liste.map((c) => ({
        rang: c.rang,
        joueur: `${c.joueur.nom} ${c.joueur.prenom}`,
        classement: estFeminin ? categorieService.calculerClassementAjuste('F', c.joueur.classement) : c.joueur.classement,
        club: c.joueur.club_nom || '',
        ...Object.fromEntries(c.details.map((d) => [`points_${d.phaseNom}`, d.points])),
        total: c.total,
        ...miseEnAvantPodium(c.rang),
      }));
      garderEnsemble();
      doc.font('Helvetica-Bold').fontSize(12).text(titre);
      doc.moveDown(0.3);
      tableauSimple(
        doc,
        [
          { titre: 'Rang', champ: 'rang', largeur: 35 },
          { titre: 'Joueur', champ: 'joueur', largeur: 165 },
          { titre: 'Classement', champ: 'classement', largeur: 62 },
          { titre: 'Club', champ: 'club' },
          ...toursCumules.map((nom) => ({ titre: nom, champ: `points_${nom}`, largeur: 52, align: 'right' })),
          { titre: 'Total', champ: 'total', largeur: 45, align: 'right' },
        ],
        lignes
      );
      doc.moveDown(0.6);
    }

    if (classementCumuleHommes.length) ecrireListeCumule('Masculin', classementCumuleHommes, false);
    if (classementCumuleFemmes.length) ecrireListeCumule('Féminin', classementCumuleFemmes, true);
  }
}

function genererClassementPdf(res, tournoi, classementHommes, classementFemmes, classementCumuleHommes, classementCumuleFemmes) {
  const doc = demarrerDocument(res, nomFichierDocument('Classement', tournoi));
  remplirClassementPdf(doc, tournoi, classementHommes, classementFemmes, classementCumuleHommes, classementCumuleFemmes);
  numeroterPages(doc, libelleTournoi(tournoi));
  doc.end();
}

// PDF minimal reutilise a la place d'un classement (officiel ou general)
// tant que la categorie n'est pas ENTIEREMENT terminee (cf. routes/documents.js,
// arbreTableauService.categorieEntierementTerminee) — un classement "final"
// telechargeable n'a de sens qu'une fois le tableau final entierement joue
// (Haut ET Bas) ; avant ca, montrer un classement partiel serait trompeur.
function genererMessageCategorieNonTerminee(res, tournoi, titre) {
  const doc = demarrerDocument(res, nomFichierDocument(titre, tournoi));
  entete(doc, titre, libelleTournoi(tournoi));
  doc.font('Helvetica').fontSize(11).fillColor('black').text("Ce tournoi n'est pas encore terminé : ce classement sera disponible une fois le tableau final complet.");
  doc.end();
}

// --- 4bis. Classement général (tous sexes confondus) -------------------------
// Vue purement informative en plus des classements officiels masculin/
// féminin (jamais persistée, cf. pointsService.calculerClassementGeneralTournoi)
// — demande explicite de l'organisateur pour voir le classement d'une
// catégorie sans distinction de sexe.
function genererClassementGeneralPdf(res, tournoi, classementGeneral) {
  const doc = demarrerDocument(res, nomFichierDocument('Classement général', tournoi));
  entete(doc, `Classement général — ${tournoi.categorie_nom}`, libelleTour(tournoi));

  const lignes = classementGeneral.map((c) => ({
    rang: c.rang !== null ? c.rang : '—',
    joueur: `${c.joueur.nom} ${c.joueur.prenom}${!c.present ? ' (absent)' : ''}`,
    sexe: c.joueur.sexe === 'F' ? 'F' : 'H',
    classement: c.joueur.classement,
    club: c.joueur.club_nom || '',
    points: c.points,
    ...miseEnAvantPodium(c.rang),
  }));
  tableauSimple(
    doc,
    [
      { titre: 'Rang', champ: 'rang', largeur: 35 },
      { titre: 'Joueur', champ: 'joueur', largeur: 170 },
      { titre: 'Sexe', champ: 'sexe', largeur: 35 },
      { titre: 'Classement', champ: 'classement', largeur: 65 },
      { titre: 'Club', champ: 'club' },
      { titre: 'Points', champ: 'points', largeur: 45, align: 'right' },
    ],
    lignes
  );
  numeroterPages(doc, libelleTournoi(tournoi));
  doc.end();
}

// Variantes fichier (pas de reponse HTTP), pour l'export groupe vers le dossier
// de restitution (cf. routes/documents.js) : memes fonctions "remplirXxx" que le
// telechargement, pour ne jamais dupliquer la mise en page. L'ecriture sur
// disque etant asynchrone, on attend la fin effective du flux avant de resoudre,
// pour que l'appelant sache que le fichier est bien complet.
function genererDocVersFichier(cheminFichier, remplir, options = {}) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ ...OPTIONS_DOCUMENT, ...options });
    const flux = fs.createWriteStream(cheminFichier);
    flux.on('finish', resolve);
    flux.on('error', reject);
    doc.pipe(flux);
    remplir(doc);
    doc.end();
  });
}

function avecPages(tournoi, remplir) {
  return (doc) => {
    remplir(doc);
    numeroterPages(doc, libelleTournoi(tournoi));
  };
}

function genererClassementPdfVersFichier(cheminFichier, tournoi, classementHommes, classementFemmes, classementCumuleHommes, classementCumuleFemmes) {
  return genererDocVersFichier(
    cheminFichier,
    avecPages(tournoi, (doc) => remplirClassementPdf(doc, tournoi, classementHommes, classementFemmes, classementCumuleHommes, classementCumuleFemmes))
  );
}

function genererListeEmargementVersFichier(cheminFichier, tournoi, joueurs) {
  return genererDocVersFichier(cheminFichier, avecPages(tournoi, (doc) => remplirListeEmargement(doc, tournoi, joueurs)));
}

function genererFeuillesPoulesVersFichier(cheminFichier, tournoi, poules) {
  return genererDocVersFichier(cheminFichier, (doc) => remplirFeuillesPoules(doc, tournoi, poules));
}

function genererResultatsPoulesPdfVersFichier(cheminFichier, tournoi, poules) {
  return genererDocVersFichier(cheminFichier, avecPages(tournoi, (doc) => remplirResultatsPoulesPdf(doc, tournoi, poules)));
}

function genererTableauxPdfVersFichier(cheminFichier, tournoi, { haut, bas }) {
  return genererDocVersFichier(cheminFichier, (doc) => remplirTableauxPdf(doc, tournoi, { haut, bas }), OPTIONS_TABLEAUX);
}

module.exports = {
  genererListeEmargement,
  genererListeEmargementGroupe,
  genererPresencesTresoriere,
  genererInscritsParClub,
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
  nomFichierDocument,
  nomTour,
  formaterEchelon,
};

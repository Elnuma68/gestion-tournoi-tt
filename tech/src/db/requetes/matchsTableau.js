// ============================================================================
// Requetes SQL - Matchs du tableau final + propagation des vainqueurs
//
// Tous les matchs de tous les tours sont crees a l'avance (joueurs a null
// sauf au 1er tour et aux eventuels avant-tours). Apres chaque saisie ou
// annulation de score, `recalculerTableau` reparcourt tour par tour et
// propage les vainqueurs vers le tour suivant. Cette approche "recalcul
// complet, idempotent" evite les incoherences d'etat plutot qu'une mise a
// jour incrementale fragile.
//
// Tour 0 = "avant-tour" (match preliminaire, cf. placementQualifiesReference) :
// necessaire quand le nombre de qualifies ne correspond pas exactement a une
// puissance de 2 et que le club prefere un match preliminaire plutot qu'un
// exempt direct. Le vainqueur d'un match de tour 0 occupe une place precise
// du tour 1 (slot_cible), en plus des positions de depart habituelles.
// ============================================================================

const db = require('../connexion');

const insererMatch = db.prepare(
  `INSERT INTO matchs_tableau (tableau_id, tour, position_dans_tour, slot_a, slot_b)
   VALUES (?, ?, ?, ?, ?)`
);

function creerMatchsVides(tableauId, taille) {
  const nbTours = Math.log2(taille);

  const transaction = db.transaction(() => {
    for (let tour = 1; tour <= nbTours; tour += 1) {
      const nbMatchs = taille / 2 ** tour;
      for (let position = 1; position <= nbMatchs; position += 1) {
        const slotA = tour === 1 ? (position - 1) * 2 + 1 : null;
        const slotB = tour === 1 ? (position - 1) * 2 + 2 : null;
        insererMatch.run(tableauId, tour, position, slotA, slotB);
      }
    }
  });
  transaction();
}

// Un cote d'avant-tour (at.a ou at.b, cf. sortieService.trouverQualifie) est
// toujours un objet {enAttente, joueur|null, ...} desormais (jamais null
// directement) : "connu" = poule d'origine terminee (joueur reel ou exempt
// confirme), "en attente" = poule pas encore terminee.
function joueurConnuCote(cote) {
  return cote && !cote.enAttente ? (cote.joueur ? cote.joueur.id : null) : null;
}

// Cree les matchs preliminaires ("avant-tours", tour 0) — cf. entete du
// fichier. `avantTours` : [{ cible, a, b }] (cf. joueurConnuCote ci-dessus).
// Resout immediatement les exempts (un seul candidat CONFIRME present, cf.
// joueurConnuCote) : le "vainqueur" est alors connu sans qu'aucun match
// n'ait a etre joue — mais seulement une fois les DEUX cotes connus (jamais
// tant que l'un des deux est encore en attente de son propre resultat de
// poule, cf. schema.sql matchs_tableau.attente).
function creerMatchsAvantTour(tableauId, avantTours) {
  const inserer = db.prepare(
    `INSERT INTO matchs_tableau (tableau_id, tour, position_dans_tour, slot_cible, joueur1_id, joueur2_id, vainqueur_id, attente)
     VALUES (?, 0, ?, ?, ?, ?, ?, ?)`
  );
  const transaction = db.transaction(() => {
    avantTours.forEach((at, index) => {
      const enAttente = Boolean((at.a && at.a.enAttente) || (at.b && at.b.enAttente));
      const joueur1Id = joueurConnuCote(at.a);
      const joueur2Id = joueurConnuCote(at.b);
      let vainqueurId = null;
      if (!enAttente) {
        if (joueur1Id && !joueur2Id) vainqueurId = joueur1Id;
        else if (!joueur1Id && joueur2Id) vainqueurId = joueur2Id;
      }
      inserer.run(tableauId, index + 1, at.cible, joueur1Id, joueur2Id, vainqueurId, enAttente ? 1 : 0);
    });
  });
  transaction();
}

// Complete UNIQUEMENT les avant-tours dont l'issue n'est pas encore connue
// (attente=1) et qui n'ont pas deja ete tranches par un vrai score (les deux
// candidats etant parfois reellement opposes l'un a l'autre, cf. entete du
// fichier) — meme garde de non-regression que tableauxDb.completerPositions.
function completerAvantTours(tableauId, avantTours) {
  const majAvantTour = db.prepare(
    `UPDATE matchs_tableau
     SET joueur1_id = ?, joueur2_id = ?, vainqueur_id = ?, attente = ?
     WHERE tableau_id = ? AND tour = 0 AND position_dans_tour = ? AND attente = 1 AND score1 IS NULL`
  );
  const transaction = db.transaction(() => {
    avantTours.forEach((at, index) => {
      const enAttente = Boolean((at.a && at.a.enAttente) || (at.b && at.b.enAttente));
      const joueur1Id = joueurConnuCote(at.a);
      const joueur2Id = joueurConnuCote(at.b);
      let vainqueurId = null;
      if (!enAttente) {
        if (joueur1Id && !joueur2Id) vainqueurId = joueur1Id;
        else if (!joueur1Id && joueur2Id) vainqueurId = joueur2Id;
      }
      majAvantTour.run(joueur1Id, joueur2Id, vainqueurId, enAttente ? 1 : 0, tableauId, index + 1);
    });
  });
  transaction();
}

function listerMatchs(tableauId) {
  return db
    .prepare(
      `SELECT m.*, j1.nom AS joueur1_nom, j1.prenom AS joueur1_prenom, j1.sexe AS joueur1_sexe, j1.classement AS joueur1_classement, j1.numero_licence AS joueur1_licence, cl1.nom AS joueur1_club,
              j2.nom AS joueur2_nom, j2.prenom AS joueur2_prenom, j2.sexe AS joueur2_sexe, j2.classement AS joueur2_classement, j2.numero_licence AS joueur2_licence, cl2.nom AS joueur2_club
       FROM matchs_tableau m
       LEFT JOIN joueurs j1 ON j1.id = m.joueur1_id
       LEFT JOIN joueurs j2 ON j2.id = m.joueur2_id
       LEFT JOIN clubs cl1 ON cl1.id = j1.club_id
       LEFT JOIN clubs cl2 ON cl2.id = j2.club_id
       WHERE m.tableau_id = ?
       ORDER BY m.tour, m.position_dans_tour`
    )
    .all(tableauId);
}

function obtenirTableauIdDuMatch(matchId) {
  const match = db.prepare('SELECT tableau_id FROM matchs_tableau WHERE id = ?').get(matchId);
  return match ? match.tableau_id : null;
}

function obtenirMatch(matchId) {
  return db.prepare('SELECT * FROM matchs_tableau WHERE id = ?').get(matchId);
}

// Derniers matchs reellement joues (jamais les exempts, sans score) d'un
// groupe, du plus recent au plus ancien — cf. page Pilotage.
function listerDerniersResultatsParPhase(phaseId, typeGroupe, limite) {
  return db
    .prepare(
      `SELECT m.id, m.tour, m.vainqueur_id, m.forfait_joueur_id, m.resultat_le, m.joueur1_id, m.joueur2_id,
              j1.nom AS joueur1_nom, j1.prenom AS joueur1_prenom, j1.sexe AS joueur1_sexe, j1.classement AS joueur1_classement, cl1.nom AS joueur1_club,
              j2.nom AS joueur2_nom, j2.prenom AS joueur2_prenom, j2.sexe AS joueur2_sexe, j2.classement AS joueur2_classement, cl2.nom AS joueur2_club,
              t.tournoi_id, t.taille, t.type_bracket, c.nom AS categorie_nom
       FROM matchs_tableau m
       JOIN tableaux t ON t.id = m.tableau_id
       JOIN tournois tn ON tn.id = t.tournoi_id
       JOIN categories c ON c.id = tn.categorie_id
       JOIN joueurs j1 ON j1.id = m.joueur1_id
       JOIN joueurs j2 ON j2.id = m.joueur2_id
       LEFT JOIN clubs cl1 ON cl1.id = j1.club_id
       LEFT JOIN clubs cl2 ON cl2.id = j2.club_id
       WHERE tn.phase_id = ? AND c.type = ?
         AND m.vainqueur_id IS NOT NULL AND m.score1 IS NOT NULL AND m.resultat_le IS NOT NULL
       ORDER BY m.resultat_le DESC, m.id DESC
       LIMIT ?`
    )
    .all(phaseId, typeGroupe, limite);
}

function enregistrerScoreMatch(matchId, score1, score2, manches) {
  const vainqueurId = score1 > score2 ? 'joueur1_id' : score2 > score1 ? 'joueur2_id' : null;
  const match = db.prepare('SELECT * FROM matchs_tableau WHERE id = ?').get(matchId);
  const vainqueur = vainqueurId ? match[vainqueurId] : null;

  // numero_table remis a NULL : le match est tranche, sa table est
  // immediatement libre pour le suivant (liberation automatique, pas besoin
  // d'un retrait manuel).
  db.prepare("UPDATE matchs_tableau SET score1 = ?, score2 = ?, manches = ?, vainqueur_id = ?, forfait_joueur_id = NULL, numero_table = NULL, assigne_le = NULL, resultat_le = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = ?").run(
    score1,
    score2,
    manches || null,
    vainqueur,
    matchId
  );
}

// Attribution de table a un match de tableau (purement indicative/facultative
// — independante de la saisie du resultat, cf. entete du fichier).
function assignerTable(matchId, numeroTable) {
  db.prepare("UPDATE matchs_tableau SET numero_table = ?, assigne_le = datetime('now') WHERE id = ?").run(numeroTable, matchId);
}

function retirerTable(matchId) {
  db.prepare('UPDATE matchs_tableau SET numero_table = NULL, assigne_le = NULL WHERE id = ?').run(matchId);
}

// Libere TOUTES les tables occupees par des matchs de tableau final d'un
// groupe (adultes/jeunes) d'une phase d'un coup (bouton "Libérer toutes les
// tables", menu Tables) — le score/vainqueur eventuel n'est jamais touche,
// seule l'attribution de table est retiree.
function retirerTablesParPhaseEtGroupe(phaseId, typeGroupe) {
  db.prepare(
    `UPDATE matchs_tableau
     SET numero_table = NULL, assigne_le = NULL
     WHERE numero_table IS NOT NULL
       AND id IN (
         SELECT m.id FROM matchs_tableau m
         JOIN tableaux t ON t.id = m.tableau_id
         JOIN tournois tn ON tn.id = t.tournoi_id
         JOIN categories c ON c.id = tn.categorie_id
         WHERE tn.phase_id = ? AND c.type = ?
       )`
  ).run(phaseId, typeGroupe);
}

// Tous les matchs de tableau ayant une table attribuee, pour une phase
// donnee (toutes categories) — utilise par le calcul des tables occupees
// (cf. tableService.calculerTablesOccupeesGroupe) et par la vue globale /tables.
function listerMatchsAvecTableParPhase(phaseId) {
  return db
    .prepare(
      `SELECT m.id, m.tour, m.numero_table, m.assigne_le, m.joueur1_id, m.joueur2_id,
              j1.nom AS joueur1_nom, j1.prenom AS joueur1_prenom, j1.sexe AS joueur1_sexe, j1.classement AS joueur1_classement, cl1.nom AS joueur1_club,
              j2.nom AS joueur2_nom, j2.prenom AS joueur2_prenom, j2.sexe AS joueur2_sexe, j2.classement AS joueur2_classement, cl2.nom AS joueur2_club,
              t.id AS tableau_id, t.tournoi_id, t.taille, t.type_bracket,
              c.nom AS categorie_nom, c.type AS categorie_type
       FROM matchs_tableau m
       JOIN tableaux t ON t.id = m.tableau_id
       JOIN tournois tn ON tn.id = t.tournoi_id
       JOIN categories c ON c.id = tn.categorie_id
       LEFT JOIN joueurs j1 ON j1.id = m.joueur1_id
       LEFT JOIN joueurs j2 ON j2.id = m.joueur2_id
       LEFT JOIN clubs cl1 ON cl1.id = j1.club_id
       LEFT JOIN clubs cl2 ON cl2.id = j2.club_id
       WHERE tn.phase_id = ? AND m.numero_table IS NOT NULL`
    )
    .all(phaseId);
}

// Matchs de tableau "prets a demarrer" (joueurs connus, pas encore de
// vainqueur) mais SANS table attribuee, pour une phase donnee (toutes
// categories) — pendant complementaire de listerMatchsAvecTableParPhase,
// utilise par la vue globale /tables pour lister ce qui attend une table.
function listerMatchsPretsSansTableParPhase(phaseId) {
  return db
    .prepare(
      `SELECT m.id, m.tour, m.joueur1_id, m.joueur2_id,
              j1.nom AS joueur1_nom, j1.prenom AS joueur1_prenom, j1.sexe AS joueur1_sexe, j1.classement AS joueur1_classement,
              j2.nom AS joueur2_nom, j2.prenom AS joueur2_prenom, j2.sexe AS joueur2_sexe, j2.classement AS joueur2_classement,
              cl1.nom AS joueur1_club, cl2.nom AS joueur2_club,
              t.id AS tableau_id, t.tournoi_id, t.taille, t.type_bracket,
              c.nom AS categorie_nom, c.type AS categorie_type
       FROM matchs_tableau m
       JOIN tableaux t ON t.id = m.tableau_id
       JOIN tournois tn ON tn.id = t.tournoi_id
       JOIN categories c ON c.id = tn.categorie_id
       JOIN joueurs j1 ON j1.id = m.joueur1_id
       JOIN joueurs j2 ON j2.id = m.joueur2_id
       LEFT JOIN clubs cl1 ON cl1.id = j1.club_id
       LEFT JOIN clubs cl2 ON cl2.id = j2.club_id
       WHERE tn.phase_id = ?
         AND m.joueur1_id IS NOT NULL AND m.joueur2_id IS NOT NULL
         AND m.vainqueur_id IS NULL
         AND m.numero_table IS NULL
       ORDER BY c.ordre, t.type_bracket, m.tour, m.position_dans_tour`
    )
    .all(phaseId);
}

// Moment ou les deux joueurs d'un match ont ete connus : le dernier resultat
// (classement de poule ou match gagne) qui a qualifie l'un des deux. Null sur
// une base anterieure a ces horodatages.
function obtenirPretDepuis(match) {
  return db
    .prepare(
      `SELECT MAX(le) AS le FROM (
         SELECT p.classee_le AS le FROM poules p JOIN poule_joueurs pj ON pj.poule_id = p.id
         WHERE p.tournoi_id = @tournoi_id AND pj.joueur_id IN (@joueur1_id, @joueur2_id)
         UNION ALL
         SELECT m.resultat_le FROM matchs_tableau m JOIN tableaux t ON t.id = m.tableau_id
         WHERE t.tournoi_id = @tournoi_id AND m.score1 IS NOT NULL AND m.vainqueur_id IN (@joueur1_id, @joueur2_id)
       )`
    )
    .get({ tournoi_id: match.tournoi_id, joueur1_id: match.joueur1_id, joueur2_id: match.joueur2_id }).le;
}

// Matchs "imprimables" d'un tournoi (categorie) donne, tous tableaux
// confondus (Haut + Bas) — les deux adversaires sont connus ET le match
// n'est pas encore tranche (cf. feuilles de match vierges a imprimer avant
// le jour J ou juste avant le match, routes/tableaux.js). Independant de
// numero_table : une feuille peut etre imprimee avant meme l'attribution
// d'une table.
function listerMatchsImprimablesTournoi(tournoiId) {
  return db
    .prepare(
      `SELECT m.id, m.tour, m.position_dans_tour, m.numero_table, m.feuille_imprimee,
              t.type_bracket, t.taille,
              j1.nom AS joueur1_nom, j1.prenom AS joueur1_prenom, j1.sexe AS joueur1_sexe, j1.classement AS joueur1_classement, cl1.nom AS joueur1_club,
              j2.nom AS joueur2_nom, j2.prenom AS joueur2_prenom, j2.sexe AS joueur2_sexe, j2.classement AS joueur2_classement, cl2.nom AS joueur2_club
       FROM matchs_tableau m
       JOIN tableaux t ON t.id = m.tableau_id
       JOIN joueurs j1 ON j1.id = m.joueur1_id
       JOIN joueurs j2 ON j2.id = m.joueur2_id
       LEFT JOIN clubs cl1 ON cl1.id = j1.club_id
       LEFT JOIN clubs cl2 ON cl2.id = j2.club_id
       WHERE t.tournoi_id = ?
         AND m.joueur1_id IS NOT NULL AND m.joueur2_id IS NOT NULL
         AND m.vainqueur_id IS NULL
       ORDER BY t.type_bracket, m.tour, m.position_dans_tour`
    )
    .all(tournoiId);
}

// Joueurs actuellement "en jeu" dans le tableau final d'un tournoi (Haut ET
// Bas confondus) : ceux qui ont un match dont les 2 adversaires sont connus
// mais le resultat pas encore tranche (match en attente ou en cours) — sert
// a peupler la liste de selection du bouton "Forfait" (cf.
// routes/tableaux.js POST /:tournoiId/forfait). Un joueur n'a jamais qu'un
// seul match actif a la fois (il ne joue jamais Haut ET Bas en meme temps).
function listerJoueursActifsTournoi(tournoiId) {
  return db
    .prepare(
      `SELECT j.id, j.nom AS nom, j.prenom AS prenom, j.sexe, j.classement, cl.nom AS club_nom
       FROM matchs_tableau m
       JOIN tableaux t ON t.id = m.tableau_id
       JOIN joueurs j ON j.id = m.joueur1_id
       LEFT JOIN clubs cl ON cl.id = j.club_id
       WHERE t.tournoi_id = ? AND m.vainqueur_id IS NULL AND m.joueur2_id IS NOT NULL
       UNION
       SELECT j.id, j.nom AS nom, j.prenom AS prenom, j.sexe, j.classement, cl.nom AS club_nom
       FROM matchs_tableau m
       JOIN tableaux t ON t.id = m.tableau_id
       JOIN joueurs j ON j.id = m.joueur2_id
       LEFT JOIN clubs cl ON cl.id = j.club_id
       WHERE t.tournoi_id = ? AND m.vainqueur_id IS NULL AND m.joueur1_id IS NOT NULL
       ORDER BY nom, prenom`
    )
    .all(tournoiId, tournoiId);
}

// Match en attente ou en cours (2 adversaires connus, pas encore tranche)
// d'un joueur donne, dans le tableau final d'un tournoi — au plus un a la
// fois. Null si ce joueur n'a actuellement aucun match a trancher (ex. pas
// encore commence son tableau, ou deja elimine).
function trouverMatchActifDuJoueur(tournoiId, joueurId) {
  return db
    .prepare(
      `SELECT m.* FROM matchs_tableau m
       JOIN tableaux t ON t.id = m.tableau_id
       WHERE t.tournoi_id = ? AND m.vainqueur_id IS NULL
         AND m.joueur1_id IS NOT NULL AND m.joueur2_id IS NOT NULL
         AND (m.joueur1_id = ? OR m.joueur2_id = ?)`
    )
    .get(tournoiId, joueurId, joueurId);
}

// Tranche un match par forfait : declare l'AUTRE joueur vainqueur et
// enregistre qui a abandonne (forfait_joueur_id, cf. schema.sql) — comme un
// resultat normal (cf. enregistrerScoreMatch), la table est liberee et la
// propagation vers les tours suivants reste a la charge de l'appelant (cf.
// recalculerTableau, meme convention que le reste du fichier).
function enregistrerForfait(matchId, joueurForfaitId) {
  const match = db.prepare('SELECT * FROM matchs_tableau WHERE id = ?').get(matchId);
  if (!match) return;
  const vainqueurId = match.joueur1_id === joueurForfaitId ? match.joueur2_id : match.joueur1_id;
  const score1 = match.joueur1_id === joueurForfaitId ? 0 : 1;
  const score2 = match.joueur2_id === joueurForfaitId ? 0 : 1;
  db.prepare(
    `UPDATE matchs_tableau
     SET score1 = ?, score2 = ?, manches = NULL, vainqueur_id = ?, forfait_joueur_id = ?, numero_table = NULL, assigne_le = NULL,
         resultat_le = strftime('%Y-%m-%d %H:%M:%f', 'now')
     WHERE id = ?`
  ).run(score1, score2, vainqueurId, joueurForfaitId, matchId);
}

// Marque une ou plusieurs rencontres comme ayant deja eu leur feuille de
// match imprimee (cf. routes/tableaux.js POST /:tournoiId/imprimer) — jamais
// remis a zero automatiquement (simple repere informatif, pas un etat a
// resynchroniser a chaque reimpression).
function marquerFeuillesImprimees(matchIds) {
  if (!matchIds || !matchIds.length) return;
  const majFeuilleImprimee = db.prepare('UPDATE matchs_tableau SET feuille_imprimee = 1 WHERE id = ?');
  matchIds.forEach((id) => majFeuilleImprimee.run(id));
}

// Annule le score d'un match (erreur de saisie) : efface aussi, en cascade,
// tous les matchs des tours SUIVANTS qui en dependaient directement (leur
// resultat n'a plus de sens puisque les joueurs qualifies pour ces tours-la
// changent). Un avant-tour (tour 0) se propage d'abord dans le match du
// tour 1 qui porte son slot_cible, puis remonte normalement de tour en tour.
// Un forfait declare sur l'un de ces matchs est leve avec lui (y compris
// presences.forfait) : sans cela, le joueur restait classe dernier.
function annulerScoreMatch(matchId) {
  const match = db.prepare('SELECT * FROM matchs_tableau WHERE id = ?').get(matchId);
  if (!match) return;

  // Table liberee aussi : un match suivant deja demarre perd un de ses joueurs,
  // il occuperait sinon une table sans pouvoir etre joue.
  const effacerScore = db.prepare(
    `UPDATE matchs_tableau
     SET score1 = NULL, score2 = NULL, manches = NULL, vainqueur_id = NULL, forfait_joueur_id = NULL,
         numero_table = NULL, assigne_le = NULL
     WHERE id = ?`
  );
  const leverForfait = db.prepare(
    'UPDATE presences SET forfait = 0 WHERE joueur_id = ? AND tournoi_id = (SELECT tournoi_id FROM tableaux WHERE id = ?)'
  );
  const effacer = (m) => {
    if (m.forfait_joueur_id) leverForfait.run(m.forfait_joueur_id, m.tableau_id);
    effacerScore.run(m.id);
  };

  const transaction = db.transaction(() => {
    effacer(match);

    let tour = match.tour;
    let position = match.position_dans_tour;

    if (tour === 0) {
      const matchTour1 = db
        .prepare('SELECT * FROM matchs_tableau WHERE tableau_id = ? AND tour = 1 AND (slot_a = ? OR slot_b = ?)')
        .get(match.tableau_id, match.slot_cible, match.slot_cible);
      if (!matchTour1) return;
      effacer(matchTour1);
      tour = matchTour1.tour;
      position = matchTour1.position_dans_tour;
    }

    // Remonte l'arbre : le match du tour suivant qui recevait le vainqueur
    // de celui-ci doit lui aussi etre efface, et ainsi de suite.
    for (;;) {
      const tourSuivant = tour + 1;
      const positionSuivante = Math.ceil(position / 2);
      const matchSuivant = db
        .prepare('SELECT * FROM matchs_tableau WHERE tableau_id = ? AND tour = ? AND position_dans_tour = ?')
        .get(match.tableau_id, tourSuivant, positionSuivante);
      if (!matchSuivant) break;
      effacer(matchSuivant);
      tour = tourSuivant;
      position = positionSuivante;
    }
  });
  transaction();
}

// Reparcourt le tableau tour par tour : remplit le 1er tour depuis les
// positions de depart ET les vainqueurs d'avant-tour, puis propage les
// vainqueurs connus vers les tours suivants.
//
// Distinction cle entre deux etats qui ressemblent tous deux a "vainqueur_id
// = null" mais n'ont RIEN a voir : un slot "vide" (exempt reglementaire,
// personne n'occupera jamais cette place — cf. placementQualifiesReference)
// doit faire gagner l'adversaire automatiquement (bye), alors qu'un slot "en
// attente" (avant-tour pas encore joue, ou tour precedent pas encore
// termine) ne doit JAMAIS declencher de victoire automatique : quelqu'un y
// arrivera, on ne sait juste pas encore qui. Sans cette distinction, un
// adversaire "en attente" est pris pour un exempt et declare vainqueur
// avant meme d'avoir joue — le bug se propage ensuite de tour en tour.
function recalculerTableau(tableauId, positions) {
  const matchs = listerMatchs(tableauId);
  const parTour = new Map();
  matchs.forEach((m) => {
    if (!parTour.has(m.tour)) parTour.set(m.tour, []);
    parTour.get(m.tour).push(m);
  });

  const nbTours = Math.max(...[...parTour.keys()].filter((t) => t >= 1));
  const positionsParSlot = new Map(positions.map((p) => [p.slot, { joueurId: p.joueur_id, enAttente: Boolean(p.en_attente) }]));
  const tour0 = (parTour.get(0) || []).filter((m) => m.slot_cible !== null);
  // Un avant-tour encore "en attente" (cf. matchsTableauDb.creerMatchsAvantTour/
  // completerAvantTours, schema.sql matchs_tableau.attente) n'est jamais
  // considere "vide" : au moins un des 2 candidats attend encore le resultat
  // de sa propre poule, quelqu'un y arrivera forcement (connu ou pas encore).
  // Seul un avant-tour REELLEMENT termine sans aucun des deux candidats
  // (les deux confirmes absents) est un exempt reglementaire "vide des le
  // depart".
  const preliminaireParSlot = new Map(
    tour0.map((m) => [m.slot_cible, { vainqueurId: m.vainqueur_id, videDesLeDepart: !m.attente && !m.joueur1_id && !m.joueur2_id, enAttente: Boolean(m.attente) }])
  );

  const majJoueurs = db.prepare(
    'UPDATE matchs_tableau SET joueur1_id = ?, joueur2_id = ?, vainqueur_id = ? WHERE id = ?'
  );

  // Etat d'une position de depart (tour 1) : soit issue d'un avant-tour (vide
  // uniquement si les DEUX candidats d'origine sont confirmes absents —
  // sinon "en attente" tant qu'il reste incertain, quelqu'un y arrivera
  // forcement), soit une position directe (vide si aucun qualifie n'y a ete
  // confirme — exempt reglementaire ; PAS vide si la poule d'origine n'est
  // simplement pas encore terminee, cf. positions_tableau.en_attente).
  function etatPositionDepart(slot) {
    if (slot === null) return { joueurId: null, vide: true };
    if (preliminaireParSlot.has(slot)) {
      const prelim = preliminaireParSlot.get(slot);
      if (prelim.enAttente) return { joueurId: null, vide: false };
      return { joueurId: prelim.vainqueurId || null, vide: prelim.videDesLeDepart };
    }
    const etat = positionsParSlot.get(slot);
    if (!etat) return { joueurId: null, vide: true };
    if (etat.enAttente) return { joueurId: null, vide: false };
    return { joueurId: etat.joueurId, vide: etat.joueurId === null };
  }

  function resoudreMatch(m, etatA, etatB) {
    let vainqueurId = null;
    if (etatA.joueurId && etatB.vide) vainqueurId = etatA.joueurId; // exempt
    else if (etatB.joueurId && etatA.vide) vainqueurId = etatB.joueurId; // exempt
    else if (etatA.joueurId && etatB.joueurId && m.score1 !== null && m.score2 !== null) {
      vainqueurId = m.score1 > m.score2 ? etatA.joueurId : m.score2 > m.score1 ? etatB.joueurId : null;
    }
    majJoueurs.run(etatA.joueurId, etatB.joueurId, vainqueurId, m.id);
    // Etat transmis au tour suivant : vide seulement si les DEUX cotes
    // etaient vides (aucun qualifie possible des le depart) — sinon, tant
    // que ce n'est pas tranche, c'est "en attente", jamais "vide".
    return { joueurId: vainqueurId, vide: !vainqueurId && etatA.vide && etatB.vide };
  }

  const tour1 = (parTour.get(1) || []).sort((a, b) => a.position_dans_tour - b.position_dans_tour);
  let etatParPosition = new Map();
  tour1.forEach((m) => {
    const etat = resoudreMatch(m, etatPositionDepart(m.slot_a), etatPositionDepart(m.slot_b));
    etatParPosition.set(m.position_dans_tour, etat);
  });

  for (let tour = 2; tour <= nbTours; tour += 1) {
    const matchsCourants = (parTour.get(tour) || []).sort((a, b) => a.position_dans_tour - b.position_dans_tour);
    const etatSuivant = new Map();
    matchsCourants.forEach((m) => {
      const etatA = etatParPosition.get(2 * m.position_dans_tour - 1) || { joueurId: null, vide: true };
      const etatB = etatParPosition.get(2 * m.position_dans_tour) || { joueurId: null, vide: true };
      etatSuivant.set(m.position_dans_tour, resoudreMatch(m, etatA, etatB));
    });
    etatParPosition = etatSuivant;
  }
}

module.exports = {
  creerMatchsVides,
  creerMatchsAvantTour,
  completerAvantTours,
  listerMatchs,
  obtenirTableauIdDuMatch,
  obtenirMatch,
  listerDerniersResultatsParPhase,
  enregistrerScoreMatch,
  annulerScoreMatch,
  recalculerTableau,
  assignerTable,
  retirerTable,
  retirerTablesParPhaseEtGroupe,
  listerMatchsAvecTableParPhase,
  listerMatchsPretsSansTableParPhase,
  obtenirPretDepuis,
  listerMatchsImprimablesTournoi,
  marquerFeuillesImprimees,
  listerJoueursActifsTournoi,
  trouverMatchActifDuJoueur,
  enregistrerForfait,
};

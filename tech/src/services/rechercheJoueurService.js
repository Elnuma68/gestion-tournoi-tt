// ============================================================================
// Service - Recherche rapide "ou est ce joueur ?" : nom/prenom -> poule (+
// table) OU statut detaille en tableau final (tour en cours, elimine,
// vainqueur...) + table du match en cours le cas echeant, pour chaque
// categorie du tour actif ou le joueur est inscrit.
// ============================================================================

const db = require('../db/connexion');
const poulesDb = require('../db/requetes/poules');
const tableauxDb = require('../db/requetes/tableaux');
const matchsTableauDb = require('../db/requetes/matchsTableau');
const affectationsTableDb = require('../db/requetes/affectationsTable');
const { nomTour } = require('./pdfService');

const LIBELLE_GROUPE = { classement: 'adultes', age: 'jeunes' };

// Determine ou en est un joueur dans les tableaux (Haut puis Bas) d'un
// tournoi : cherche, dans chaque tableau, le match du tour le PLUS ELEVE ou
// il apparait — c'est necessairement son etat le plus recent (s'il avait
// gagne un tour precedent, il apparaitrait deja dans le match du tour
// suivant qui herite de sa victoire). Retourne null s'il n'est dans aucun
// des deux tableaux (tableaux pas encore generes, ou joueur non qualifie).
function determinerStatutTableau(tournoiId, joueurId) {
  for (const typeBracket of ['haut', 'bas']) {
    const tableau = tableauxDb.obtenirTableau(tournoiId, typeBracket);
    if (!tableau) continue;

    const matchs = matchsTableauDb.listerMatchs(tableau.id);
    const nbTours = Math.log2(tableau.taille);

    let dernierMatch = null;
    matchs.forEach((m) => {
      if (m.joueur1_id === joueurId || m.joueur2_id === joueurId) {
        if (!dernierMatch || m.tour > dernierMatch.tour) dernierMatch = m;
      }
    });
    if (!dernierMatch) continue;

    const libelleBracket = typeBracket === 'haut' ? 'Haut' : 'Bas';

    if (dernierMatch.vainqueur_id === joueurId) {
      if (dernierMatch.tour === nbTours) {
        return { libelle: `🏆 Vainqueur du tableau ${libelleBracket}`, numeroTable: null, tableAttendue: false, matchId: dernierMatch.id };
      }
      // Son match precedent est termine et le prochain (tour+1) n'a pas
      // encore ses 2 adversaires connus (sinon il apparaitrait deja dans CE
      // match, trouve en premier grace au tri par tour decroissant plus
      // haut) : "termine, en attente d'un autre match" — demande explicite
      // de l'organisateur, pas de table a ce stade (match pas encore forme).
      return {
        libelle: `Match terminé — qualifié pour ${nomTour(dernierMatch.tour + 1, nbTours)} (${libelleBracket}), en attente de son prochain match`,
        numeroTable: null,
        tableAttendue: false,
        matchId: dernierMatch.id,
      };
    }
    if (dernierMatch.vainqueur_id && dernierMatch.vainqueur_id !== joueurId) {
      return { libelle: `❌ Éliminé en ${nomTour(dernierMatch.tour, nbTours)} (tableau ${libelleBracket})`, numeroTable: null, tableAttendue: false, matchId: dernierMatch.id };
    }

    const decidable = dernierMatch.joueur1_id && dernierMatch.joueur2_id;
    return {
      libelle: `${decidable ? 'À jouer en' : 'En attente —'} ${nomTour(dernierMatch.tour, nbTours)} (${libelleBracket})`,
      numeroTable: dernierMatch.numero_table || null,
      // Une table n'a de sens que si le match est reellement forme (les 2
      // adversaires connus) — sinon (un adversaire encore inconnu) aucune
      // table ne peut de toute facon etre attribuee, ce n'est pas une
      // omission a signaler.
      tableAttendue: Boolean(decidable),
      matchId: dernierMatch.id,
    };
  }
  return null;
}

function rechercherJoueurs(phaseId, texteRecherche) {
  const recherche = (texteRecherche || '').trim();
  if (!recherche || recherche.length < 2) return [];

  const motif = `%${recherche.toLowerCase()}%`;
  const joueurs = db
    .prepare(
      `SELECT DISTINCT j.id, j.nom, j.prenom, cl.nom AS club_nom
       FROM joueurs j
       JOIN inscriptions i ON i.joueur_id = j.id
       LEFT JOIN clubs cl ON cl.id = j.club_id
       WHERE i.phase_id = ?
         AND (LOWER(j.nom) LIKE ? OR LOWER(j.prenom) LIKE ? OR LOWER(j.nom || ' ' || j.prenom) LIKE ?)
       ORDER BY j.nom, j.prenom
       LIMIT 15`
    )
    .all(phaseId, motif, motif, motif);

  if (!joueurs.length) return [];

  // Attributions de table de poule de toute la phase (une seule requete,
  // reutilisee pour tous les joueurs trouves) — cf. tables.js pour le meme
  // regroupement.
  const tablesParPoule = new Map();
  affectationsTableDb.listerAffectationsParPhase(phaseId).forEach((a) => {
    const liste = tablesParPoule.get(a.poule_id) || [];
    liste.push(a.numero_table);
    tablesParPoule.set(a.poule_id, liste);
  });

  const tournoiParJoueurStmt = db.prepare(
    `SELECT t.id AS tournoi_id, c.nom AS categorie_nom, c.type AS categorie_type
     FROM inscriptions i
     JOIN tournois t ON t.categorie_id = i.categorie_id AND t.phase_id = i.phase_id
     JOIN categories c ON c.id = t.categorie_id
     WHERE i.joueur_id = ? AND i.phase_id = ?
     ORDER BY c.ordre`
  );

  return joueurs.map((joueur) => {
    const tournois = tournoiParJoueurStmt.all(joueur.id, phaseId);
    const localisations = tournois.map((t) => {
      const groupe = LIBELLE_GROUPE[t.categorie_type] || 'adultes';

      // Les lignes de poule ne sont JAMAIS supprimees une fois les tableaux
      // generes (historique) : il faut donc verifier le tableau EN PREMIER
      // (phase la plus recente) — sinon un joueur ayant depuis avance en
      // tableau continuerait a apparaitre coince sur sa vieille "Poule N".
      if (tableauxDb.obtenirTableau(t.tournoi_id, 'haut')) {
        const statutTableau = determinerStatutTableau(t.tournoi_id, joueur.id);
        if (statutTableau) {
          return {
            categorieNom: t.categorie_nom,
            groupe,
            statut: statutTableau.libelle,
            tables: statutTableau.numeroTable ? [statutTableau.numeroTable] : [],
            tableAttendue: statutTableau.tableAttendue,
            lien: `/tableaux?actif=${t.tournoi_id}#match-${statutTableau.matchId}`,
          };
        }
        // Tableaux generes mais joueur absent des deux (elimine avant le
        // tirage, forfait...) : repli sur son resultat de poule ci-dessous.
      }

      const poule = poulesDb.trouverPouleDuJoueur(t.tournoi_id, joueur.id);
      const tablesPoule = poule ? tablesParPoule.get(poule.id) || [] : [];
      return {
        categorieNom: t.categorie_nom,
        groupe,
        // rang_joueur deja saisi = sa participation a cette poule est
        // terminee (table probablement liberee) : "Poule N (terminée)"
        // plutot que de laisser croire qu'une table manque encore.
        statut: poule ? `Poule ${poule.numero}${poule.rang_joueur ? ' (terminée)' : ''}` : 'pas encore de poule',
        tables: tablesPoule,
        tableAttendue: Boolean(poule) && !poule.rang_joueur,
        lien: poule
          ? `/poules?actif=${t.tournoi_id}#resume-poule-${poule.id}`
          : `/emargement?recherche=${encodeURIComponent(`${joueur.nom} ${joueur.prenom}`)}`,
      };
    });
    return { id: joueur.id, nom: joueur.nom, prenom: joueur.prenom, clubNom: joueur.club_nom, localisations };
  });
}

// Sans accents, majuscules, ni difference entre espace, tiret et apostrophe :
// "helene le goff" doit trouver "LE-GOFF Hélène".
function normaliser(texte) {
  return String(texte || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[\s'’-]+/g, ' ')
    .trim();
}

// Filtre d'une liste deja chargee (page Emargement) : chaque mot saisi doit se
// trouver dans le nom, le prenom ou le numero de licence, dans n'importe quel
// ordre. Une saisie vide garde toute la liste.
function filtrerParNomOuLicence(joueurs, texteRecherche) {
  const mots = normaliser(texteRecherche).split(' ').filter(Boolean);
  if (!mots.length) return joueurs;
  return joueurs.filter((j) => {
    const cible = normaliser(`${j.nom} ${j.prenom} ${j.numero_licence}`);
    return mots.every((mot) => cible.includes(mot));
  });
}

module.exports = { rechercherJoueurs, filtrerParNomOuLicence };

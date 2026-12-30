// Actions CACES du journal d'activité (anti-fraude, 2026-12-23) : libellés
// communs à la page d'un employé (EmployeeAudit) et au « Journal CACES » de la
// page Activité. Côté serveur : routers/caces_exam.py::journal_caces et
// routers/caces.py::_journal ; filtre famille=caces de /employees/activity-log.
export const CACES_ACTION_LABELS = {
  caces_examen_cree: "Examen CACES ouvert",
  caces_examen_categorie: "Catégorie d'examen changée",
  caces_examen_supprime: "Examen CACES supprimé",
  caces_resultat_saisi: "Résultat saisi à la main",
  caces_resultats_envoyes: "Résultats envoyés au candidat",
  caces_questionnaires_generes: "Questionnaires théoriques générés",
  caces_grille_mois: "Grille du mois choisie",
  caces_copie_corrigee: "Copie théorique corrigée / rattrapage",
  caces_copie_signee: "Copie théorique signée par le candidat",
  caces_theorie_en_ligne_ouverte: "Théorie en ligne ouverte",
  caces_theorie_en_ligne_fermee: "Théorie en ligne fermée",
  caces_theorie_en_ligne_soumise: "Théorie passée en ligne",
  caces_theorie_en_ligne_rattrapage: "Copie en ligne libérée",
  caces_theorie_copie_supprimee: "Copie théorique supprimée",
  caces_theorie_modifiee: "Théorie saisie / modifiée hors copie",
  caces_pratique_notee: "Épreuve pratique notée",
  caces_adequation: "Examen d'adéquation",
  caces_declaration: "Résultats déclarés",
  caces_date_examen: "Jour d'examen modifié",
  caces_examen_debloque: "Examen débloqué",
  caces_examen_rebloque: "Déblocage annulé",
  caces_carte_creee: "Carte créée à la main",
  caces_carte_modifiee: "Carte modifiée",
  caces_carte_categories: "Catégories de la carte modifiées",
  caces_carte_infos: "Infos de la carte",
  caces_carte_generee: "Carte générée",
  caces_carte_envoyee: "Carte envoyée",
  caces_cartes_fenetre: "Génération des cartes autorisée",
  caces_externe_enregistre: "CACES d'un autre centre enregistré",
  caces_photo_carte: "Photo de la carte",
  caces_photo_dossier: "Photo d'identité du dossier",
  caces_document_telecharge: "Document téléchargé",
  caces_document_depose: "Document déposé",
  caces_banque_modifiee: "Banque de questions modifiée",
  caces_revue_question: "Avis sur une question",
  caces_revue_envoyee: "Revue des questions envoyée",
  emargement_reouverture_demandee: "Réouverture d'émargement demandée",
  emargement_reouverture_accordee: "Émargement rouvert",
  emargement_reouverture_refusee: "Réouverture d'émargement refusée",
  inscription_identite_corrigee: "Nom / prénom corrigé",
};

// Actions sensibles (suppression, remplacement, saisie à la main) : en rouge.
export const CACES_ACTIONS_SENSIBLES = new Set([
  "caces_examen_supprime", "caces_theorie_copie_supprimee", "caces_theorie_modifiee", "caces_resultat_saisi", "caces_carte_categories",
  "caces_carte_modifiee", "caces_carte_creee", "caces_banque_modifiee", "caces_theorie_en_ligne_rattrapage",
  "caces_examen_debloque", "emargement_reouverture_accordee", "caces_photo_dossier",
]);

export const CACES_ACTIONS = Object.keys(CACES_ACTION_LABELS);

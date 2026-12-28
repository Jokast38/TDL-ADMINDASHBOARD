import {
  House, GraduationCap, Folders, IdentificationCard, UsersThree, FilePdf, FileText,
  Archive, ShoppingCart, Storefront, Article, Users, Gear, ChartBar,
  CalendarCheck, PenNib, TrendUp, LinkSimple, Student, Signature, ArrowsClockwise,
  CreditCard, ListChecks, Exam, SteeringWheel, Calendar, Phone, ClockCounterClockwise,
  UserPlus, ChatText,
} from "@phosphor-icons/react";

// Contenu du Centre d'aide (visites guidées) — une catégorie par profil
// d'employé, chacune listant les fonctionnalités importantes de ce profil
// sous forme d'étapes (voir components/TourOverlay.jsx). Chaque étape porte
// aussi un `question` formulé comme une question métier ("Comment... ?") —
// affiché comme bouton dans HelpCenter.jsx pour lancer directement la visite
// sur cette fonctionnalité précise, sans avoir à parcourir toute la
// catégorie. Pensé pour former rapidement un nouvel employé sans avoir à
// repasser derrière lui pour chaque fonctionnalité.
// Mise à jour complète le 2026-12-10 : téléphone obligatoire, formules
// (CACES initial / recyclage), cas du stage de récupération de points,
// sessions passées (inscrits oubliés), Rendez-vous, Rappels, Centre d'appel,
// réponses SMS, cartes CACES, exports à l'heure de Paris.
// `targetSelector` doit viser un élément visible à l'arrivée sur la page
// (pas dans une fenêtre fermée), sinon la visite affiche « Élément introuvable ».

// Étapes partagées par plusieurs profils.
const RENDEZ_VOUS = {
  title: "Rendez-vous",
  question: "Comment suivre mes rendez-vous et saisir leur résultat ?",
  icon: Calendar,
  route: "/admin/rendez-vous",
  targetSelector: '[data-testid="rdv-table"]',
  description:
    "Tous les rendez-vous placés (appel, visite au centre…). Après le rendez-vous, le badge « Résultat à saisir » vous rappelle de le qualifier (intéressé, inscrit, payé, pas intéressé…) — y compris pour une personne déjà inscrite. Un rendez-vous déplacé affiche « Replanifié » avec l'historique des dernières dates et le motif. Basculez entre « Mes rendez-vous » et « Équipe » en haut de page.",
};

const RAPPELS = {
  title: "Rappels",
  question: "Comment ne pas oublier de rappeler quelqu'un ?",
  icon: ClockCounterClockwise,
  route: "/admin/rappels",
  targetSelector: '[data-testid="rappels-table"]',
  description:
    "La liste des personnes à rappeler, avec la date prévue. Notez chaque tentative (répondu, messagerie, pas de réponse…) : le rappel suivant est replanifié et tout est tracé dans le suivi de l'équipe. Les personnes déjà inscrites peuvent être clôturées en un clic.",
};

const AGENDA_APPEL = {
  title: "Agenda d'appel",
  question: "Comment voir et prendre les créneaux d'appel ?",
  icon: CalendarCheck,
  route: "/admin/agenda-appel",
  targetSelector: '[data-testid="call-agenda-page"]',
  description:
    "Chaque lead Cosmosia importé crée un créneau d'appel « disponible » : le premier agent qui clique dessus se l'attribue. Vous pouvez aussi créer un créneau vous-même pour un prospect (bouton « Nouveau »).",
};

const INSCRIRE_SUR_PLACE = {
  title: "Inscrire un apprenant sur place",
  question: "Comment inscrire un apprenant qui se présente en agence ?",
  icon: CreditCard,
  route: "/admin/inscriptions",
  targetSelector: '[data-testid="walkin-btn"]',
  description:
    "Un candidat se présente ou appelle ? Ce bouton crée son inscription. Le téléphone est obligatoire (format français ou international) ; pour un CACES, la date de naissance aussi (elle est imprimée sur la carte) et la formule : formation initiale ou recyclage. Vous pouvez encaisser tout de suite par carte, envoyer un lien de paiement par SMS/email, ou noter le financement (CPF, CMA). Rappel : aucune convocation ne part tant que l'inscription n'est pas « Payé » (ou CPF validé).",
};

export const HELP_CATEGORIES = [
  {
    key: "admission",
    label: "Chargé(e) d'admission / Agent administratif",
    roles: ["responsable_admission", "agent_admin"],
    icon: IdentificationCard,
    description: "Inscriptions, sessions, rendez-vous, dossiers candidats, documents et CACES.",
    steps: [
      {
        title: "Demandes de rappel",
        question: "Comment traiter les demandes de rappel ?",
        icon: IdentificationCard,
        route: "/admin/inscriptions",
        targetSelector: '[data-testid="callback-requests-card"]',
        description:
          "Liste de toutes les inscriptions (en ligne ou saisies par vous) et, encadré ici, les demandes de rappel non traitées — pensez à les marquer « traité » une fois le candidat rappelé. La section se replie automatiquement dès qu'il n'y a plus de nouvelle demande.",
      },
      INSCRIRE_SUR_PLACE,
      {
        title: "Modifier une inscription",
        question: "Comment corriger une inscription (email, formule, cas du stage) ?",
        icon: PenNib,
        route: "/admin/inscriptions",
        targetSelector: '[data-testid="search-input"]',
        description:
          "Retrouvez la personne avec la recherche, puis « Modifier » sur sa ligne : nom, téléphone, email (pour remplacer une adresse provisoire), prix, formule (ex. CACES initial ou recyclage), catégories CACES passées et, pour un stage de récupération de points, le cas du stage (n°1 volontaire, n°2 permis probatoire, n°3 composition pénale, n°4 peine complémentaire) — c'est ce cas qui est imprimé sur l'attestation.",
      },
      {
        title: "Affecter une session (même passée)",
        question: "Comment affecter une session, ou ajouter un inscrit oublié à une session passée ?",
        icon: CalendarCheck,
        route: "/admin/inscriptions",
        targetSelector: '[data-testid="filter-formation"]',
        description:
          "Dans la colonne « Session » d'une inscription, choisissez la session (ou changez-en pour un repassage). Une personne venue sur place mais jamais saisie ? Cochez « Afficher aussi les sessions passées » : elle est ajoutée à la session terminée, sans quota et sans convocation.",
      },
      {
        title: "Filtres et export",
        question: "Comment retrouver rapidement une inscription précise ?",
        icon: IdentificationCard,
        route: "/admin/inscriptions",
        targetSelector: '[data-testid="filter-contact"]',
        description:
          "Filtrez par paiement (dont CPF validé/en attente), traité/non traité, formation, origine (site / sur place / import), mois de session et statut de contact. Le bouton d'export télécharge la sélection en CSV (dates à l'heure de Paris).",
      },
      {
        title: "Sessions de formation",
        question: "Comment planifier une session et gérer ses inscrits ?",
        icon: CalendarCheck,
        route: "/admin/stages",
        targetSelector: '[data-testid="new-stage-btn"]',
        description:
          "Calendrier des sessions, par mois. Ce bouton crée une session : dates, horaires, centre, capacité et formateurs. Dans « Modifier la session », la partie « Inscrits de la session » liste les inscrits et permet d'ajouter quelqu'un d'oublié (recherche par nom, email ou téléphone), même si la session est passée. Le bouton « Générer les sessions récup » prépare d'un coup les stages de récupération de points.",
      },
      RENDEZ_VOUS,
      RAPPELS,
      {
        title: "Dossiers (Kanban)",
        question: "Comment suivre l'avancement d'un dossier candidat ?",
        icon: Folders,
        route: "/admin/dossiers",
        targetSelector: '[data-testid="kanban-board"]',
        description:
          "Chaque inscription génère automatiquement un dossier avec sa liste de documents requis. Faites glisser les dossiers d'une colonne à l'autre selon l'avancement ; vérifiez et validez/rejetez les documents déposés par l'élève. Pour un stage de points, un badge « Cas 1 à 4 » rappelle le cas du stage. Recherche par nom en haut, chaque colonne se charge par 5 avec « Afficher plus ».",
      },
      {
        title: "Apprenants",
        question: "Comment suivre un apprenant et communiquer avec lui ?",
        icon: Student,
        route: "/admin/apprenants",
        targetSelector: '[data-testid="students-page"]',
        description:
          "Vue unifiée de chaque apprenant : résultats d'examen, rendez-vous, documents manquants. Ouvrez le dossier, envoyez un email avec le modèle de la marque (dont « Convocation à un examen ») et, pour un stage de récupération de points terminé, déclenchez la notification de l'attestation à signer.",
      },
      {
        title: "Dossier ANTS en un clic",
        question: "Comment préparer l'envoi d'un dossier à l'ANTS ?",
        icon: FilePdf,
        route: "/admin/apprenants",
        targetSelector: '[data-testid="students-page"]',
        description:
          "Pour un dossier « Récupération de points » validé, session terminée et attestation signée : ouvrez le dossier, « Télécharger le dossier ANTS » produit un zip à son nom (attestation signée + pièces). Idem pour une session entière depuis la page Sessions (feuilles d'émargement signées).",
      },
      {
        title: "CACES (administration)",
        question: "Où gérer les sessions, attestations et questions CACES ?",
        icon: ListChecks,
        route: "/admin/caces",
        targetSelector: '[data-testid="caces-page"]',
        description:
          "Sessions CACES® R489 (candidats, résultats), attestations et certificats, et banque de questions théoriques (avec les avis des formateurs). Le signataire des cartes et attestations est toujours TAFIAL Roddy, Directeur : rien à saisir.",
      },
      {
        title: "Formateurs",
        question: "Comment ajouter et suivre le dossier d'un formateur ?",
        icon: PenNib,
        route: "/admin/formateurs",
        targetSelector: '[data-testid="add-formateur-btn"]',
        description:
          "Répertoire des formateurs, animateurs et psychologues. Pour chacun : intitulé affiché sur les attestations, pièces justificatives, et convention de collaboration (une par année, validée par le formateur). Le formateur complète son dossier depuis son espace — vous êtes notifié dès qu'il signe.",
      },
      {
        title: "Bibliothèque PDF",
        question: "Comment générer une attestation, une convention ou une facture ?",
        icon: FilePdf,
        route: "/admin/documents-library",
        targetSelector: '[data-testid="gen-doc-btn"]',
        description:
          "Ce bouton génère un document officiel (attestation, convention, contrat, facture...) depuis un modèle : choisissez le modèle, remplissez le formulaire, prévisualisez, puis signez électroniquement si besoin. Un autre bouton crée et envoie un lien de test de positionnement à un candidat.",
      },
      {
        title: "Documents entreprise",
        question: "Où retrouver les documents internes de l'organisme ?",
        icon: Archive,
        route: "/admin/company-documents",
        targetSelector: '[data-testid="upload-doc-btn"]',
        description:
          "Coffre-fort des documents internes de l'organisme (habilitations, certificats Qualiopi, conventions cadres...). Ce bouton permet d'en ajouter un nouveau.",
      },
    ],
  },
  {
    key: "commercial",
    label: "Commercial / Responsable commercial",
    roles: ["commercial", "responsable_commercial"],
    icon: UsersThree,
    description: "Prospects, rendez-vous, rappels, suivi de l'équipe, KAMI STREET.",
    steps: [
      {
        title: "Prospects par origine",
        question: "Comment retrouver mes prospects (Meta, Cosmosia, site) ?",
        icon: UsersThree,
        route: "/admin/leads",
        targetSelector: '[data-testid="leads-origin-tabs"]',
        description:
          "Tous les contacts arrivent ici : pubs Meta (synchronisées automatiquement toutes les 15 min), Cosmosia, site internet, saisies sur place… Ces onglets filtrent par origine. La colonne « Traité par » montre qui a contacté le prospect en dernier et combien de fois. Qualifier un prospect ici le met à jour partout (Centre d'appel, Rendez-vous).",
      },
      {
        title: "Réponses SMS",
        question: "Comment voir les prospects qui ont répondu au SMS ?",
        icon: ChatText,
        route: "/admin/leads",
        targetSelector: '[data-testid="leads-sms-qualif"]',
        description:
          "Les nouveaux prospects reçoivent un SMS de qualification (réponse 1, 2 ou OUI). Ce filtre affiche ceux qui ont répondu : « Qualifiés par SMS — à rappeler » en priorité.",
      },
      {
        title: "Relances et export",
        question: "Comment relancer ou exporter des prospects ?",
        icon: UsersThree,
        route: "/admin/leads",
        targetSelector: '[data-testid="broadcast-btn"]',
        description:
          "Filtrez (intérêt, ville, dates, statut), puis ce bouton lance une relance groupée par email. L'export CSV télécharge la sélection filtrée. Le téléphone est obligatoire pour créer un prospect.",
      },
      {
        title: "Suivi de l'équipe",
        question: "Comment suivre le travail de l'équipe sur les prospects ?",
        icon: TrendUp,
        route: "/admin/leads",
        targetSelector: '[data-testid="leads-tab-suivi"]',
        description:
          "Réservé aux responsables : classement des employés par prospects traités (par jour et sur la période), avec notes, qualifications, rendez-vous placés et rappels.",
      },
      RENDEZ_VOUS,
      RAPPELS,
      AGENDA_APPEL,
      {
        title: "Demandes de rappel",
        question: "Comment traiter les demandes de rappel qui me sont assignées ?",
        icon: IdentificationCard,
        route: "/admin/inscriptions",
        targetSelector: '[data-testid="callback-requests-card"]',
        description:
          "Les demandes de rappel du site apparaissent ici. Traitez-les rapidement, puis marquez-les « traité ». Les demandes urgentes vous sont signalées immédiatement, le reste est dans le récap du matin.",
      },
      {
        title: "KAMI STREET",
        question: "Comment consulter le catalogue KAMI STREET ?",
        icon: ShoppingCart,
        route: "/admin/kami-street",
        targetSelector: '[data-testid="add-product-btn"]',
        description:
          "Catalogue des produits de mobilité électrique (vélos, trottinettes...) vendus par KAMI STREET. Consultez le catalogue et les fiches produit pour répondre aux questions clients.",
      },
      {
        title: "Commandes",
        question: "Comment suivre une commande KAMI STREET ?",
        icon: Storefront,
        route: "/admin/orders",
        targetSelector: '[data-testid="orders-page"]',
        description:
          "Suivi des commandes KAMI STREET : statut de paiement, livraison, et détails client. Mettez à jour le statut au fur et à mesure du traitement.",
      },
    ],
  },
  {
    key: "agent_telephonique",
    label: "Agent téléphonique (Centre d'appel)",
    roles: ["agent_telephonique"],
    icon: Phone,
    description: "Appels des prospects, rendez-vous, rappels et inscriptions.",
    steps: [
      {
        title: "Centre d'appel",
        question: "Comment organiser mes appels de la journée ?",
        icon: Phone,
        route: "/admin/centre-appel",
        targetSelector: '[data-testid="centre-appel-kanban"]',
        description:
          "Chaque prospect est une carte, rangée par étape : à recontacter dans la journée, 1re / 2e / 3e relance, pas de réponse, lead tiède… Faites glisser la carte au fil des appels et ajoutez une note à chaque échange. Depuis une carte, vous pouvez envoyer la demande de documents ou « Finaliser l'inscription ».",
      },
      {
        title: "Filtres du Centre d'appel",
        question: "Comment ne voir que mes prospects ou une formation ?",
        icon: UsersThree,
        route: "/admin/centre-appel",
        targetSelector: '[data-testid="centre-appel-origin-tabs"]',
        description:
          "Filtrez par origine (Meta, Cosmosia, site…), par formation, par centre et par agent ; la recherche retrouve un prospect par nom ou téléphone.",
      },
      AGENDA_APPEL,
      RENDEZ_VOUS,
      RAPPELS,
      INSCRIRE_SUR_PLACE,
    ],
  },
  {
    key: "employe",
    label: "Employé (polyvalent)",
    roles: ["employe"],
    icon: House,
    description: "Formations, inscriptions, rendez-vous, dossiers, prospects et blog.",
    steps: [
      {
        title: "Tableau de bord",
        question: "Par où commencer ma journée sur le dashboard ?",
        icon: House,
        route: "/admin",
        targetSelector: '[data-testid="kpi-grid"]',
        description: "Vue d'ensemble : chiffres clés, inscriptions récentes, demandes de rappel en attente. Point de départ de votre journée.",
      },
      {
        title: "Formations",
        question: "Comment créer ou modifier une formation du catalogue ?",
        icon: GraduationCap,
        route: "/admin/formations",
        targetSelector: '[data-testid="add-formation-btn"]',
        description:
          "Catalogue des formations (CACES, récupération de points, SSIAP, VTC/Taxi...). Ce bouton crée/modifie une fiche : prix, catégorie, documents requis, éligibilité CPF et formules (ex. CACES R489 : initial 1 190 €, recyclage 890 €) — la formule choisie fixe le prix de l'inscription.",
      },
      INSCRIRE_SUR_PLACE,
      RENDEZ_VOUS,
      {
        title: "Dossiers (Kanban)",
        question: "Comment suivre un dossier candidat au quotidien ?",
        icon: Folders,
        route: "/admin/dossiers",
        targetSelector: '[data-testid="kanban-board"]',
        description:
          "Une fois l'inscription créée (page Inscriptions), suivez le dossier du candidat ici : glissez-le d'une colonne à l'autre selon l'avancement, vérifiez les documents déposés.",
      },
      {
        title: "Prospects",
        question: "Comment recontacter un prospect ?",
        icon: UsersThree,
        route: "/admin/leads",
        targetSelector: '[data-testid="leads-origin-tabs"]',
        description: "Contacts à recontacter, triés par origine (Meta, Cosmosia, site…) : filtrez, qualifiez, notez vos appels — même règles que pour l'équipe commerciale.",
      },
      {
        title: "Blog",
        question: "Comment publier un article de blog ?",
        icon: Article,
        route: "/admin/blog",
        targetSelector: '[data-testid="ai-generate-btn"]',
        description:
          "Rédigez un article ou laissez l'IA en générer un brouillon (relisez toujours avant de publier). Seuls les articles « Publié » sont visibles sur le site ; un brouillon n'apparaît jamais publiquement. Changer l'adresse d'un article garde l'ancienne en redirection.",
      },
      {
        title: "Synchro WordPress",
        question: "Faut-il activer la synchro WordPress ?",
        icon: ArrowsClockwise,
        route: "/admin/blog",
        targetSelector: '[data-testid="wp-autosync-toggle"]',
        description:
          "Désactivée depuis le 10/12/2026 : le blog se gère directement ici, WordPress n'est plus utilisé. Laissez-la éteinte : allumée, elle réimporterait en brouillon les anciens articles WordPress, y compris ceux supprimés volontairement.",
      },
    ],
  },
  {
    key: "animateur",
    label: "Animateur / Formateur",
    roles: ["animateur"],
    icon: PenNib,
    description: "Vos sessions, feuilles d'émargement et signature de présence.",
    steps: [
      {
        title: "Espace animateur",
        question: "Où retrouver mes sessions de formation ?",
        icon: House,
        route: "/espace-animateur",
        targetSelector: '[data-testid="animateur-page"]',
        description:
          "Votre espace dédié : votre dossier formateur (habilitations, coordonnées) et vos sessions, rangées en « Aujourd'hui », « À venir » et « Archives » (sessions passées, repliées, consultables en lecture seule).",
      },
      {
        title: "Feuille d'émargement",
        question: "Comment faire signer la présence de mes stagiaires ?",
        icon: CalendarCheck,
        route: "/espace-animateur",
        targetSelector: '[data-testid="animateur-sessions"]',
        description:
          "Pour chaque session, ouvrez la liste des stagiaires : marquez chacun présent/absent et faites-le signer directement à l'écran (signature tactile). Une fois tous les stagiaires traités, générez la feuille d'émargement PDF officielle. Un stagiaire manque à la liste ? Prévenez l'équipe TDL : elle peut l'ajouter, même après la session.",
      },
      {
        title: "Ma signature",
        question: "Comment enregistrer ma signature et mon agrément BAFM ?",
        icon: Signature,
        route: "/espace-animateur",
        targetSelector: '[data-testid="tab-signature"]',
        description:
          "Déposez votre signature manuscrite et votre numéro d'agrément BAFM une seule fois : ils sont ensuite utilisés automatiquement pour signer les attestations de stage de récupération de points de vos stagiaires.",
      },
      {
        title: "Mon dossier",
        question: "Comment compléter mon dossier formateur et signer ma convention ?",
        icon: Student,
        route: "/espace-animateur",
        targetSelector: '[data-testid="tab-dossier"]',
        description:
          "Chargez vos pièces justificatives (identité, diplôme BAFM/PSY, GTA, KBIS...) puis validez votre convention de collaboration de l'année directement à l'écran. Vous recevez une demande de confirmation 8 jours avant chacune de vos sessions.",
      },
    ],
  },
  {
    // Visite de l'espace d'un formateur / testeur CACES® R489 (2026-11-12) :
    // lancée automatiquement à sa première connexion, à la place de la
    // visite « animateur » (pages/AnimateurSpace.jsx).
    key: "caces",
    label: "Formateur / Testeur CACES®",
    roles: ["animateur"],
    icon: ListChecks,
    description: "Questions, planning, sessions, candidats, épreuves, cartes CACES et documents.",
    steps: [
      {
        title: "Bienvenue dans votre espace",
        question: "À quoi sert mon espace formateur CACES ?",
        icon: House,
        route: "/espace-animateur",
        targetSelector: '[data-testid="animateur-page"]',
        description:
          "Votre espace TDL Formation : vous y choisissez vos dates, retrouvez vos sessions CACES®, faites passer les épreuves (théorie sur papier, pratique sur tablette), éditez les cartes CACES® et retrouvez les documents archivés à votre nom. Vous pouvez relancer cette visite avec le bouton « Visite guidée ».",
      },
      {
        title: "Validation des questions",
        question: "Comment valider les questions des grilles théoriques ?",
        icon: ListChecks,
        route: "/espace-animateur",
        targetSelector: '[data-testid="tab-revue-caces"]',
        description:
          "Les 4 grilles de 100 questions vrai/faux de l'épreuve théorique R489 : pour chaque question, cliquez sur « Correcte » ou « À corriger » (avec votre remarque). Vos avis sont enregistrés au fur et à mesure ; « Envoyer mes remarques à l'équipe » quand vous avez fini. Les questions modifiées reviennent dans « À revoir ».",
      },
      {
        title: "Planning : choisir vos dates",
        question: "Comment choisir mes dates de session ?",
        icon: CalendarCheck,
        route: "/espace-animateur",
        targetSelector: '[data-testid="tab-planning"]',
        description:
          "Chaque session CACES® a une place « Formateur » et une place « Testeur ». Cliquez sur « Me placer » sur les sessions qui vous conviennent. Rappel R489 : le testeur ne fait pas passer l'examen aux candidats qu'il a lui-même formés.",
      },
      {
        title: "Vos sessions",
        question: "Comment ouvrir une session le jour J ?",
        icon: Calendar,
        route: "/espace-animateur",
        targetSelector: '[data-testid="animateur-sessions"]',
        description:
          "Vos sessions s'ouvrent le jour même 30 minutes avant le début (8h30 au plus tard, 7h30 pour une session CACES® de 8h) et se ferment 45 minutes après la fin (16h45 au plus tôt). L'équipe TDL ou l'Admin CACES peut les ouvrir plus tôt. Une session CACES® ouvre sa fiche : onglets Candidats (le point sur chaque candidat), Émargement (signature à l'écran, dépôt de la feuille papier signée), Examens (Théorie, Pratique, Examen d'adéquation — 10 candidats maximum) et Documents. Les sessions passées restent consultables dans « Archives ».",
      },
      {
        title: "Candidats : corriger un nom",
        question: "Comment corriger le nom ou le prénom d'un candidat ?",
        icon: UserPlus,
        route: "/espace-animateur",
        targetSelector: '[data-testid="animateur-sessions"]',
        description:
          "Dans la session, onglet « Candidats » (ouvert par défaut) : la liste des candidats de la session. Si un nom ou un prénom est mal orthographié, « Corriger nom / prénom » le modifie avant l'édition des documents et des cartes — vérifiez avec la pièce d'identité. Un candidat absent de la liste ? Prévenez l'équipe TDL.",
      },
      {
        title: "Examen d'adéquation du chariot",
        question: "Comment faire l'examen d'adéquation du chariot ?",
        icon: SteeringWheel,
        route: "/espace-animateur",
        targetSelector: '[data-testid="animateur-sessions"]',
        description:
          "Chaque jour d'épreuve pratique, avant de commencer : onglet « Examen d'adéquation », cochez la liste de contrôle du chariot (documents, état, équipements). « Chariot apte — enregistrer » archive un PDF à votre nom ; en cas de problème, « Chariot non apte ».",
      },
      {
        title: "Épreuve théorique (papier)",
        question: "Comment se passe l'épreuve théorique ?",
        icon: Exam,
        route: "/espace-animateur",
        targetSelector: '[data-testid="animateur-sessions"]',
        description:
          "Le jour de l'examen théorique uniquement, « Générer les questionnaires » apparaît dans l'onglet « Théorie » : une copie par candidat, grille tirée au sort et questions mélangées. Imprimez questionnaires et corrigés, faites composer sur papier, puis « Corriger la copie » : la note et la réussite (70 % et la moyenne dans chaque thème) sont calculées automatiquement.",
      },
      {
        title: "Épreuve pratique (tablette)",
        question: "Comment remplir la grille d'épreuve pratique ?",
        icon: PenNib,
        route: "/espace-animateur",
        targetSelector: '[data-testid="animateur-sessions"]',
        description:
          "Onglet « Pratique », « Noter une épreuve pratique » ouvre la grille officielle de la catégorie (1A, 1B, 3, 5…) : notez chaque point pendant l'épreuve sur la tablette. Astuce : « Tout mettre au maximum, puis retirer les points ». Un point à zéro entraîne l'échec. « Enregistrer et archiver » produit le PDF à votre nom, avec votre signature.",
      },
      {
        title: "Cartes CACES®",
        question: "Comment éditer les cartes CACES® de mes candidats ?",
        icon: IdentificationCard,
        route: "/espace-animateur",
        targetSelector: '[data-testid="tab-cartes-caces"]',
        description:
          "Réservé au testeur : déclarez pour chaque candidat les catégories obtenues (Admis) ou non (Ajourné), enregistrez, puis « Générer la carte ». Possible le jour de l'examen et le lendemain ; ensuite, demandez l'autorisation à l'équipe TDL. Le signataire (TAFIAL Roddy, Directeur) est rempli automatiquement.",
      },
      {
        title: "Documents CACES",
        question: "Où retrouver les documents de mes épreuves ?",
        icon: Archive,
        route: "/espace-animateur",
        targetSelector: '[data-testid="tab-caces-docs"]',
        description:
          "Tous les documents produits lors de vos épreuves (questionnaires, corrigés, résultats, grilles pratiques, examens d'adéquation) sont archivés ici, à votre nom, et conservés par TDL.",
      },
      {
        title: "Mon dossier et ma signature",
        question: "Que dois-je compléter dans mon dossier ?",
        icon: Signature,
        route: "/espace-animateur",
        targetSelector: '[data-testid="tab-dossier"]',
        description:
          "Dans « Mon dossier », complétez vos informations et vos justificatifs ; dans « Ma signature », déposez votre signature une fois pour toutes : elle sert à signer les documents d'épreuve. Une question ? Contactez l'équipe TDL Formation.",
      },
    ],
  },
  {
    key: "admin",
    label: "Administrateur",
    roles: ["admin"],
    icon: Gear,
    description: "Pilotage complet : équipe, activité, paramètres, modèles PDF, marketing.",
    steps: [
      {
        title: "Tableau de bord",
        question: "Comment avoir une vue d'ensemble de l'activité ?",
        icon: TrendUp,
        route: "/admin",
        targetSelector: '[data-testid="kpi-grid"]',
        description: "Vue globale de l'activité : chiffres clés, inscriptions récentes, demandes de rappel en attente.",
      },
      {
        title: "Activité de l'équipe",
        question: "Comment mesurer la productivité de l'équipe ?",
        icon: TrendUp,
        route: "/admin/activite",
        targetSelector: '[data-testid="activity-page"]',
        description:
          "Productivité par employé (prospects traités, demandes de rappel, appels du jour, charge en attente). Cliquez sur un employé pour son activité détaillée : choisissez une période libre (du… au…), puis exportez — toutes les heures sont à l'heure de Paris.",
      },
      {
        title: "Employés",
        question: "Comment créer un compte pour un membre de l'équipe ?",
        icon: Users,
        route: "/admin/employees",
        targetSelector: '[data-testid="add-employee-btn"]',
        description:
          "Ce bouton crée un compte pour un membre de votre équipe : attribuez son rôle (agent admin, commercial, agent téléphonique, animateur...) et ses catégories/centres assignés — c'est ce qui détermine quels prospects et demandes de rappel chaque personne reçoit.",
      },
      {
        title: "Modèles PDF",
        question: "Comment créer un nouveau modèle de document ?",
        icon: FileText,
        route: "/admin/doc-templates",
        targetSelector: '[data-testid="new-tpl-btn"]',
        description:
          "Bibliothèque des modèles utilisés par la Bibliothèque PDF (attestations, contrats, conventions...). Réservé aux administrateurs : ce bouton crée un nouveau modèle pour toute l'équipe.",
      },
      {
        title: "Paramètres",
        question: "Où configurer email, paiement et intégrations techniques ?",
        icon: Gear,
        route: "/admin/settings",
        targetSelector: '[data-testid="settings-tabs"]',
        description:
          "Configuration technique : email (SMTP, secours Brevo), paiement Stripe, Analytics (un seul tag Google Analytics G-BX8G7G1CZS — n'en ajoutez pas un second ; les conversions « formulaire_inscription » et « appel » sont envoyées automatiquement), SEO, attestations, Trello, n8n. À ne modifier qu'en connaissance de cause.",
      },
      {
        title: "SMS",
        question: "Quels SMS partent et comment limiter le budget ?",
        icon: ChatText,
        route: "/admin/settings",
        targetSelector: '[data-testid="tab-sms"]',
        description:
          "Onglet SMS : interrupteur général et catégories d'envoi. Par défaut, seuls les liens de paiement et les rappels de session partent ; les autres catégories (relances, qualification…) s'activent ou se coupent ici selon le budget.",
      },
      {
        title: "Marketing",
        question: "Comment suivre le trafic et les conversions du site ?",
        icon: ChartBar,
        route: "/admin/marketing",
        targetSelector: '[data-testid="marketing-page"]',
        description:
          "Statistiques de trafic et de conversion du site public, campagnes email, automatisations de relance des prospects.",
      },
      {
        title: "Demandes de backlinks",
        question: "Comment lancer une campagne de demandes de backlinks ?",
        icon: LinkSimple,
        route: "/admin/marketing",
        targetSelector: '[data-testid="tab-backlinks"]',
        description:
          "Onglet Marketing → Backlinks : importez votre liste de sites (fichier Excel), puis pour chacun proposez un prix et des mots-clés et envoyez la demande par email directement depuis le dashboard — le statut (à contacter, demande envoyée, accepté...) est suivi automatiquement.",
      },
    ],
  },
];

// Seul l'admin voit les visites guidées de tous les profils (utile pour
// former/encadrer toute l'équipe) — tout autre rôle ne voit que son propre
// parcours dans le Centre d'aide, pas ceux des autres types de compte
// (employé, admission, commercial, animateur...), qui ne le concernent pas
// et n'apportent que de la confusion.
export function categoriesForRole(role) {
  const own = HELP_CATEGORIES.filter((c) => c.roles.includes(role));
  if (role !== "admin") return own;
  const others = HELP_CATEGORIES.filter((c) => !c.roles.includes(role));
  return [...own, ...others];
}

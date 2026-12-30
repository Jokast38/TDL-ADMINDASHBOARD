from dotenv import load_dotenv
from pathlib import Path
import os

ROOT_DIR = Path(__file__).parent.parent
load_dotenv(ROOT_DIR / '.env')

MONGO_URL = os.environ['MONGO_URL']
DB_NAME = os.environ['DB_NAME']
COOKIE_SECURE = os.environ.get("COOKIE_SECURE", "false").lower() == "true"
JWT_SECRET = os.environ['JWT_SECRET']
JWT_ALGORITHM = "HS256"
APP_NAME = os.environ.get('APP_NAME', 'tdl-formation')

WORDPRESS_USER = os.getenv("WORDPRESS_USER")
WORDPRESS_SITE = os.getenv("WORDPRESS_SITE")
WORDPRESS_APP_PASSWORD = os.getenv("WORDPRESS_APP_PASSWORD")
WORDPRESS_SITE_K = os.getenv("WORDPRESS_SITE_K")
WORDPRESS_APP_PASSWORD_K = os.getenv("WORDPRESS_APP_PASSWORD_K")
WPCOM_CLIENT_ID = os.getenv("WORDPRESS_CLIENT_ID")
WPCOM_CLIENT_SECRET = os.getenv("WORDPRESS_CLIENT_SECRET")

GA4_PROPERTY_ID = os.getenv("GA4_PROPERTY_ID")
GA4_PROPERTY_ID_K = os.getenv("GA4_PROPERTY_ID_K")
GA4_SERVICE_ACCOUNT_PATH = os.getenv("GA4_SERVICE_ACCOUNT_PATH")
# On hosts without a local key file (e.g. Render), paste the full JSON key as an env var instead.
GA4_SERVICE_ACCOUNT_JSON = os.getenv("GA4_SERVICE_ACCOUNT_JSON")

GOOGLE_PLACES_API_KEY = os.getenv("GOOGLE_PLACES_API_KEY")
GOOGLE_PLACE_ID = os.getenv("GOOGLE_PLACE_ID")

# Agents IA (Limova) — la clé peut être posée ici en env (serveur) ou dans
# Paramètres → Limova (db.settings) ; ce dernier a priorité s'il est renseigné.
LIMOVA_API_KEY = os.getenv("LIMOVA_API_KEY")

# API publique TDL Brain (api/v1/apprenants) - page E-learning du dashboard
# (26/11/2026) : lister/activer les comptes e-learning, inscrire manuellement. Clé
# générée depuis /admin/api-keys sur TDL Brain (voir lib/apiKeys.ts côté TDL Brain).
# URL canonique "www.app..." obligatoire : "app.tdl-formation.fr" (sans www) répond en
# redirection 307 vers "www.app.tdl-formation.fr", et `requests` retire l'en-tête
# Authorization lors d'une redirection vers un autre host (comportement volontaire de
# sécurité de la lib) - la clé API "disparaissait" silencieusement avant cette correction.
TDL_BRAIN_API_URL = os.getenv("TDL_BRAIN_API_URL", "https://www.app.tdl-formation.fr")
TDL_BRAIN_API_KEY = os.getenv("TDL_BRAIN_API_KEY")

# Sens inverse de TDL_BRAIN_API_KEY ci-dessus (04/12/2026) : ici c'est TDL Brain qui
# appelle LE CRM (lib/crmStageSync.ts côté TDL Brain) pour lire les dates de stages
# physiques à mutualiser avec le planning visio - secret dédié, jamais le même que
# TDL_BRAIN_API_KEY qui va dans l'autre sens.
CRM_SYNC_SECRET = os.getenv("CRM_SYNC_SECRET")

# Paiement des inscriptions (formations non éligibles CPF) — mêmes priorités :
# Paramètres → Stripe (db.settings) prioritaire si renseigné, sinon ces env vars.
# Boîte de messagerie interne (Messagerie du dashboard) — distincte du SMTP
# de secours (SMTP_HOST/administration@) utilisé par services/email.py pour
# les envois automatiques : ce compte (contact@) sert la messagerie type
# Gmail (réception IMAP + envoi/archivage SMTP) consultée depuis l'admin.
IMAP_HOST = os.getenv("IMAP_HOST")
IMAP_PORT = int(os.getenv("IMAP_PORT", "993"))
SMTP2_HOST = os.getenv("SMTP2_HOST")
SMTP2_PORT = int(os.getenv("SMTP2_PORT", "465"))
MAILBOX_USER = os.getenv("MAILBOX_USER")
MAILBOX_PASSWORD = os.getenv("MAILBOX_PASSWORD")

# Seule adresse validée comme expéditeur chez Brevo (contact@tdl-formation.fr
# ne l'est pas) : les mails partis par Brevo l'utilisent, avec l'adresse
# habituelle en Reply-To pour que les réponses arrivent au même endroit.
BREVO_SENDER_EMAIL = os.getenv("BREVO_SENDER_EMAIL", "tdlparisformation@gmail.com")

STRIPE_SECRET_KEY = os.getenv("STRIPE_SECRET_KEY")
STRIPE_PUBLISHABLE_KEY = os.getenv("STRIPE_PUBLISHABLE_KEY")
STRIPE_WEBHOOK_SECRET = os.getenv("STRIPE_WEBHOOK_SECRET")

# Meta Pixel + Conversions API (CAPI) — le pixel navigateur (frontend) peut
# être bloqué par un ad-blocker ; l'envoi serveur via l'API token est le
# doublon fiable pour les événements de conversion (Purchase notamment).
# META_PIXEL_ID sert aussi de valeur par défaut si Paramètres > Pixel ID (db.settings)
# n'a pas encore été renseigné manuellement.
META_PIXEL_ID = os.getenv("META_PIXEL_ID")
META_API_TOKEN = os.getenv("META_API_TOKEN")
META_PIXEL_TEST_ID = os.getenv("META_PIXEL_TEST_ID")  # renseigné = events visibles dans l'onglet "Test Events" sans polluer les stats prod

# Récupération des leads Meta Lead Ads (formulaires publicitaires "instant
# form") — distinct du Pixel/CAPI ci-dessus qui ne fait que du tracking de
# conversion sortant. Ici on reçoit les leads entrants via webhook.
# META_APP_SECRET : App Secret de l'app Meta (Réglages de l'app > Basique)
#   — sert à vérifier la signature X-Hub-Signature-256 de chaque webhook.
# META_WEBHOOK_VERIFY_TOKEN : chaîne arbitraire choisie ici, à recopier telle
#   quelle dans la configuration du webhook côté Meta (vérification initiale).
# META_PAGE_ACCESS_TOKEN : jeton d'accès Page avec la permission
#   leads_retrieval — sert à appeler l'API Graph pour récupérer le détail
#   de chaque lead (le webhook ne transmet que son identifiant).
META_APP_SECRET = os.getenv("META_APP_SECRET")
META_WEBHOOK_VERIFY_TOKEN = os.getenv("META_WEBHOOK_VERIFY_TOKEN")
META_PAGE_ACCESS_TOKEN = os.getenv("META_PAGE_ACCESS_TOKEN")

# Intégration Meta "Prospects qualifiés" (CRM integration, API Conversions) —
# distincte de tout ce qui précède : celle-ci ENVOIE à Meta les changements
# de statut d'un prospect dans notre CRM (contacté, qualifié, inscrit...)
# pour que Meta sache quels leads se sont réellement convertis et optimise
# la diffusion des pubs en conséquence (Gestionnaire d'événements > Prospects
# qualifiés). META_LEAD_LINK_ACCESS_TOKEN et META_CRM_DATASET_ID viennent de
# l'écran "Configurer l'intégration" de ce dataset côté Meta.
META_LEAD_LINK_ACCESS_TOKEN = os.getenv("META_LEAD_LINK_ACCESS_TOKEN")

# WhatsApp Cloud API (messages importants à l'apprenant, en plus du mail —
# voir services/whatsapp.py). Le jeton doit avoir les droits
# whatsapp_business_messaging et whatsapp_business_management ; à défaut de
# META_WHATSAPP_TOKEN, META_API_TOKEN est utilisé. Sans
# META_WHATSAPP_PHONE_NUMBER_ID, le premier numéro du compte est retenu.
META_WHATSAPP_BUSINESS_ACCOUNT_ID = os.getenv("META_WHATSAPP_BUSINESS_ACCOUNT_ID")
META_WHATSAPP_PHONE_NUMBER_ID = os.getenv("META_WHATSAPP_PHONE_NUMBER_ID")
META_WHATSAPP_TOKEN = os.getenv("META_WHATSAPP_TOKEN") or META_API_TOKEN
META_CRM_DATASET_ID = os.getenv("META_CRM_DATASET_ID", "1394070676160616")

# Notifications push navigateur (Web Push / VAPID).
VAPID_PRIVATE_KEY = os.getenv("VAPID_PRIVATE_KEY")
VAPID_PUBLIC_KEY = os.getenv("VAPID_PUBLIC_KEY")
VAPID_CLAIM_EMAIL = os.getenv("VAPID_CLAIM_EMAIL", "mailto:contact@tdl-formation.fr")

# Chatbot commercial — Ollama hébergé (ollama.com), modèle Mistral Nemo 12B.
OLLAMA_HOST = os.getenv("OLLAMA_HOST", "https://ollama.com")
OLLAMA_API_KEY = os.getenv("OLLAMA_API_KEY")
OLLAMA_MODEL = os.getenv("OLLAMA_MODEL", "gemma4:31b")

STORAGE_URL = "https://integrations.emergentagent.com/objstore/api/v1/storage"
EMERGENT_LLM_KEY = os.environ.get("EMERGENT_LLM_KEY")

# Stockage des fichiers (photos, PDF, signatures...) sur Supabase Storage
# depuis le 2026-11-04 : la clé Emergent n'est plus active. Emergent ne sert
# plus qu'à relire les fichiers déposés avant (voir core/storage.py).
SUPABASE_URL = (os.getenv("SUPABASE_URL") or "").rstrip("/")
SUPABASE_SERVICE_ROLE_KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY")
SUPABASE_STORAGE_BUCKET = os.getenv("SUPABASE_STORAGE_BUCKET", "tdl-admin")

# URL publique du backend, utilisée pour construire des liens absolus dans les
# emails envoyés (ex: pixel de tracking d'ouverture) — un email ouvert dans
# une boîte mail externe ne peut pas pointer vers "localhost".
PUBLIC_BACKEND_URL = os.environ.get("PUBLIC_BACKEND_URL", "https://tdl-admindashboard.onrender.com")

# Adresse publique et durable des images du site (blog, formations), servies
# depuis Supabase Storage par /api/blog/images/… (2026-12-14) : toujours le
# domaine du site, jamais l'hôte Render ni localhost, pour que les adresses
# écrites dans les articles ne changent plus si l'hébergeur change.
PUBLIC_IMAGES_API_URL = os.environ.get("PUBLIC_IMAGES_API_URL", "https://api.tdl-formation.fr").rstrip("/")

# URL publique du FRONTEND, utilisée pour construire les liens absolus envoyés
# par email (connexion, réinitialisation de mot de passe...). En local ce sera
# http://localhost:3000 (à définir dans .env) ; en prod, le domaine change
# potentiellement — un seul endroit à mettre à jour, jamais de lien codé en dur
# qui finirait en 404 après un changement de nom de domaine.
PUBLIC_FRONTEND_URL = os.environ.get("PUBLIC_FRONTEND_URL", "https://www.tdl-formation.fr").rstrip("/")

# Permission groups
ROLES_ALL_STAFF = ("admin", "employe", "animateur", "responsable_admission", "agent_admin", "commercial", "responsable_commercial", "agent_telephonique")
ROLES_ADMIN_STAFF = ("admin", "responsable_admission", "agent_admin")
ROLES_DOSSIERS_MGMT = ("admin", "employe", "responsable_admission", "agent_admin", "agent_telephonique")
ROLES_DOCS_VIEW = ("admin", "employe", "responsable_admission", "agent_admin")
ROLES_ANIMATEUR_PLUS = ("admin", "animateur")

# Interrupteurs pour un serveur LOCAL branché sur une copie des données
# (2026-11-05 : un serveur local sur la copie Supabase a renvoyé de vraies
# relances « Documents manquants » à des élèves déjà relancés par la prod).
# À ne JAMAIS mettre sur Render.
#   DISABLE_BACKGROUND_JOBS=1 : aucune tâche automatique (relances, rappels, synchros)
#   DISABLE_OUTBOUND=1        : aucun email/SMS/WhatsApp/push réellement envoyé (journalisés "mocked"/"disabled")
def _flag(name: str) -> bool:
    return (os.getenv(name) or "").strip().lower() in ("1", "true", "yes", "oui")


BACKGROUND_JOBS_DISABLED = _flag("DISABLE_BACKGROUND_JOBS")
OUTBOUND_DISABLED = _flag("DISABLE_OUTBOUND")
# Ouverture/fermeture de l'accès formateur à une session et émargement depuis
# la page Sessions de formation (core/session_access.py) — mêmes rôles que
# l'accès à cette page (frontend Layout.jsx), plus agent_admin.
ROLES_SESSIONS_CONTROL = ("admin", "responsable_admission", "agent_admin", "agent_telephonique")
# Corriger les formateurs placés sur une session (2026-11-12) : toute l'équipe
# admin, employés compris ; la modification complète reste aux admins.
ROLES_FORMATEURS_EDIT = (*ROLES_SESSIONS_CONTROL, "employe")
# Suppression d'une session (2026-12-28) : la responsable d'admission gère les formations.
ROLES_SESSIONS_DELETE = ("admin", "responsable_admission")
ROLES_LEADS = ("admin", "employe", "responsable_admission", "agent_admin", "commercial", "responsable_commercial", "agent_telephonique")
# Espace dédié aux agents téléphoniques (Bouchra/Lydia/Lina...) — centre
# d'appel kanban, demande de documents, RDV. Rôle restreint : voir
# ROLES_LEADS pour les endpoints /leads (déjà scopés par agent ci-dessous),
# et ce groupe pour l'accès à la page et aux stats dédiées.
ROLES_CALL_CENTER = ("admin", "responsable_admission", "agent_telephonique")

# Les agents téléphoniques gèrent VTC/Taxi, Récupération de points, ECSR et
# CACES — jamais le SSIAP (équipe dédiée séparée). Règle métier appliquée
# même si `assigned_categories` n'est pas configuré sur le profil employé
# (voir effective_assigned_categories ci-dessous) — demande du 2026-10-16.
AGENT_TEL_ALLOWED_CATEGORIES = ("VTC_TAXI", "PERMIS", "ECSR", "CACES")


def effective_assigned_categories(user: dict) -> list:
    """Catégories de formation que cet utilisateur est autorisé à voir
    (leads, apprenants, notifications...). Liste vide = pas de restriction
    (voit tout), SAUF pour un agent_telephonique qui ne doit jamais voir le
    SSIAP : si son profil n'a pas de restriction explicite, on lui applique
    quand même le périmètre par défaut du rôle plutôt que de le laisser tout
    voir ; s'il a une restriction explicite, elle est recoupée avec le
    périmètre autorisé pour ne jamais laisser passer SSIAP par erreur."""
    assigned = list(user.get("assigned_categories") or [])
    # La fenêtre « Formations attribuées » (page Employés) ne règle que les
    # couples cours + centre : un cours ajouté là doit aussi ouvrir ses
    # inscrits et ses leads (Bouchra + CACES, 2026-12-30).
    for a in user.get("assigned_training_assignments") or []:
        c = a.get("category")
        if c and c not in assigned:
            assigned.append(c)
    if user.get("role") == "agent_telephonique":
        if assigned:
            return [c for c in assigned if c in AGENT_TEL_ALLOWED_CATEGORIES]
        return list(AGENT_TEL_ALLOWED_CATEGORIES)
    return assigned

# Colonnes du kanban du Centre d'appel, dans l'ordre d'affichage — doit rester
# synchronisé avec frontend/src/pages/CentreAppel.jsx (PIPELINE_COLUMNS).
# Regroupement des valeurs brutes de `lead.source` (très nombreuses — un
# import Excel crée un libellé distinct par onglet mensuel, ex:
# "import_xlsx_tdl_JANVIER 26") en quelques origines lisibles, pour les
# onglets du Centre d'appel (CentreAppel.jsx) et les stats "par origine"
# (voir routers/stats.py). Même logique reproduite côté frontend
# (CentreAppel.jsx canonicalizeOrigin) — dupliquée faute de pouvoir partager
# du code entre Python et JS, à garder synchronisée si une origine change.
def canonicalize_lead_origin(source: str) -> str:
    s = (source or "").lower()
    if not s:
        return "autre"
    if s.startswith("meta"):
        return "meta"
    if s == "cosmosia":
        return "cosmosia"
    # Formulaires du site (contact, bulle, chatbot, offre fidélité) — avant le
    # 2026-11-30 seuls contact_page / contact_bubble étaient rangés ici, les
    # autres tombaient dans « Autre ».
    if s in ("contact_page", "contact_bubble", "contact_form", "chatbot") or s.startswith("offre_fidelite"):
        return "site_web"
    if s == "manuel":
        return "manuel"
    # Prospects créés depuis une inscription sans prospect (2026-12-16,
    # services/lead_inscription_sync.py).
    if s == "inscription_sur_place":
        return "sur_place"
    if s == "inscription_site":
        return "site_web"
    if s == "inscription":
        return "ex_inscription"
    if "vtc_taxi" in s:
        return "vtc_taxi_excel"
    if s.startswith("import_xlsx") or s.startswith("import_json"):
        return "import_excel"
    return "autre"


ORIGIN_LABELS = {
    "meta": "Meta Ads", "cosmosia": "Cosmosia", "site_web": "Site web",
    "manuel": "Manuel", "ex_inscription": "Ex-inscription", "sur_place": "Sur place",
    "vtc_taxi_excel": "VTC/Taxi (Excel)", "import_excel": "Import Excel", "autre": "Autre",
}

PIPELINE_STATUS_LABELS = {
    "formulaire_rempli": "Formulaire Rempli",
    "lead_entrant_sans_rdv": "Lead Entrant Sans RDV",
    "a_recontacter": "A recontacter (dans la journée)",
    "premiere_relance": "Première relance faite",
    "deuxieme_relance": "Deuxième relance faite",
    "troisieme_relance": "Troisième relance faite",
    "pas_de_reponse": "Pas de réponse",
    "lead_tiede": "Lead tiède",
    "poubelle": "Poubelle",
}
# Tous les employés internes (bureau) — pas les animateurs, qui ont leur
# propre espace dédié (/espace-animateur) et pas accès au reste du dashboard.
ROLES_MAILBOX = ROLES_LEADS
ROLES_TEAM_MGMT = ("admin", "responsable_commercial")
ROLES_KAMI_STREET = ("admin", "employe", "commercial", "responsable_commercial")

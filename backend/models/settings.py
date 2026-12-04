from typing import Optional
from pydantic import BaseModel


class SettingsIn(BaseModel):
    """Tous les champs sont Optional[...] = None (et non des chaînes vides) :
    PUT /settings ne met à jour que les champs réellement envoyés, pour ne
    jamais écraser silencieusement le reste de la config (ex: un appel qui
    n'envoie que 2 champs ne doit pas réinitialiser les autres)."""
    stripe_public_key: Optional[str] = None
    stripe_secret_key: Optional[str] = None
    stripe_webhook_secret: Optional[str] = None
    email_provider: Optional[str] = None
    email_api_key: Optional[str] = None
    email_from: Optional[str] = None
    smtp_host: Optional[str] = None
    smtp_port: Optional[int] = None
    smtp_user: Optional[str] = None
    smtp_password: Optional[str] = None
    smtp_tls: Optional[bool] = None
    resend_fallback_api_key: Optional[str] = None
    brevo_fallback_api_key: Optional[str] = None
    # SMS transactionnel (Brevo) — canal de secours pour les liens de paiement
    # et relances importantes quand l'email n'arrive pas. Réutilise la clé API
    # Brevo déjà configurée pour l'email (email_api_key si provider="brevo",
    # sinon brevo_fallback_api_key) — voir services/sms.py.
    sms_enabled: Optional[bool] = None
    sms_sender: Optional[str] = None
    # Types de SMS activés un par un (voir services/sms.py:SMS_CATEGORIES).
    sms_categories: Optional[dict] = None
    # Passerelle SMS personnelle pour les campagnes (services/smsgate.py) :
    # téléphone Android + cloud SMS Gate, gratuit, indépendant de Brevo.
    smsgate_url: Optional[str] = None
    smsgate_user: Optional[str] = None
    smsgate_password: Optional[str] = None
    smsgate_webhook_secret: Optional[str] = None
    # Clé sk_... du serveur SMS personnel (SMS-SERVER) : si renseignée, les
    # campagnes passent par ce serveur (smsgate_url = son adresse publique).
    smsgate_api_key: Optional[str] = None
    sms_campaign_prefix: Optional[str] = None
    sms_campaign_stop_text: Optional[str] = None
    sms_campaign_daily_cap: Optional[int] = None
    # Relances automatiques « documents manquants » aux apprenants (email +
    # WhatsApp). Désactivées tant que les dossiers sont complétés sur place
    # (demande du 2026-11-10) : absent ou False = pas de relance.
    doc_reminders_enabled: Optional[bool] = None
    # Débit d'envoi (services/email_rate.py, demande du 2026-11-12) : envois
    # par minute (28 max, limite o2switch 30/min pour tout le domaine), part
    # réservée aux emails importants, plafond horaire du marketing.
    smtp_rate_per_minute: Optional[int] = None
    # Expéditeurs par type d'email (services/email.py, demande du 2026-11-12) :
    # même mot de passe SMTP que la boîte principale. Vide = boîte principale.
    email_from_equipe: Optional[str] = None
    email_from_marketing: Optional[str] = None
    # Mot de passe commun des boîtes dédiées (vide = variable MAILBOX_PASSWORD).
    smtp_password_dedie: Optional[str] = None
    smtp_reserve_transactional: Optional[int] = None
    marketing_per_hour: Optional[int] = None
    # Relances aux formateurs : pièces de leur dossier et convention à signer
    # (absent ou False = pas de relance, demande du 2026-11-10).
    formateur_doc_reminders_enabled: Optional[bool] = None
    # Emails automatiques à l'équipe coupés (core/emails_equipe.py, 2026-11-30).
    emails_equipe_off: Optional[list] = None
    # IDs (db.users.id) choisis par l'admin pour recevoir email + push à
    # chaque nouvelle inscription, en plus du routage habituel par catégorie
    # (services/staff_notify.py::notify_public_inscription) — demande du
    # 2026-12-04 : liste explicite, pas basée sur le rôle/la catégorie.
    inscription_notify_user_ids: Optional[list] = None
    # Même principe que ci-dessus mais pour les nouveaux comptes e-learning TDL Brain
    # (site public, Uber, import...) - voir routers/elearning.py::notify_new_elearning_candidate,
    # appelée par TDL Brain (lib/candidateNotifications.ts) à chaque nouveau candidat.
    elearning_notify_user_ids: Optional[list] = None
    n8n_webhook_inscription: Optional[str] = None
    n8n_webhook_dossier: Optional[str] = None
    n8n_webhook_payment: Optional[str] = None
    trello_board_id: Optional[str] = None
    google_analytics_id: Optional[str] = None
    plausible_domain: Optional[str] = None
    meta_pixel_id: Optional[str] = None
    meta_conversion_api_token: Optional[str] = None
    public_base_url: Optional[str] = None
    limova_api_key: Optional[str] = None
    limova_phone_agent_id: Optional[str] = None
    limova_marketing_agent_id: Optional[str] = None

    # Attestation de suivi de stage de récupération de points (voir
    # services/pdf.py:generate_stage_recup_points_attestation) — identité du
    # centre + signataires par défaut (directeur, psychologue). La signature
    # de l'animateur BAFM n'est pas ici : elle vient de son propre compte
    # (voir POST /me/signature), assignée dynamiquement via le stage.
    attestation_centre_nom: Optional[str] = None
    attestation_centre_adresse: Optional[str] = None
    attestation_centre_ville: Optional[str] = None
    attestation_centre_siret: Optional[str] = None
    attestation_directeur_nom: Optional[str] = None
    attestation_agrement_numero: Optional[str] = None
    attestation_psychologue_nom: Optional[str] = None
    attestation_psychologue_numero: Optional[str] = None
    # Carte CACES® (services/pdf.py::generate_caces_card_pdf) : numéro de
    # certification de l'OTC inscrit dans la base INRS, imprimé au recto.
    caces_otc_numero_inrs: Optional[str] = None


class ChatIn(BaseModel):
    message: str
    session_id: Optional[str] = None
    context: Optional[str] = "general"

import asyncio
import os
import logging
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles
from starlette.middleware.cors import CORSMiddleware

from core.config import BACKGROUND_JOBS_DISABLED
from core.database import client, db
from core.security import hash_password
from core.storage import init_storage
from core.utils import now_iso

from routers import (
    auth, formations, inscriptions, documents, products,
    leads, employees, settings, dashboard, ai, blog,
    wordpress, stages, emargements, doc_templates, vtc_import,
    generated_docs, health, callback, tracking, reviews, chatbot, notifications,
    custom_email, lead_automations, limova, payments, push, reminders,
    company_documents, positioning_tests, backlinks, docs, places,
    exams, appointments, stage_attestations, modules, satisfaction, french_tests,
    mailbox, meta_leads, flash_offer, ocr_test, meta_lead_import,
    call_center, cosmosia_import, custom_payments, meta_crm_test, stats,
    pricing, caces, caces_exam, caces_sessions, caces_attestations, caces_cartes, formateur_planning, email_debit, sms_campaigns,
    elearning, demandes_pages, emargement_reouvertures, caces_theorie_en_ligne, dossier_attestations,
)
from routers.lead_automations import run_due_automations
from services.staff_notify import (
    send_pending_callback_reminders, send_daily_pending_dossiers_digest, send_document_reminders,
    send_weekly_admin_report, send_daily_leads_digest, send_session_reminders, send_appointment_reminders, send_formateur_dossier_reminders,
    send_call_appointment_reminders, send_rdv_sans_retour_notifications,
    send_convention_session_reminders,
    send_formateur_planning_reminders,
    send_pending_inscription_reminders,
    send_emargement_reminders,
    send_understaffed_session_alerts,
)
from services.appointment_notify import send_prospect_appointment_reminders
from services.candidate_automation import (
    send_convocations, send_auto_attestations, send_satisfaction_chaud, send_satisfaction_froid,
    send_review_requests, send_session_eve_reminders,
)

logging.basicConfig(level=logging.INFO, format='%(asctime)s - %(name)s - %(levelname)s - %(message)s')

app = FastAPI(title="TDL Formation API")

_cors_env = os.environ.get('CORS_ORIGINS') or 'https://www.tdl-formation.fr'
_allowed_origins = [o.strip().rstrip('/') for o in _cors_env.split(',') if o.strip()]

if _allowed_origins == ['*']:
    # A literal "*" cannot be combined with allow_credentials; use a regex that
    # reflects the actual request origin instead, so credentials still work.
    logging.getLogger(__name__).info("CORS: allowing all origins (regex mode, credentials-safe)")
    app.add_middleware(
        CORSMiddleware,
        allow_credentials=True,
        allow_origin_regex=r".*",
        allow_methods=["*"],
        allow_headers=["*"],
    )
else:
    logging.getLogger(__name__).info(f"CORS allow_origins = {_allowed_origins}")
    app.add_middleware(
        CORSMiddleware,
        allow_credentials=True,
        allow_origins=_allowed_origins,
        allow_methods=["*"],
        allow_headers=["*"],
    )

_PREFIX = "/api"
app.include_router(auth.router,           prefix=_PREFIX)
app.include_router(formations.router,     prefix=_PREFIX)
app.include_router(inscriptions.router,   prefix=_PREFIX)
app.include_router(documents.router,      prefix=_PREFIX)
app.include_router(products.router,       prefix=_PREFIX)
app.include_router(leads.router,          prefix=_PREFIX)
app.include_router(employees.router,      prefix=_PREFIX)
app.include_router(settings.router,       prefix=_PREFIX)
app.include_router(dashboard.router,      prefix=_PREFIX)
app.include_router(ai.router,             prefix=_PREFIX)
app.include_router(blog.router,           prefix=_PREFIX)
app.include_router(wordpress.router,      prefix=_PREFIX)
app.include_router(stages.router,         prefix=_PREFIX)
app.include_router(vtc_import.router,     prefix=_PREFIX)
app.include_router(emargements.router,    prefix=_PREFIX)
app.include_router(emargement_reouvertures.router, prefix=_PREFIX)
app.include_router(caces_theorie_en_ligne.router, prefix=_PREFIX)
app.include_router(doc_templates.router,  prefix=_PREFIX)
app.include_router(generated_docs.router, prefix=_PREFIX)
app.include_router(health.router,         prefix=_PREFIX)
app.include_router(callback.router,       prefix=_PREFIX)
app.include_router(tracking.router,       prefix=_PREFIX)
app.include_router(reviews.router,        prefix=_PREFIX)
app.include_router(chatbot.router,        prefix=_PREFIX)
app.include_router(notifications.router,  prefix=_PREFIX)
app.include_router(custom_email.router,   prefix=_PREFIX)
app.include_router(lead_automations.router, prefix=_PREFIX)
app.include_router(limova.router,         prefix=_PREFIX)
app.include_router(payments.router,       prefix=_PREFIX)
app.include_router(push.router,           prefix=_PREFIX)
app.include_router(reminders.router,      prefix=_PREFIX)
app.include_router(formateur_planning.router, prefix=_PREFIX)
app.include_router(company_documents.router, prefix=_PREFIX)
app.include_router(mailbox.router, prefix=_PREFIX)
app.include_router(flash_offer.router,    prefix=_PREFIX)
# Page de test OCR (expérimentale, admin uniquement) — voir routers/ocr_test.py
app.include_router(ocr_test.router,       prefix=_PREFIX)
# Page de test Meta CRM integration (expérimentale, admin uniquement) — voir routers/meta_crm_test.py
app.include_router(meta_crm_test.router,  prefix=_PREFIX)
app.include_router(meta_leads.router, prefix=_PREFIX)
app.include_router(custom_payments.router, prefix=_PREFIX)
app.include_router(meta_lead_import.router, prefix=_PREFIX)
app.include_router(call_center.router,    prefix=_PREFIX)
app.include_router(elearning.router,      prefix=_PREFIX)
app.include_router(cosmosia_import.router, prefix=_PREFIX)
app.include_router(pricing.router,         prefix=_PREFIX)
app.include_router(caces.router,           prefix=_PREFIX)
app.include_router(demandes_pages.router,  prefix=_PREFIX)
app.include_router(caces_sessions.router,  prefix=_PREFIX)  # avant caces_exam : /sessions/bilans
app.include_router(caces_exam.router,      prefix=_PREFIX)
app.include_router(caces_attestations.router, prefix=_PREFIX)
app.include_router(caces_cartes.router,    prefix=_PREFIX)
app.include_router(email_debit.router,     prefix=_PREFIX)
app.include_router(sms_campaigns.router,   prefix=_PREFIX)
app.include_router(positioning_tests.router, prefix=_PREFIX)
app.include_router(backlinks.router,      prefix=_PREFIX)
app.include_router(docs.router,           prefix=_PREFIX)
app.include_router(places.router,         prefix=_PREFIX)
app.include_router(stats.router,          prefix=_PREFIX)
app.include_router(exams.router,          prefix=_PREFIX)
app.include_router(appointments.router,   prefix=_PREFIX)
app.include_router(stage_attestations.router, prefix=_PREFIX)
app.include_router(dossier_attestations.router, prefix=_PREFIX)
app.include_router(modules.router,         prefix=_PREFIX)
app.include_router(satisfaction.router,    prefix=_PREFIX)
app.include_router(french_tests.router,    prefix=_PREFIX)

# Fichiers uploadés depuis l'admin (ex: images de couverture d'articles de blog),
# servis en statique — indépendant du service de stockage objet externe Emergent.
UPLOADS_DIR = Path(__file__).parent / "uploads"
UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
app.mount("/uploads", StaticFiles(directory=str(UPLOADS_DIR)), name="uploads")


async def _background_init():
    log = logging.getLogger(__name__)
    try:
        await db.users.create_index("email", unique=True)
        await db.users.create_index("id", unique=True)
        await db.formations.create_index("id", unique=True)
        await db.dossiers.create_index("id", unique=True)
        await db.inscriptions.create_index("id", unique=True)
        await db.products.create_index("id", unique=True)
        await db.orders.create_index("id", unique=True)
        await db.blog_posts.create_index("id", unique=True)
        await db.blog_posts.create_index("slug", unique=True)
        await db.stages.create_index("id", unique=True)
        await db.stages.create_index([("animateur_id", 1), ("date_debut", -1)])
        # Une signature par stagiaire, jour ET créneau (matin, midi, après-midi,
        # fin d'après-midi). L'ancien index sans le créneau refusait toute
        # signature après la première de la journée (erreur 500, « Erreur »
        # chez Wilfrid l'après-midi du 2026-12-28) : il est supprimé.
        try:
            await db.emargements.drop_index_on(
                [("stage_id", 1), ("inscription_id", 1), ("session_date", 1)], unique=True
            )
        except Exception as e:
            log.warning(f"Ancien index emargements non supprimé : {e}")
        await db.emargements.create_index(
            [("stage_id", 1), ("inscription_id", 1), ("session_date", 1), ("periode", 1)], unique=True
        )
        await db.doc_templates.create_index("id", unique=True)
        await db.generated_docs.create_index("id", unique=True)
        await db.generated_docs.create_index([("dossier_id", 1), ("generated_at", -1)])
        await db.leads.create_index("id", unique=True)
        await db.leads.create_index("email")
        await db.leads.create_index("phone")
        await db.leads.create_index("status")
        await db.leads.create_index("created_at")
        await db.callback_requests.create_index("id", unique=True)
        await db.callback_requests.create_index("created_at")
        await db.lead_automations.create_index("id", unique=True)
        await db.limova_campaigns.create_index("id", unique=True)
        await db.call_outcomes.create_index("call_id", unique=True)
        await db.push_subscriptions.create_index("endpoint", unique=True)
        await db.push_subscriptions.create_index("user_id")
        await db.leads.create_index("category")
        await db.leads.create_index("campaign")
        await db.commercial_calls.create_index("id", unique=True)
        await db.commercial_calls.create_index([("agent_id", 1), ("at", -1)])
        await db.commercial_calls.create_index("lead_id")
        await db.call_scripts.create_index("id", unique=True)
        await db.call_appointments.create_index("id", unique=True)
        await db.call_appointments.create_index([("commercial_id", 1), ("scheduled_at", 1)])
        await db.call_appointments.create_index("scheduled_at")
        await db.activity_log.create_index("id", unique=True)
        await db.activity_log.create_index([("user_id", 1), ("at", -1)])
        await db.activity_log.create_index("at")
        await db.user_sessions.create_index([("user_id", 1), ("date", 1)], unique=True)
        await db.user_sessions.create_index("date")
    except Exception as e:
        log.warning(f"Index creation: {e}")

    try:
        # Compte admin de départ (15/12/2026) : créé uniquement sur une base
        # vide (aucun admin) ET si ADMIN_EMAIL + ADMIN_PASSWORD sont fournis.
        # Avant, il était recréé avec « admin123 » si les variables manquaient,
        # et son mot de passe remis à celui du .env à chaque démarrage - ce qui
        # empêchait de renommer / changer le mot de passe de ce compte.
        admin_email = (os.environ.get("ADMIN_EMAIL") or "").strip().lower()
        admin_pwd = os.environ.get("ADMIN_PASSWORD") or ""
        if admin_email and admin_pwd and not await db.users.find_one({"role": "admin"}, {"_id": 0, "id": 1}):
            await db.users.insert_one({
                "id": str(uuid.uuid4()), "email": admin_email, "name": "Admin TDL",
                "role": "admin", "password_hash": hash_password(admin_pwd),
                "created_at": now_iso(), "active": True
            })

        if await db.formations.count_documents({}) == 0:
            seed_formations = [
                {"title": "CACES R489", "category": "CACES", "description": "Formation CACES R489, catégories 1B, 3 et 5 au choix : 790 € la catégorie, 1 190 € les 3.", "duration_hours": 21, "price": 790, "sessions_per_month": 4, "active": True, "image_url": "https://images.unsplash.com/photo-1532635026-d12867005472?w=800"},
                {"title": "CACES R486 Cat. B - Nacelle élévatrice", "category": "CACES", "description": "Formation conduite nacelle élévatrice multidirectionnelle.", "duration_hours": 21, "price": 650, "sessions_per_month": 3, "active": True, "image_url": "https://images.unsplash.com/photo-1532635026-d12867005472?w=800"},
                {"title": "Récupération points de permis", "category": "PERMIS", "description": "Stage agréé de récupération de 4 points sur 2 jours.", "duration_hours": 14, "price": 179, "sessions_per_month": 6, "active": True, "image_url": "https://images.unsplash.com/photo-1578041262130-633307b3bfd6?w=800"},
                {"title": "Permis B - Forfait complet", "category": "AUTO_ECOLE", "description": "Code + 20h de conduite, accompagnement ANTS inclus.", "duration_hours": 20, "price": 1290, "sessions_per_month": 8, "active": True, "image_url": "https://images.unsplash.com/photo-1578041262130-633307b3bfd6?w=800"},
                {"title": "SSIAP 1 - Agent de sécurité incendie", "category": "SSIAP", "description": "Formation initiale SSIAP 1 (67h) + examen.", "duration_hours": 67, "price": 720, "sessions_per_month": 2, "active": True, "image_url": "https://i.pinimg.com/1200x/6d/11/7f/6d117f705f858517efa814bb7f39f775.jpg"},
                {"title": "Formation VTC - Capacité professionnelle", "category": "VTC_TAXI", "description": "Préparation complète à l'examen VTC: théorique + conduite.", "duration_hours": 70, "price": 990, "sessions_per_month": 2, "active": True, "image_url": "https://images.unsplash.com/photo-1597260491619-bab87197869f?w=800"},
            ]
            for f in seed_formations:
                f["id"] = str(uuid.uuid4()); f["created_at"] = now_iso()
            await db.formations.insert_many(seed_formations)

        if await db.products.count_documents({}) == 0:
            seed_products = [
                {"name": "KAMI Urban Pro - Scooter électrique", "category": "scooter", "description": "Scooter urbain 45 km/h, autonomie 80 km, batterie amovible.", "price": 2490, "stock": 12, "active": True, "image_url": "https://images.unsplash.com/photo-1597260491619-bab87197869f?w=800"},
                {"name": "KAMI City - Vélo électrique pliant", "category": "velo", "description": "Vélo VAE pliant 250W, autonomie 60 km, 16kg.", "price": 1190, "stock": 24, "active": True, "image_url": "https://images.unsplash.com/photo-1571333250630-f0230c320b6d?w=800"},
                {"name": "KAMI Street X1 - Scooter sport", "category": "scooter", "description": "Scooter haute performance, accélération rapide, ABS.", "price": 3490, "stock": 6, "active": True, "image_url": "https://images.unsplash.com/photo-1597260491619-bab87197869f?w=800"},
            ]
            for p in seed_products:
                p["id"] = str(uuid.uuid4()); p["created_at"] = now_iso()
            await db.products.insert_many(seed_products)

        if await db.doc_templates.count_documents({}) == 0:
            await db.doc_templates.insert_many([
                {
                    "id": str(uuid.uuid4()), "nom": "Attestation de suivi de formation", "type_doc": "attestation",
                    "description": "Attestation simple de suivi remise au stagiaire en fin de formation.",
                    "contenu_html": "<h1>Attestation de suivi de formation</h1><p>Je soussigné(e) {{ animateur_nom }}, atteste que <b>{{ stagiaire_nom }}</b> a suivi la formation <b>{{ formation_titre }}</b> du {{ date_debut }} au {{ date_fin }} (durée : {{ duree }} heures) au sein de TDL Formation.</p><p>Fait à {{ ville }}, le {{ date_emission }}.</p>",
                    "variables": ["stagiaire_nom", "formation_titre", "date_debut", "date_fin", "duree", "animateur_nom", "ville", "date_emission"],
                    "actif": True, "created_at": now_iso(),
                },
                {
                    "id": str(uuid.uuid4()), "nom": "Convention de formation professionnelle", "type_doc": "convention",
                    "description": "Convention type entre l'organisme et le stagiaire.",
                    "contenu_html": "<h1>Convention de formation professionnelle</h1><p>Entre : <b>TDL Formation</b> et <b>{{ stagiaire_nom }}</b> ({{ stagiaire_email }}).</p><h2>Objet</h2><p>Formation : {{ formation_titre }} — {{ duree }} heures, du {{ date_debut }} au {{ date_fin }}.</p><h2>Tarif</h2><p>{{ prix }} € TTC.</p><h2>Lieu</h2><p>{{ lieu }}</p>",
                    "variables": ["stagiaire_nom", "stagiaire_email", "formation_titre", "duree", "date_debut", "date_fin", "prix", "lieu"],
                    "actif": True, "created_at": now_iso(),
                },
                {
                    "id": str(uuid.uuid4()), "nom": "Facture standard TDL", "type_doc": "facture",
                    "description": "Modèle de facture simple.",
                    "contenu_html": "<h1>Facture {{ numero }}</h1><p>Date : {{ date_emission }}</p><p>Client : {{ client_nom }} — {{ client_email }}</p><h2>Détail</h2><p>{{ description }} — {{ montant_ht }} € HT (TVA 20%) — Total TTC : <b>{{ montant_ttc }} €</b></p>",
                    "variables": ["numero", "date_emission", "client_nom", "client_email", "description", "montant_ht", "montant_ttc"],
                    "actif": True, "created_at": now_iso(),
                },
            ])
    except Exception as e:
        log.warning(f"Seeding: {e}")


async def _automations_loop():
    """Vérifie toutes les heures les règles de relance automatique actives et
    envoie celles arrivées à échéance. Boucle en process : sur le plan gratuit
    Render, le service peut s'endormir après inactivité, auquel cas la boucle se
    met en pause — /api/leads/automations/run-due permet un déclenchement manuel
    ou via un cron externe pour ne pas dépendre uniquement de cette boucle."""
    log = logging.getLogger(__name__)
    while True:
        try:
            sent = await run_due_automations()
            if sent:
                log.info(f"Relances automatiques : {sent} email(s) envoyé(s)")
        except Exception as e:
            log.warning(f"Relances automatiques : erreur — {e}")
        await asyncio.sleep(3600)


async def _email_campaigns_loop():
    """Toutes les 2 min, envoie la suite des campagnes en file d'attente,
    dans le plafond horaire du marketing (services/email_campaigns.py)."""
    from services.email_campaigns import process_campaigns
    from services.email_rate import cleanup_old_buckets
    log = logging.getLogger(__name__)
    while True:
        try:
            sent = await process_campaigns()
            if sent:
                log.info(f"Campagnes email : {sent} email(s) envoyé(s)")
            await cleanup_old_buckets()
        except Exception as e:
            log.warning(f"Campagnes email : erreur — {e}")
        await asyncio.sleep(120)


async def _sms_campaigns_loop():
    """Toutes les 2 min : confie à la passerelle SMS (téléphone) la suite des
    campagnes SMS, puis met à jour les statuts (services/sms_campaigns.py)."""
    from services.sms_campaigns import poll_statuses, process_campaigns
    log = logging.getLogger(__name__)
    while True:
        try:
            sent = await process_campaigns()
            if sent:
                log.info(f"Campagnes SMS : {sent} SMS confié(s) à la passerelle")
            await poll_statuses()
        except Exception as e:
            log.warning(f"Campagnes SMS : erreur — {e}")
        await asyncio.sleep(120)


async def _callback_reminders_loop():
    """Toutes les 4h, relance par email/push le personnel assigné pour chaque
    demande de rappel encore non traitée depuis plus d'1h. Même limite que
    _automations_loop sur le plan gratuit Render (le service peut dormir) —
    POST /api/reminders/callbacks/run permet un déclenchement manuel/cron."""
    log = logging.getLogger(__name__)
    while True:
        try:
            notified = await send_pending_callback_reminders()
            if notified:
                log.info(f"Rappels demandes de rappel : {notified} employé(s) notifié(s)")
        except Exception as e:
            log.warning(f"Rappels demandes de rappel : erreur — {e}")
        await asyncio.sleep(4 * 3600)


async def _payment_sync_loop():
    """Filet de sécurité : toutes les 15 min, relit sur Stripe le statut de
    toute inscription restée bloquée en 'processing'/'pending' (webhook qui
    n'a jamais atteint le backend — secret mal configuré, coupure réseau,
    retries Stripe épuisés). Sans cette boucle, un paiement confirmé par
    Stripe pouvait rester indéfiniment affiché comme non payé sur le
    dashboard tant que personne ne cliquait sur le bouton de synchronisation
    manuelle (voir POST /api/payments/{iid}/sync)."""
    log = logging.getLogger(__name__)
    while True:
        try:
            updated = await payments.sync_pending_stripe_payments()
            if updated:
                log.info(f"Synchronisation paiements Stripe : {updated} inscription(s) mise(s) à jour")
        except Exception as e:
            log.warning(f"Synchronisation paiements Stripe : erreur — {e}")
        # Après la relecture Stripe (un paiement tout juste fait compte) :
        # stages réservés sur le site et non payés le jour de la session →
        # session choisie retirée (services/reservations_non_payees.py).
        try:
            from services.reservations_non_payees import retirer_sessions_non_payees
            retirees = await retirer_sessions_non_payees()
            if retirees:
                log.info(f"Réservations non payées : {retirees} inscription(s) mise(s) à jour")
        except Exception as e:
            log.warning(f"Réservations non payées : erreur — {e}")
        # Qualification des prospects tirée des inscriptions (« En cours
        # d'inscription » / « Inscrit »), services/lead_inscription_sync.py.
        try:
            from services.lead_inscription_sync import synchroniser_tout
            changes = await synchroniser_tout()
            if changes:
                log.info(f"Synchro prospects ← inscriptions : {len(changes)} prospect(s) mis à jour")
        except Exception as e:
            log.warning(f"Synchro prospects ← inscriptions : erreur — {e}")
        await asyncio.sleep(15 * 60)


async def _payment_relances_loop():
    """Toutes les minutes : paiements en ligne ouverts depuis le site,
    vérifiés sur Stripe, et relance par email 5 min puis 24 h après en cas
    d'abandon (demande du 2026-11-27)."""
    log = logging.getLogger(__name__)
    from services.reservations_non_payees import relancer_paiements_abandonnes
    await asyncio.sleep(60)
    while True:
        try:
            n = await relancer_paiements_abandonnes()
            if n:
                log.info(f"Relances de paiement : {n} email(s) envoyé(s)")
        except Exception as e:
            log.warning(f"Relances de paiement : erreur — {e}")
        await asyncio.sleep(60)


async def _document_reminders_loop():
    """Toutes les 24h, relance par email les apprenants dont le dossier a des
    documents manquants (au plus 1 relance/72h par dossier, voir
    services/staff_notify.py) — section 1.3 du cahier des charges. Le
    personnel assigné à la catégorie reçoit la même relance en copie.
    POST /api/reminders/documents/run permet un déclenchement manuel/cron."""
    log = logging.getLogger(__name__)
    while True:
        try:
            notified = await send_document_reminders()
            if notified:
                log.info(f"Relances documents : {notified} apprenant(s) relancé(s)")
        except Exception as e:
            log.warning(f"Relances documents : erreur — {e}")
        await asyncio.sleep(24 * 3600)


_DOSSIERS_DIGEST_HOUR_UTC = 10  # 10h chaque matin (heure du serveur, UTC sur Render)


def _seconds_until_next_digest() -> float:
    now = datetime.now(timezone.utc)
    target = now.replace(hour=_DOSSIERS_DIGEST_HOUR_UTC, minute=0, second=0, microsecond=0)
    if target <= now:
        target += timedelta(days=1)
    return (target - now).total_seconds()


async def _daily_dossiers_digest_loop():
    """Envoie chaque matin à 10h (heure serveur) à chaque employé assigné un
    récapitulatif des dossiers d'inscription pas encore traités, avec les
    nouveaux mis en avant depuis le dernier envoi (voir
    send_daily_pending_dossiers_digest dans services/staff_notify.py). Un
    premier envoi a lieu immédiatement au démarrage du serveur, puis la
    boucle se cale sur 10h tous les jours suivants. Même limite que les
    autres boucles sur le plan gratuit Render (le service peut dormir) —
    POST /reminders/dossiers-digest/run permet un déclenchement manuel/cron."""
    log = logging.getLogger(__name__)
    try:
        # min_gap=6h : si le serveur redémarre plusieurs fois de suite
        # (déploiement, rechargement en dev), on ne renvoie pas un mail à
        # chaque redémarrage — seulement si le dernier envoi date vraiment.
        notified = await send_daily_pending_dossiers_digest(min_gap=timedelta(hours=6))
        if notified:
            log.info(f"Récap dossiers en attente (démarrage) : {notified} employé(s) notifié(s)")
    except Exception as e:
        log.warning(f"Récap dossiers en attente (démarrage) : erreur — {e}")
    while True:
        await asyncio.sleep(_seconds_until_next_digest())
        try:
            notified = await send_daily_pending_dossiers_digest(min_gap=timedelta(hours=12))
            if notified:
                log.info(f"Récap dossiers en attente : {notified} employé(s) notifié(s)")
        except Exception as e:
            log.warning(f"Récap dossiers en attente : erreur — {e}")


_WEEKLY_REPORT_SLOTS = [(5, 18), (0, 8)]  # (weekday, heure UTC) — samedi 18h, lundi 8h ; Python: lundi=0 ... dimanche=6


def _seconds_until_next_weekly_report() -> float:
    now = datetime.now(timezone.utc)
    candidates = []
    for weekday, hour in _WEEKLY_REPORT_SLOTS:
        days_ahead = (weekday - now.weekday()) % 7
        target = (now + timedelta(days=days_ahead)).replace(hour=hour, minute=0, second=0, microsecond=0)
        if target <= now:
            target += timedelta(days=7)
        candidates.append(target)
    return (min(candidates) - now).total_seconds()


async def _weekly_admin_report_loop():
    """Envoie aux comptes admin un compte-rendu de la semaine (fait / reste à
    faire) les samedis 18h et lundis 8h (heure serveur, UTC sur Render) — voir
    send_weekly_admin_report dans services/staff_notify.py."""
    log = logging.getLogger(__name__)
    while True:
        await asyncio.sleep(_seconds_until_next_weekly_report())
        try:
            notified = await send_weekly_admin_report()
            if notified:
                log.info(f"Compte-rendu hebdomadaire : {notified} admin(s) notifié(s)")
        except Exception as e:
            log.warning(f"Compte-rendu hebdomadaire : erreur — {e}")


_LEADS_DIGEST_HOUR_UTC = 19  # 19h chaque jour (fin de journée, heure serveur UTC sur Render)


def _seconds_until_next_leads_digest() -> float:
    now = datetime.now(timezone.utc)
    target = now.replace(hour=_LEADS_DIGEST_HOUR_UTC, minute=0, second=0, microsecond=0)
    if target <= now:
        target += timedelta(days=1)
    return (target - now).total_seconds()


async def _leads_digest_loop():
    """Envoie chaque jour à 19h (heure serveur) aux comptes admin le récap des
    prospects restant à traiter, par catégorie puis par campagne/compte — voir
    send_daily_leads_digest dans services/staff_notify.py.
    POST /api/reminders/leads-digest/run permet un déclenchement manuel/cron."""
    log = logging.getLogger(__name__)
    while True:
        await asyncio.sleep(_seconds_until_next_leads_digest())
        try:
            notified = await send_daily_leads_digest()
            if notified:
                log.info(f"Récap quotidien des prospects : {notified} admin(s) notifié(s)")
        except Exception as e:
            log.warning(f"Récap quotidien des prospects : erreur — {e}")


async def _session_reminders_loop():
    """Toutes les 24h, envoie un rappel aux apprenants inscrits et aux
    formateurs assignés pour chaque session commençant dans
    SESSION_REMINDER_DAYS_BEFORE jours (voir services/staff_notify.py)."""
    log = logging.getLogger(__name__)
    while True:
        try:
            notified = await send_session_reminders()
            if notified:
                log.info(f"Rappels de session : {notified} notification(s) envoyée(s)")
            from services.staff_notify import send_formateur_session_confirmations
            confirmes = await send_formateur_session_confirmations()
            if confirmes:
                log.info(f"Confirmations de session (formateurs, J-8) : {confirmes} envoyée(s)")
        except Exception as e:
            log.warning(f"Rappels de session : erreur — {e}")
        await asyncio.sleep(24 * 3600)


async def _understaffed_session_alerts_loop():
    """Toutes les 24h, alerte TOUT le personnel pour chaque session qui
    commence dans 10 jours et compte moins de 10 inscrits (voir
    services/staff_notify.py::send_understaffed_session_alerts)."""
    log = logging.getLogger(__name__)
    while True:
        try:
            notified = await send_understaffed_session_alerts()
            if notified:
                log.info(f"Alertes de sous-effectif : {notified} notification(s) envoyée(s)")
        except Exception as e:
            log.warning(f"Alertes de sous-effectif : erreur — {e}")
        await asyncio.sleep(24 * 3600)


async def _emargement_reminders_loop():
    """Toutes les 24h, relance le(s) formateur(s) d'une session dont aucun
    émargement n'a encore été enregistré pour la veille (voir
    services/staff_notify.py::send_emargement_reminders)."""
    log = logging.getLogger(__name__)
    while True:
        try:
            notified = await send_emargement_reminders()
            if notified:
                log.info(f"Rappels émargements : {notified} formateur(s) notifié(s)")
        except Exception as e:
            log.warning(f"Rappels émargements : erreur — {e}")
        await asyncio.sleep(24 * 3600)


async def _appointment_reminders_loop():
    """Toutes les 24h, envoie un rappel la veille de chaque rendez-vous
    réservé (voir services/staff_notify.py)."""
    log = logging.getLogger(__name__)
    while True:
        try:
            notified = await send_appointment_reminders()
            if notified:
                log.info(f"Rappels de rendez-vous : {notified} notification(s) envoyée(s)")
        except Exception as e:
            log.warning(f"Rappels de rendez-vous : erreur — {e}")
        await asyncio.sleep(24 * 3600)


async def _call_appointment_reminders_loop():
    """Toutes les 15 min, rappelle par email l'agent d'un appel programmé qui
    arrive dans l'heure (voir services/staff_notify.py) — fenêtre courte,
    contrairement aux RDV candidats rappelés la veille, car un appel
    commercial programmé est généralement pris le jour même."""
    log = logging.getLogger(__name__)
    while True:
        try:
            notified = await send_call_appointment_reminders()
            if notified:
                log.info(f"Rappels d'appels programmés : {notified} notification(s) envoyée(s)")
            # Rappel la veille au prospect (services/appointment_notify.py).
            notified = await send_prospect_appointment_reminders()
            if notified:
                log.info(f"Rappels de RDV aux prospects : {notified} envoyé(s)")
            # RDV de la veille sans résultat saisi, à partir de 9h.
            notified = await send_rdv_sans_retour_notifications()
            if notified:
                log.info(f"Rendez-vous sans retour : {notified} notification(s)")
            # Rappels téléphoniques planifiés arrivés à échéance (2026-11-24).
            from routers.call_center import send_rappels_dus
            notified = await send_rappels_dus()
            if notified:
                log.info(f"Rappels à passer : {notified} notification(s)")
        except Exception as e:
            log.warning(f"Rappels d'appels programmés : erreur — {e}")
        await asyncio.sleep(15 * 60)


async def _formateur_dossier_reminders_loop():
    """Toutes les 6h, relance les formateurs dont le dossier (documents +
    convention) approche ou dépasse le délai de 24h (voir
    services/staff_notify.py)."""
    log = logging.getLogger(__name__)
    while True:
        try:
            notified = await send_formateur_dossier_reminders()
            if notified:
                log.info(f"Rappels dossier formateur : {notified} notification(s) envoyée(s)")
        except Exception as e:
            log.warning(f"Rappels dossier formateur : erreur — {e}")
        await asyncio.sleep(6 * 3600)


async def _convention_session_reminders_loop():
    """Toutes les 24h, relance les formateurs dont la convention n'est pas
    signée alors qu'ils animent une session dans 10 jours ou moins (voir
    services/staff_notify.py)."""
    log = logging.getLogger(__name__)
    while True:
        try:
            notified = await send_convention_session_reminders()
            if notified:
                log.info(f"Rappels convention (session à venir) : {notified} notification(s) envoyée(s)")
        except Exception as e:
            log.warning(f"Rappels convention (session à venir) : erreur — {e}")
        await asyncio.sleep(24 * 3600)


async def _formateur_planning_reminders_loop():
    """Toutes les 24h, relance les formateurs qui n'ont choisi aucune date
    pour l'année suivante (voir services/staff_notify.py) — l'envoi lui-même
    reste hebdomadaire et limité au 1er août - 30 novembre."""
    log = logging.getLogger(__name__)
    while True:
        try:
            notified = await send_formateur_planning_reminders()
            if notified:
                log.info(f"Rappels planning formateurs : {notified} notification(s) envoyée(s)")
        except Exception as e:
            log.warning(f"Rappels planning formateurs : erreur — {e}")
        await asyncio.sleep(24 * 3600)


async def _pending_inscription_reminders_loop():
    """Toutes les heures, rappelle à l'équipe les inscriptions du site toujours
    pas traitées (voir services/staff_notify.py) — un seul rappel par
    inscription, envoyé aux horaires de l'équipe."""
    log = logging.getLogger(__name__)
    while True:
        try:
            notified = await send_pending_inscription_reminders()
            if notified:
                log.info(f"Rappels inscriptions non traitées : {notified} notification(s) envoyée(s)")
        except Exception as e:
            log.warning(f"Rappels inscriptions non traitées : erreur — {e}")
        await asyncio.sleep(3600)


async def _wordpress_auto_sync_loop():
    """Toutes les 15 min, si la synchro auto du blog est activée (bouton
    on/off dans AdminBlog.jsx, réglage wp_blog_auto_sync_enabled), importe en
    brouillon les nouveaux articles publiés sur WordPress. Le réglage est lu
    à chaque itération pour réagir sans redémarrage au toggle admin."""
    log = logging.getLogger(__name__)
    while True:
        try:
            settings = await db.settings.find_one({"id": "global"}, {"wp_blog_auto_sync_enabled": 1}) or {}
            if settings.get("wp_blog_auto_sync_enabled"):
                imported = await wordpress.auto_sync_wordpress_posts()
                if imported:
                    log.info(f"Synchro WordPress auto : {imported} article(s) importé(s)")
        except Exception as e:
            log.warning(f"Synchro WordPress auto : erreur — {e}")
        await asyncio.sleep(15 * 60)


async def _caces_cartes_envoi_loop():
    """Cartes CACES® envoyées 10 jours après les résultats (2026-12-11, voir
    services/caces_cartes_envoi.py). Vérifie toutes les 2 h, n'envoie qu'en
    journée (8 h – 20 h, heure de Paris)."""
    from datetime import datetime
    from zoneinfo import ZoneInfo
    from services.caces_cartes_envoi import envoyer_cartes_prevues
    log = logging.getLogger(__name__)
    while True:
        try:
            if 8 <= datetime.now(ZoneInfo("Europe/Paris")).hour < 20:
                n = await envoyer_cartes_prevues()
                if n:
                    log.info(f"Cartes CACES : {n} carte(s) envoyée(s)")
        except Exception as e:
            log.warning(f"Cartes CACES : erreur — {e}")
        await asyncio.sleep(2 * 3600)


@app.on_event("startup")
async def startup():
    asyncio.create_task(_background_init())
    asyncio.create_task(asyncio.to_thread(init_storage))
    if BACKGROUND_JOBS_DISABLED:
        logging.getLogger(__name__).warning("DISABLE_BACKGROUND_JOBS : aucune tâche automatique lancée (serveur local)")
        return
    asyncio.create_task(_automations_loop())
    asyncio.create_task(_email_campaigns_loop())
    asyncio.create_task(_sms_campaigns_loop())
    asyncio.create_task(_callback_reminders_loop())
    asyncio.create_task(_daily_dossiers_digest_loop())
    asyncio.create_task(_document_reminders_loop())
    asyncio.create_task(_payment_sync_loop())
    asyncio.create_task(_payment_relances_loop())
    asyncio.create_task(_wordpress_auto_sync_loop())
    asyncio.create_task(_weekly_admin_report_loop())
    asyncio.create_task(_leads_digest_loop())
    asyncio.create_task(_session_reminders_loop())
    asyncio.create_task(_caces_cartes_envoi_loop())
    asyncio.create_task(_understaffed_session_alerts_loop())
    asyncio.create_task(_emargement_reminders_loop())
    asyncio.create_task(_appointment_reminders_loop())
    asyncio.create_task(_call_appointment_reminders_loop())
    asyncio.create_task(_formateur_dossier_reminders_loop())
    asyncio.create_task(_convention_session_reminders_loop())
    asyncio.create_task(_formateur_planning_reminders_loop())
    asyncio.create_task(_pending_inscription_reminders_loop())
    asyncio.create_task(_convocations_loop())
    asyncio.create_task(_auto_attestations_loop())
    asyncio.create_task(_satisfaction_chaud_loop())
    asyncio.create_task(_satisfaction_froid_loop())
    asyncio.create_task(_review_requests_loop())
    asyncio.create_task(_session_eve_reminders_loop())
    asyncio.create_task(_meta_leads_sync_loop())


async def _meta_leads_sync_loop():
    """Toutes les 15 minutes, récupère les nouveaux leads des formulaires
    Meta (services/meta_leads_sync.py) et prévient l'équipe par push."""
    from services.meta_leads_sync import SYNC_INTERVAL_SECONDS, sync_meta_leads
    log = logging.getLogger(__name__)
    await asyncio.sleep(60)
    while True:
        try:
            result = await sync_meta_leads()
            if result["crees"]:
                log.info(f"Leads Meta synchronisés : {result['crees']} nouveau(x) sur {result['lus']} lu(s)")
        except Exception as e:
            log.warning(f"Synchronisation des leads Meta : erreur — {e}")
        await asyncio.sleep(SYNC_INTERVAL_SECONDS)


async def _convocations_loop():
    """Toutes les 24h, envoie la convocation aux candidats des sessions
    démarrant dans 7 jours (voir services/candidate_automation.py)."""
    log = logging.getLogger(__name__)
    while True:
        try:
            notified = await send_convocations()
            if notified:
                log.info(f"Convocations : {notified} envoyée(s)")
        except Exception as e:
            log.warning(f"Convocations : erreur — {e}")
        await asyncio.sleep(24 * 3600)


async def _auto_attestations_loop():
    """Toutes les 24h, génère et envoie l'attestation de fin de formation
    pour les sessions terminées la veille ou le jour même."""
    log = logging.getLogger(__name__)
    while True:
        try:
            notified = await send_auto_attestations()
            if notified:
                log.info(f"Attestations auto : {notified} envoyée(s)")
        except Exception as e:
            log.warning(f"Attestations auto : erreur — {e}")
        await asyncio.sleep(24 * 3600)


async def _satisfaction_chaud_loop():
    """Toutes les 24h, envoie le questionnaire de satisfaction à chaud aux
    candidats dont la session se termine le jour même."""
    log = logging.getLogger(__name__)
    while True:
        try:
            notified = await send_satisfaction_chaud()
            if notified:
                log.info(f"Satisfaction à chaud : {notified} envoyée(s)")
        except Exception as e:
            log.warning(f"Satisfaction à chaud : erreur — {e}")
        await asyncio.sleep(24 * 3600)


async def _satisfaction_froid_loop():
    """Toutes les 24h, envoie le questionnaire de satisfaction à froid (30 à
    60 jours après la fin de session)."""
    log = logging.getLogger(__name__)
    while True:
        try:
            notified = await send_satisfaction_froid()
            if notified:
                log.info(f"Satisfaction à froid : {notified} envoyée(s)")
        except Exception as e:
            log.warning(f"Satisfaction à froid : erreur — {e}")
        await asyncio.sleep(24 * 3600)


async def _review_requests_loop():
    """Toutes les 24h, invite les apprenants à laisser un avis Google : 48h
    après la fin pour les stages de récupération de points, 1 semaine après
    pour les autres formations (voir services/candidate_automation.py)."""
    log = logging.getLogger(__name__)
    while True:
        try:
            notified = await send_review_requests()
            if notified:
                log.info(f"Demandes d'avis Google : {notified} envoyée(s)")
        except Exception as e:
            log.warning(f"Demandes d'avis Google : erreur — {e}")
        await asyncio.sleep(24 * 3600)


async def _session_eve_reminders_loop():
    """Toutes les heures, entre 10h et 20h (heure de Paris) seulement —
    jamais un message de rappel en pleine nuit —, rappelle par mail et
    WhatsApp les candidats dont la session commence le lendemain. Chaque
    inscription n'est rappelée qu'une fois (`eve_reminder_sent_at`)."""
    from zoneinfo import ZoneInfo
    log = logging.getLogger(__name__)
    while True:
        try:
            if 10 <= datetime.now(ZoneInfo("Europe/Paris")).hour < 20:
                notified = await send_session_eve_reminders()
                if notified:
                    log.info(f"Rappels de la veille : {notified} envoyé(s)")
        except Exception as e:
            log.warning(f"Rappels de la veille : erreur — {e}")
        await asyncio.sleep(3600)


@app.on_event("shutdown")
async def shutdown_db_client():
    client.close()

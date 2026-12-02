from fastapi import APIRouter, Depends

from core.security import require_role
from services.staff_notify import (
    send_pending_callback_reminders, send_daily_pending_dossiers_digest, send_document_reminders,
    send_weekly_admin_report, send_session_reminders, send_appointment_reminders, send_formateur_dossier_reminders,
    send_emargement_reminders, send_convention_session_reminders, send_formateur_planning_reminders,
    send_understaffed_session_alerts, send_daily_leads_digest, send_pending_inscription_reminders,
)
from services.candidate_automation import (
    send_convocations, send_auto_attestations, send_satisfaction_chaud, send_satisfaction_froid,
    send_review_requests, send_session_eve_reminders,
)

router = APIRouter(prefix="/reminders", tags=["reminders"])


@router.post("/callbacks/run")
async def run_callback_reminders(user: dict = Depends(require_role("admin"))):
    """Déclenchement manuel (test, ou cron externe si le service dort entre
    deux requêtes sur le plan gratuit Render) — la boucle de fond (voir
    server.py) l'appelle automatiquement toutes les 4h."""
    notified = await send_pending_callback_reminders()
    return {"notified": notified}


@router.post("/dossiers-digest/run")
async def run_dossiers_digest(user: dict = Depends(require_role("admin"))):
    """Déclenchement manuel du récap matinal des dossiers d'inscription en
    attente (test, ou cron externe) — la boucle de fond (voir server.py)
    l'envoie automatiquement tous les jours à 10h, plus une fois immédiatement
    au démarrage du serveur."""
    notified = await send_daily_pending_dossiers_digest()
    return {"notified": notified}


@router.post("/leads-digest/run")
async def run_leads_digest(user: dict = Depends(require_role("admin"))):
    """Déclenchement manuel du récap quotidien des prospects restant à traiter
    (test, ou cron externe) — la boucle de fond (voir server.py) l'envoie
    automatiquement tous les jours à 19h."""
    notified = await send_daily_leads_digest()
    return {"notified": notified}


@router.post("/documents/run")
async def run_document_reminders(user: dict = Depends(require_role("admin"))):
    """Déclenchement manuel des relances documents manquants (test, ou cron
    externe) — la boucle de fond (voir server.py) les envoie toutes les 24h."""
    notified = await send_document_reminders()
    return {"notified": notified}


@router.post("/weekly-report/run")
async def run_weekly_admin_report(user: dict = Depends(require_role("admin"))):
    """Déclenchement manuel du compte-rendu hebdomadaire admin (test, ou cron
    externe) — la boucle de fond (voir server.py) l'envoie automatiquement les
    samedis 18h et lundis 8h."""
    notified = await send_weekly_admin_report()
    return {"notified": notified}


@router.post("/understaffed-sessions/run")
async def run_understaffed_session_alerts(user: dict = Depends(require_role("admin"))):
    """Déclenchement manuel de l'alerte de sous-effectif (test, ou cron
    externe) — la boucle de fond (voir server.py) l'envoie automatiquement
    chaque jour, pour les sessions démarrant dans 10 jours avec moins de 10
    inscrits actifs. Notifie tout le personnel actif."""
    notified = await send_understaffed_session_alerts()
    return {"notified": notified}


@router.post("/sessions/run")
async def run_session_reminders(user: dict = Depends(require_role("admin"))):
    """Déclenchement manuel des rappels de session (test, ou cron externe) —
    la boucle de fond (voir server.py) les envoie automatiquement chaque
    jour : apprenants à J-3, formateurs à J-8 (confirmation, 2026-12-02)."""
    from services.staff_notify import send_formateur_session_confirmations
    notified = await send_session_reminders()
    return {"notified": notified, "formateurs_confirmes": await send_formateur_session_confirmations()}


@router.post("/appointments/run")
async def run_appointment_reminders(user: dict = Depends(require_role("admin"))):
    """Déclenchement manuel des rappels de rendez-vous (test, ou cron
    externe) — la boucle de fond (voir server.py) les envoie automatiquement
    chaque jour, pour les rendez-vous du lendemain."""
    notified = await send_appointment_reminders()
    return {"notified": notified}


@router.post("/emargements/run")
async def run_emargement_reminders(user: dict = Depends(require_role("admin"))):
    """Déclenchement manuel des rappels émargements manquants (test, ou cron
    externe) — la boucle de fond (voir server.py) les envoie automatiquement
    chaque jour, pour les sessions de la veille sans aucun émargement."""
    notified = await send_emargement_reminders()
    return {"notified": notified}


@router.post("/formateur-dossiers/run")
async def run_formateur_dossier_reminders(user: dict = Depends(require_role("admin"))):
    """Déclenchement manuel des rappels dossier formateur (test, ou cron
    externe) — la boucle de fond (voir server.py) les envoie automatiquement
    toutes les 6h."""
    notified = await send_formateur_dossier_reminders()
    return {"notified": notified}


@router.post("/convention-sessions/run")
async def run_convention_session_reminders(user: dict = Depends(require_role("admin"))):
    """Déclenchement manuel des rappels de convention ciblés sur une session
    à venir (≤10 jours, test ou cron externe) — la boucle de fond (voir
    server.py) les envoie automatiquement chaque jour."""
    notified = await send_convention_session_reminders()
    return {"notified": notified}


@router.post("/pending-inscriptions/run")
async def run_pending_inscription_reminders(user: dict = Depends(require_role("admin"))):
    """Déclenchement manuel du rappel des inscriptions du site non traitées —
    la boucle de fond (voir server.py) le vérifie toutes les heures."""
    notified = await send_pending_inscription_reminders()
    return {"notified": notified}


@router.post("/formateur-planning/run")
async def run_formateur_planning_reminders(user: dict = Depends(require_role("admin"))):
    """Déclenchement manuel du rappel de choix des dates — la boucle de fond
    (voir server.py) le vérifie chaque jour et l'envoie au plus une fois par
    semaine, du 1er août au 30 novembre."""
    notified = await send_formateur_planning_reminders()
    return {"notified": notified}


@router.post("/convocations/run")
async def run_convocations(user: dict = Depends(require_role("admin"))):
    """Déclenchement manuel des convocations J-7 (test, ou cron externe) — la
    boucle de fond (voir server.py) les envoie automatiquement chaque jour."""
    notified = await send_convocations()
    return {"notified": notified}


@router.post("/attestations-auto/run")
async def run_auto_attestations(user: dict = Depends(require_role("admin"))):
    """Déclenchement manuel des attestations de fin de formation
    auto-générées (dernier jour / J+1) — la boucle de fond les envoie
    automatiquement chaque jour."""
    notified = await send_auto_attestations()
    return {"notified": notified}


@router.post("/satisfaction-chaud/run")
async def run_satisfaction_chaud(user: dict = Depends(require_role("admin"))):
    """Déclenchement manuel du questionnaire de satisfaction à chaud (dernier
    jour de formation) — la boucle de fond l'envoie automatiquement chaque
    jour."""
    notified = await send_satisfaction_chaud()
    return {"notified": notified}


@router.post("/satisfaction-froid/run")
async def run_satisfaction_froid(user: dict = Depends(require_role("admin"))):
    """Déclenchement manuel du questionnaire de satisfaction à froid (1 à 2
    mois après la fin de formation) — la boucle de fond l'envoie
    automatiquement chaque jour."""
    notified = await send_satisfaction_froid()
    return {"notified": notified}


@router.post("/reviews/run")
async def run_review_requests(user: dict = Depends(require_role("admin"))):
    """Déclenchement manuel des demandes d'avis Google (test, ou cron
    externe) — la boucle de fond (voir server.py) les envoie automatiquement
    chaque jour : 48h après la fin pour les stages de récupération de
    points, 1 semaine après pour les autres formations."""
    notified = await send_review_requests()
    return {"notified": notified}


@router.post("/session-eve/run")
async def run_session_eve_reminders(user: dict = Depends(require_role("admin"))):
    """Déclenchement manuel du rappel de la veille (mail + WhatsApp) — la
    boucle de fond (voir server.py) l'envoie automatiquement chaque jour
    entre 10h et 20h."""
    notified = await send_session_eve_reminders()
    return {"notified": notified}

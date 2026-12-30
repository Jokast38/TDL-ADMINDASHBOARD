import asyncio
import logging
from typing import Any, Dict, List, Optional

import requests

from core.config import TDL_BRAIN_API_URL, TDL_BRAIN_API_KEY

logger = logging.getLogger(__name__)


class TdlBrainNotConfigured(Exception):
    """TDL_BRAIN_API_KEY absent de l'environnement (voir .env.example)."""


class TdlBrainError(Exception):
    """Erreur renvoyée par l'API TDL Brain elle-même."""


def _api_key() -> str:
    if not TDL_BRAIN_API_KEY:
        raise TdlBrainNotConfigured("TDL_BRAIN_API_KEY non configurée (voir .env)")
    return TDL_BRAIN_API_KEY


def _request(method: str, path: str, **kwargs) -> requests.Response:
    return requests.request(
        method, f"{TDL_BRAIN_API_URL}{path}",
        headers={"Authorization": f"Bearer {_api_key()}", "Content-Type": "application/json"},
        timeout=20, **kwargs,
    )


async def _call(method: str, path: str, **kwargs) -> Any:
    try:
        r = await asyncio.to_thread(_request, method, path, **kwargs)
    except Exception as e:
        raise TdlBrainError(f"Erreur réseau TDL Brain : {e}")
    if r.status_code >= 300:
        raise TdlBrainError(f"TDL Brain a renvoyé une erreur ({r.status_code}) : {r.text[:300]}")
    return r.json() if r.content else None


async def list_apprenants(
    email: Optional[str] = None,
    q: Optional[str] = None,
    pending: Optional[bool] = None,
    uber_ineligible: Optional[bool] = None,
    payment_abandoned: Optional[bool] = None,
    tier: Optional[str] = None,
    limit: int = 50,
    offset: int = 0,
    activity: Optional[str] = None,
    cma: Optional[str] = None,
    dossier: Optional[str] = None,
) -> Dict[str, Any]:
    params: Dict[str, Any] = {"limit": limit, "offset": offset}
    if email:
        params["email"] = email
    # Recherche partielle nom / prénom / email / téléphone (28/12/2026), voir
    # searchWords dans app/api/v1/apprenants/route.ts côté TDL Brain.
    if q and q.strip():
        params["q"] = q.strip()[:100]
    if pending is not None:
        params["pending"] = "true" if pending else "false"
    if uber_ineligible is not None:
        params["uberIneligible"] = "true" if uber_ineligible else "false"
    # Paiement du dossier échoué/abandonné (30/12/2026, incident candidats Uber actifs sans
    # avoir payé) - voir app/api/v1/apprenants/route.ts côté TDL Brain (paymentAbandoned).
    # Se résout tout seul côté TDL Brain dès que le paiement passe, pas de résolution
    # manuelle à transmettre ici (contrairement à uber_ineligible_resolution).
    if payment_abandoned is not None:
        params["paymentAbandoned"] = "true" if payment_abandoned else "false"
    if tier:
        params["tier"] = tier
    # never | connected | inactive (14/12/2026) - filtré côté TDL Brain, voir
    # app/api/v1/apprenants/route.ts ACTIVITY_FILTERS.
    if activity:
        params["activity"] = activity
    # valide | en_cours | aucun et complet | a_completer | aucun (29/12/2026), filtrés côté
    # TDL Brain, voir CMA_FILTERS / DOSSIER_FILTERS dans app/api/v1/apprenants/route.ts.
    if cma:
        params["cma"] = cma
    if dossier:
        params["dossier"] = dossier
    return await _call("GET", "/api/v1/apprenants", params=params)


# Chiffres du bandeau de la page E-learning (29/12/2026) - voir
# app/api/v1/apprenants/stats côté TDL Brain.
async def get_apprenants_stats(tier: Optional[str] = None) -> Dict[str, Any]:
    params: Dict[str, Any] = {}
    if tier:
        params["tier"] = tier
    return await _call("GET", "/api/v1/apprenants/stats", params=params)


async def get_apprenant(apprenant_id: str) -> Dict[str, Any]:
    data = await _call("GET", f"/api/v1/apprenants/{apprenant_id}")
    return data["apprenant"]


async def create_or_match_apprenant(
    email: str,
    first_name: Optional[str] = None,
    last_name: Optional[str] = None,
    partner_code: Optional[str] = None,
    elearning_tier: Optional[str] = None,
) -> Dict[str, Any]:
    """Inscription manuelle depuis le dashboard (staff choisit directement le niveau) -
    ou simple création/retrouvaille d'un apprenant. Ne lève pas d'erreur si l'email
    existe déjà (matched=true, fiche existante renvoyée telle quelle)."""
    payload: Dict[str, Any] = {"email": email}
    if first_name:
        payload["firstName"] = first_name
    if last_name:
        payload["lastName"] = last_name
    if partner_code:
        payload["partnerCode"] = partner_code
    if elearning_tier:
        payload["elearningTier"] = elearning_tier
    return await _call("POST", "/api/v1/apprenants", json=payload)


async def update_apprenant(
    apprenant_id: str,
    elearning_tier: Optional[str] = None,
    only_if_pending: Optional[bool] = None,
    active: Optional[bool] = None,
    reason: Optional[str] = None,
    uber_ineligible_resolution: Optional[str] = None,
    uber_ineligible_note: Optional[str] = None,
    theory_exam_date: Optional[str] = None,
    cma_department: Optional[str] = None,
    call_qualification: Optional[str] = None,
    cma_registration_status: Optional[str] = None,
) -> Dict[str, Any]:
    payload: Dict[str, Any] = {}
    if elearning_tier:
        payload["elearningTier"] = elearning_tier
    if only_if_pending is not None:
        payload["onlyIfPending"] = only_if_pending
    if active is not None:
        payload["active"] = active
    if reason:
        payload["reason"] = reason
    if uber_ineligible_resolution:
        payload["uberIneligibleResolution"] = uber_ineligible_resolution
    if uber_ineligible_note:
        payload["uberIneligibleNote"] = uber_ineligible_note
    # "" explicite = effacer le champ côté TDL Brain (ex. retirer une date d'examen saisie
    # par erreur) - on la distingue de None (champ non touché par ce PATCH) avec `is not None`.
    if theory_exam_date is not None:
        payload["theoryExamDate"] = theory_exam_date
    if cma_department is not None:
        payload["cmaDepartment"] = cma_department
    if call_qualification is not None:
        payload["callQualification"] = call_qualification
    if cma_registration_status:
        payload["cmaRegistrationStatus"] = cma_registration_status
    data = await _call("PATCH", f"/api/v1/apprenants/{apprenant_id}", json=payload)
    return data["apprenant"]


# Note d'appel horodatée (17/12/2026, page d'appel des comptes Uber) - voir
# app/api/v1/apprenants/[id]/notes côté TDL Brain.
async def add_apprenant_note(apprenant_id: str, text: str, by: Optional[str] = None) -> Dict[str, Any]:
    return await _call("POST", f"/api/v1/apprenants/{apprenant_id}/notes", json={"text": text, "by": by})


# ── Activité détaillée + dossier CMA (01/12/2026, page E-learning du dashboard) ───────────
async def get_apprenant_activity(apprenant_id: str) -> Dict[str, Any]:
    return await _call("GET", f"/api/v1/apprenants/{apprenant_id}/activity")


async def get_apprenant_cma_dossier(apprenant_id: str) -> Dict[str, Any]:
    data = await _call("GET", f"/api/v1/apprenants/{apprenant_id}/cma-dossier")
    return data["dossier"]


async def update_apprenant_cma_dossier(
    apprenant_id: str, status: str | None = None, driving_license_number: str | None = None
) -> Dict[str, Any]:
    body: Dict[str, Any] = {}
    if status is not None:
        body["status"] = status
    if driving_license_number is not None:
        body["drivingLicenseNumber"] = driving_license_number
    data = await _call("PATCH", f"/api/v1/apprenants/{apprenant_id}/cma-dossier", json=body)
    return data["dossier"]


# Déblocage manuel examen blanc (03/12/2026) - voir
# app/api/v1/apprenants/[id]/exam-blanc-unlock côté TDL Brain.
async def unlock_apprenant_exam_blanc(apprenant_id: str) -> None:
    await _call("POST", f"/api/v1/apprenants/{apprenant_id}/exam-blanc-unlock")


# Annulation d'un déblocage encore en attente (14/12/2026).
async def cancel_apprenant_exam_blanc_unlock(apprenant_id: str) -> None:
    await _call("DELETE", f"/api/v1/apprenants/{apprenant_id}/exam-blanc-unlock")


# ── Compteur SMTP partagé (26/11/2026) ─────────────────────────────────────────
# TDL Brain (contact@) et ce dashboard (administration@ / boîte Messagerie) envoient
# tous les deux sur le même domaine o2switch tdl-formation.fr, plafonné à 30
# emails/minute TOUTES BOITES CONFONDUES (confirmé par o2switch le 23/10/2026). Chaque
# app a déjà sa propre file locale (~28/min, voir services/email_rate.py), mais
# totalement indépendante - les deux en même temps pouvaient dépasser 30/min à elles
# deux. TDL Brain héberge la vérité (Postgres, voir supabase/schema.sql côté TDL
# Brain) ; ce dashboard réserve un créneau ici avant chaque envoi SMTP.
async def acquire_smtp_slot() -> bool:
    """Réserve 1 créneau dans le compteur SMTP domaine-wide partagé avec TDL Brain.
    Best-effort : si TDL Brain est inaccessible ou la clé API non configurée, on
    renvoie True plutôt que de bloquer l'envoi d'email du dashboard pour autant (même
    philosophie que le compteur Mongo local dans services/email_rate.py)."""
    try:
        data = await _call("POST", "/api/internal/smtp-rate/acquire", json={})
    except (TdlBrainNotConfigured, TdlBrainError) as e:
        logger.warning(f"Compteur SMTP partagé avec TDL Brain indisponible ({e}) - on continue sans lui")
        return True
    return bool(data.get("ok", True))


# ── Suivi humain : placer un candidat en difficulté sur une visio (03/12/2026) ───────────
async def list_followups(status: str = "a_planifier") -> list[Dict[str, Any]]:
    data = await _call("GET", "/api/v1/followups", params={"status": status})
    return data["followups"]


async def list_live_sessions(module_id: Optional[str] = None) -> list[Dict[str, Any]]:
    params: Dict[str, Any] = {}
    if module_id:
        params["moduleId"] = module_id
    data = await _call("GET", "/api/v1/live-sessions", params=params)
    return data["liveSessions"]


async def book_followup(followup_id: str, live_session_id: str) -> None:
    await _call("POST", f"/api/v1/followups/{followup_id}/book", json={"live_session_id": live_session_id})


# ── Photo d'identité (14/12/2026, même principe que les dossiers CACES) ──────────────────
# _call()/_request() forcent du JSON (Content-Type + r.json()), inadaptés à un
# upload/téléchargement d'image - requêtes dédiées ici, sans passer par ces helpers.
def _photo_headers() -> Dict[str, str]:
    return {"Authorization": f"Bearer {_api_key()}"}


async def upload_apprenant_photo(apprenant_id: str, content: bytes, filename: str, content_type: str) -> None:
    def _do():
        return requests.post(
            f"{TDL_BRAIN_API_URL}/api/v1/apprenants/{apprenant_id}/photo",
            headers=_photo_headers(),
            files={"file": (filename, content, content_type or "image/jpeg")},
            timeout=20,
        )

    r = await asyncio.to_thread(_do)
    if r.status_code >= 300:
        raise TdlBrainError(f"TDL Brain a renvoyé une erreur ({r.status_code}) : {r.text[:300]}")


async def get_apprenant_photo(apprenant_id: str) -> tuple[bytes, str]:
    def _do():
        return requests.get(
            f"{TDL_BRAIN_API_URL}/api/v1/apprenants/{apprenant_id}/photo",
            headers=_photo_headers(),
            timeout=20,
        )

    r = await asyncio.to_thread(_do)
    if r.status_code == 404:
        raise TdlBrainError("Aucune photo enregistrée")
    if r.status_code >= 300:
        raise TdlBrainError(f"TDL Brain a renvoyé une erreur ({r.status_code}) : {r.text[:300]}")
    return r.content, r.headers.get("Content-Type", "image/jpeg")

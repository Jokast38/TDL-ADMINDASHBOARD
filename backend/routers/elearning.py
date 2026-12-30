from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, File, Header, HTTPException, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel

from core.config import CRM_SYNC_SECRET
from core.database import db
from core.security import require_role
from models.elearning import ElearningRegisterIn, ElearningUpdateIn, ElearningNoteIn
from services import tdl_brain
from services.email import send_email
from services.push import send_push_to_users

# Page E-learning du dashboard (26/11/2026) : gère les comptes e-learning VTC
# (3 niveaux - premium, standard, uber - voir TDL Brain lib/elearningTier.ts) en
# passant par l'API publique TDL Brain (app.tdl-formation.fr/api/v1/apprenants),
# authentifiée par TDL_BRAIN_API_KEY (voir services/tdl_brain.py).
router = APIRouter(prefix="/elearning", tags=["elearning"])

_ROLES = ("admin", "employe", "responsable_admission", "agent_admin")
# Filtre par activité (14/12/2026) : jamais connectés / déjà connectés / inactifs 14 j.
_ACTIVITY_FILTERS = ("never", "connected", "inactive")
# Filtres inscription CMA et dossier CMA (29/12/2026).
_CMA_FILTERS = ("valide", "en_cours", "aucun")
_DOSSIER_FILTERS = ("complet", "a_completer", "aucun")


@router.get("/apprenants")
async def list_apprenants(
    email: str = None,
    q: str = None,
    pending: bool = None,
    uber_ineligible: bool = None,
    payment_abandoned: bool = None,
    tier: str = None,
    activity: str = None,
    cma: str = None,
    dossier: str = None,
    limit: int = 50,
    offset: int = 0,
    user: dict = Depends(require_role(*_ROLES)),
):
    if activity and activity not in _ACTIVITY_FILTERS:
        raise HTTPException(status_code=400, detail="activity doit être never, connected ou inactive")
    if cma and cma not in _CMA_FILTERS:
        raise HTTPException(status_code=400, detail="cma doit être valide, en_cours ou aucun")
    if dossier and dossier not in _DOSSIER_FILTERS:
        raise HTTPException(status_code=400, detail="dossier doit être complet, a_completer ou aucun")
    try:
        return await tdl_brain.list_apprenants(
            email=email, q=q, pending=pending, uber_ineligible=uber_ineligible,
            payment_abandoned=payment_abandoned, tier=tier, limit=limit, offset=offset,
            activity=activity, cma=cma, dossier=dossier,
        )
    except tdl_brain.TdlBrainNotConfigured as e:
        raise HTTPException(status_code=400, detail=str(e))
    except tdl_brain.TdlBrainError as e:
        raise HTTPException(status_code=502, detail=str(e))


# Statistiques en haut de la page E-learning (29/12/2026). Déclarée avant
# /apprenants/{apprenant_id} pour ne pas être prise pour un id.
@router.get("/apprenants-stats")
async def apprenants_stats(tier: str = None, user: dict = Depends(require_role(*_ROLES))):
    if tier and tier not in ("premium", "standard", "uber"):
        raise HTTPException(status_code=400, detail="tier invalide")
    try:
        return await tdl_brain.get_apprenants_stats(tier=tier)
    except tdl_brain.TdlBrainNotConfigured as e:
        raise HTTPException(status_code=400, detail=str(e))
    except tdl_brain.TdlBrainError as e:
        raise HTTPException(status_code=502, detail=str(e))


@router.get("/apprenants/{apprenant_id}")
async def get_apprenant(apprenant_id: str, user: dict = Depends(require_role(*_ROLES))):
    try:
        return await tdl_brain.get_apprenant(apprenant_id)
    except tdl_brain.TdlBrainNotConfigured as e:
        raise HTTPException(status_code=400, detail=str(e))
    except tdl_brain.TdlBrainError as e:
        raise HTTPException(status_code=502, detail=str(e))


@router.post("/apprenants")
async def register_apprenant(payload: ElearningRegisterIn, user: dict = Depends(require_role(*_ROLES))):
    if payload.elearning_tier not in ("premium", "standard"):
        raise HTTPException(status_code=400, detail="elearning_tier doit être 'premium' ou 'standard'")
    try:
        return await tdl_brain.create_or_match_apprenant(
            email=payload.email,
            first_name=payload.first_name,
            last_name=payload.last_name,
            partner_code=payload.partner_code,
            elearning_tier=payload.elearning_tier,
        )
    except tdl_brain.TdlBrainNotConfigured as e:
        raise HTTPException(status_code=400, detail=str(e))
    except tdl_brain.TdlBrainError as e:
        raise HTTPException(status_code=502, detail=str(e))


@router.patch("/apprenants/{apprenant_id}")
async def update_apprenant(apprenant_id: str, payload: ElearningUpdateIn, user: dict = Depends(require_role(*_ROLES))):
    if payload.elearning_tier and payload.elearning_tier not in ("premium", "standard", "uber"):
        raise HTTPException(status_code=400, detail="elearning_tier invalide")
    if payload.uber_ineligible_resolution and payload.uber_ineligible_resolution not in (
        "tarif_non_partenaire", "offre_presentiel", "perdu", "autre",
    ):
        raise HTTPException(status_code=400, detail="uber_ineligible_resolution invalide")
    if payload.cma_registration_status and payload.cma_registration_status not in ("en_cours", "valide", "auto"):
        raise HTTPException(status_code=400, detail="cma_registration_status invalide (en_cours, valide ou auto)")
    try:
        return await tdl_brain.update_apprenant(
            apprenant_id,
            elearning_tier=payload.elearning_tier,
            active=payload.active,
            reason=payload.reason,
            uber_ineligible_resolution=payload.uber_ineligible_resolution,
            uber_ineligible_note=payload.uber_ineligible_note,
            theory_exam_date=payload.theory_exam_date,
            cma_department=payload.cma_department,
            call_qualification=payload.call_qualification,
            cma_registration_status=payload.cma_registration_status,
        )
    except tdl_brain.TdlBrainNotConfigured as e:
        raise HTTPException(status_code=400, detail=str(e))
    except tdl_brain.TdlBrainError as e:
        raise HTTPException(status_code=502, detail=str(e))


# Note d'appel horodatée (17/12/2026, page d'appel des comptes Uber) - même principe que
# leads.notes_history (routers/leads.py), mais stockée côté TDL Brain (source de vérité
# pour tout ce qui concerne un apprenant e-learning).
@router.post("/apprenants/{apprenant_id}/notes")
async def add_apprenant_note(apprenant_id: str, payload: ElearningNoteIn, user: dict = Depends(require_role(*_ROLES))):
    if not payload.text.strip():
        raise HTTPException(status_code=400, detail="text requis")
    try:
        return await tdl_brain.add_apprenant_note(apprenant_id, payload.text.strip(), by=user.get("name", ""))
    except tdl_brain.TdlBrainNotConfigured as e:
        raise HTTPException(status_code=400, detail=str(e))
    except tdl_brain.TdlBrainError as e:
        raise HTTPException(status_code=502, detail=str(e))


# ── Activité détaillée + dossier CMA (01/12/2026) ──────────────────────────────────────
# Demandé sur la page E-learning : "cliquer et voir son activité" + "mettre à jour le
# statut de son dossier CMA" - proxys supplémentaires vers l'API publique TDL Brain
# (voir app/api/v1/apprenants/[id]/activity et .../cma-dossier côté TDL Brain).


@router.get("/apprenants/{apprenant_id}/activity")
async def get_apprenant_activity(apprenant_id: str, user: dict = Depends(require_role(*_ROLES))):
    try:
        return await tdl_brain.get_apprenant_activity(apprenant_id)
    except tdl_brain.TdlBrainNotConfigured as e:
        raise HTTPException(status_code=400, detail=str(e))
    except tdl_brain.TdlBrainError as e:
        raise HTTPException(status_code=502, detail=str(e))


@router.get("/apprenants/{apprenant_id}/cma-dossier")
async def get_apprenant_cma_dossier(apprenant_id: str, user: dict = Depends(require_role(*_ROLES))):
    try:
        return {"dossier": await tdl_brain.get_apprenant_cma_dossier(apprenant_id)}
    except tdl_brain.TdlBrainNotConfigured as e:
        raise HTTPException(status_code=400, detail=str(e))
    except tdl_brain.TdlBrainError as e:
        raise HTTPException(status_code=502, detail=str(e))


class CmaDossierUpdateIn(BaseModel):
    status: str | None = None
    driving_license_number: str | None = None


# driving_license_number ajouté le 03/12/2026 : Uber a signalé 3 candidats avec leur
# numéro NEPH à la place du numéro définitif du permis (voir lib/drivingLicense.ts côté
# TDL Brain) - le staff doit pouvoir corriger ce numéro depuis le CRM une fois le bon
# numéro récupéré auprès du candidat, sans quoi il n'y avait aucun moyen de le faire.
@router.patch("/apprenants/{apprenant_id}/cma-dossier")
async def update_apprenant_cma_dossier(apprenant_id: str, payload: CmaDossierUpdateIn, user: dict = Depends(require_role(*_ROLES))):
    if payload.status is not None and payload.status not in ("a_completer", "complet"):
        raise HTTPException(status_code=400, detail="status doit être 'a_completer' ou 'complet'")
    if payload.status is None and payload.driving_license_number is None:
        raise HTTPException(status_code=400, detail="status ou driving_license_number requis")
    try:
        return {
            "dossier": await tdl_brain.update_apprenant_cma_dossier(
                apprenant_id, payload.status, payload.driving_license_number
            )
        }
    except tdl_brain.TdlBrainNotConfigured as e:
        raise HTTPException(status_code=400, detail=str(e))
    except tdl_brain.TdlBrainError as e:
        raise HTTPException(status_code=502, detail=str(e))


# Photo d'identité façon carte CACES (14/12/2026, même composant que
# frontend/src/components/PhotoCapture.jsx déjà utilisé pour les dossiers CACES) : capture
# assistée (caméra + repère de cadrage) depuis le CRM, stockée côté TDL Brain.
@router.post("/apprenants/{apprenant_id}/photo")
async def upload_apprenant_photo(apprenant_id: str, file: UploadFile = File(...), user: dict = Depends(require_role(*_ROLES))):
    content = await file.read()
    try:
        await tdl_brain.upload_apprenant_photo(apprenant_id, content, file.filename or "photo.jpg", file.content_type or "image/jpeg")
    except tdl_brain.TdlBrainNotConfigured as e:
        raise HTTPException(status_code=400, detail=str(e))
    except tdl_brain.TdlBrainError as e:
        raise HTTPException(status_code=502, detail=str(e))
    return {"ok": True}


@router.get("/apprenants/{apprenant_id}/photo")
async def get_apprenant_photo(apprenant_id: str, user: dict = Depends(require_role(*_ROLES))):
    try:
        content, content_type = await tdl_brain.get_apprenant_photo(apprenant_id)
    except tdl_brain.TdlBrainNotConfigured as e:
        raise HTTPException(status_code=400, detail=str(e))
    except tdl_brain.TdlBrainError as e:
        raise HTTPException(status_code=404, detail=str(e))
    return Response(content=content, media_type=content_type)


# Déblocage manuel examen blanc (03/12/2026) : évaluer un candidat en difficulté sans
# attendre qu'il atteigne le seuil Ready Examen normal (80%) - usage unique, consommé
# automatiquement à sa prochaine soumission d'examen blanc côté TDL Brain.
@router.post("/apprenants/{apprenant_id}/exam-blanc-unlock")
async def unlock_apprenant_exam_blanc(apprenant_id: str, user: dict = Depends(require_role(*_ROLES))):
    try:
        await tdl_brain.unlock_apprenant_exam_blanc(apprenant_id)
        return {"ok": True}
    except tdl_brain.TdlBrainNotConfigured as e:
        raise HTTPException(status_code=400, detail=str(e))
    except tdl_brain.TdlBrainError as e:
        raise HTTPException(status_code=502, detail=str(e))


@router.delete("/apprenants/{apprenant_id}/exam-blanc-unlock")
async def cancel_apprenant_exam_blanc_unlock(apprenant_id: str, user: dict = Depends(require_role(*_ROLES))):
    try:
        await tdl_brain.cancel_apprenant_exam_blanc_unlock(apprenant_id)
        return {"ok": True}
    except tdl_brain.TdlBrainNotConfigured as e:
        raise HTTPException(status_code=400, detail=str(e))
    except tdl_brain.TdlBrainError as e:
        raise HTTPException(status_code=502, detail=str(e))


# ── Suivi humain : placer un candidat en difficulté sur une visio (03/12/2026) ───────────
class BookFollowupIn(BaseModel):
    live_session_id: str


@router.get("/followups")
async def list_followups(status: str = "a_planifier", user: dict = Depends(require_role(*_ROLES))):
    try:
        return {"followups": await tdl_brain.list_followups(status)}
    except tdl_brain.TdlBrainNotConfigured as e:
        raise HTTPException(status_code=400, detail=str(e))
    except tdl_brain.TdlBrainError as e:
        raise HTTPException(status_code=502, detail=str(e))


@router.get("/live-sessions")
async def list_live_sessions(module_id: str | None = None, user: dict = Depends(require_role(*_ROLES))):
    try:
        return {"liveSessions": await tdl_brain.list_live_sessions(module_id)}
    except tdl_brain.TdlBrainNotConfigured as e:
        raise HTTPException(status_code=400, detail=str(e))
    except tdl_brain.TdlBrainError as e:
        raise HTTPException(status_code=502, detail=str(e))


@router.post("/followups/{followup_id}/book")
async def book_followup(followup_id: str, payload: BookFollowupIn, user: dict = Depends(require_role(*_ROLES))):
    try:
        await tdl_brain.book_followup(followup_id, payload.live_session_id)
        return {"ok": True}
    except tdl_brain.TdlBrainNotConfigured as e:
        raise HTTPException(status_code=400, detail=str(e))
    except tdl_brain.TdlBrainError as e:
        raise HTTPException(status_code=502, detail=str(e))


# ── Synchro des stages physiques VTC vers le planning visio (04/12/2026) ────────────────
# Sens inverse de tout ce qui précède dans ce fichier : ici c'est TDL Brain qui appelle LE
# CRM (lib/crmStageSync.ts côté TDL Brain), pas le CRM qui appelle TDL Brain - il n'y a
# donc pas de session utilisateur (require_role), juste CRM_SYNC_SECRET en Bearer, même
# principe que TDL_BRAIN_API_KEY mais dans l'autre sens. Un seul objectif : que les 2
# formateurs (communs aux deux types de session) apparaissent sur le même planning côté
# TDL Brain, sans double-réservation possible.
def _require_crm_sync_secret(authorization: str | None = Header(default=None)):
    provided = authorization.replace("Bearer ", "", 1) if authorization else None
    if not CRM_SYNC_SECRET or not provided or provided != CRM_SYNC_SECRET:
        raise HTTPException(status_code=401, detail="secret de synchro invalide ou manquant")


@router.get("/stages-sync", dependencies=[Depends(_require_crm_sync_secret)])
async def list_stages_for_sync(days: int = 60):
    """Stages physiques VTC à venir (jusqu'à `days` jours), pour mirroring côté TDL Brain."""
    now = datetime.now(timezone.utc)
    horizon = (now + timedelta(days=days)).isoformat()

    vtc_formations = await db.formations.find({"category": "VTC_TAXI"}, {"_id": 0, "id": 1}).to_list(200)
    vtc_formation_ids = [f["id"] for f in vtc_formations]
    if not vtc_formation_ids:
        return {"stages": []}

    stages = await db.stages.find(
        {
            "formation_id": {"$in": vtc_formation_ids},
            "date_debut": {"$gte": now.isoformat(), "$lte": horizon},
        },
        {"_id": 0},
    ).sort("date_debut", 1).to_list(500)

    animateur_ids = sorted({aid for s in stages for aid in (s.get("animateur_ids") or [])})
    employees = await db.employees.find({"id": {"$in": animateur_ids}}, {"_id": 0, "id": 1, "name": 1}).to_list(200)
    name_by_id = {e["id"]: e.get("name", "") for e in employees}

    result = []
    for s in stages:
        names = [name_by_id.get(aid) for aid in (s.get("animateur_ids") or []) if name_by_id.get(aid)]
        result.append({
            "id": s["id"],
            "dateDebut": s.get("date_debut"),
            "heureDebut": s.get("heure_debut") or "09:00",
            "formateurNames": names,
            "formationTitre": s.get("formation_titre"),
            "lieuVille": s.get("lieu_ville"),
        })

    return {"stages": result}


# ── Notification "nouveau candidat e-learning" (04/12/2026) ─────────────────────────────
# Même sens inverse que /stages-sync ci-dessus (TDL Brain -> CRM, CRM_SYNC_SECRET) : dès
# qu'un candidat est créé côté TDL Brain (site public, Uber, import...), TDL Brain
# appelle cette route avec son origine pour que les destinataires choisis dans Paramètres
# → Email (settings.elearning_notify_user_ids) reçoivent un email + push - liste
# explicite voulue par l'admin, indépendante de notify_public_inscription (qui concerne
# les inscriptions aux formations du CRM, pas les comptes e-learning).
class ElearningNewCandidateIn(BaseModel):
    candidate_id: str
    email: str
    first_name: str | None = None
    origin_label: str | None = None


@router.post("/new-candidate-notify", dependencies=[Depends(_require_crm_sync_secret)])
async def notify_new_elearning_candidate(payload: ElearningNewCandidateIn):
    settings = await db.settings.find_one({"id": "global"}, {"_id": 0, "elearning_notify_user_ids": 1}) or {}
    user_ids = settings.get("elearning_notify_user_ids") or []
    if not user_ids:
        return {"notified": 0}

    recipients = await db.users.find(
        {"id": {"$in": user_ids}, "active": True}, {"_id": 0, "id": 1, "email": 1},
    ).to_list(len(user_ids))
    if not recipients:
        return {"notified": 0}

    display_name = payload.first_name or payload.email
    origin = payload.origin_label or "origine inconnue"
    subject = f"🎓 Nouveau candidat e-learning — {display_name}"
    html = (
        f"<p>Nouveau candidat e-learning :</p>"
        f"<p><b>{display_name}</b> ({payload.email})</p>"
        f"<p>Origine : <b>{origin}</b></p>"
    )
    for member in recipients:
        if member.get("email"):
            await send_email(member["email"], subject, html)
    await send_push_to_users(
        [m["id"] for m in recipients], "Nouveau candidat e-learning", f"{display_name} — {origin}", "/elearning"
    )
    return {"notified": len(recipients)}

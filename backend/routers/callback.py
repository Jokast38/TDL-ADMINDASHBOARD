import uuid
from fastapi import APIRouter, Depends, HTTPException, Request

from core.database import db
from core.phone import telephone_obligatoire
from core.security import require_role
from core.utils import now_iso
from core.config import ROLES_DOSSIERS_MGMT, effective_assigned_categories
from models.callback import CallbackRequestIn, CallbackRequestUpdate
from services.staff_notify import notify_new_contact, CATEGORY_LABELS, check_dossier_milestone
from services.meta_capi import send_capi_event
from services.activity import log_action
from routers.leads import create_lead_from_contact

router = APIRouter(prefix="/callback-requests", tags=["callback-requests"])

# Déduction de la catégorie de formation à partir du "source" de la landing
# page, pour les cas où celle-ci ne l'a pas déjà précisée explicitement dans
# `interest` (voir CallbackRequestIn.interest).
_SOURCE_TO_CATEGORY = {
    "offre_fidelite": "PERMIS",
    "offre_fidelite_189": "PERMIS",
    "meta_stage_recuperation_points_179": "PERMIS",
    "meta_formation_ssiap": "SSIAP",
    "meta_formation_taxi": "VTC_TAXI",
}

# Rappel/contact : concerne aussi bien un commercial (nouvelle vente) qu'un
# chargé d'admission (question sur un dossier/financement) — les deux profils
# sont notifiés, chacun uniquement si sa catégorie assignée correspond.
_NOTIFY_ROLES = ("responsable_admission", "agent_admin", "commercial", "responsable_commercial", "agent_telephonique")


@router.post("")
async def create_callback_request(payload: CallbackRequestIn, request: Request):
    """Formulaire public (landing page 'offre fidélité' ou formulaire de
    contact du site) : demande de rappel, sans inscription formelle. Notifie
    le personnel assigné à la catégorie concernée (email + push), avec repli
    sur l'email de contact générique si personne n'est assigné, et rend
    l'entrée visible dans la page Inscriptions du dashboard."""
    payload.telephone = telephone_obligatoire(payload.telephone)
    category = payload.interest or _SOURCE_TO_CATEGORY.get(payload.source or "")
    doc = {
        "id": str(uuid.uuid4()),
        "prenom": payload.prenom, "nom": payload.nom,
        "telephone": payload.telephone, "email": payload.email or "",
        "message": payload.message or "", "session": payload.session or "",
        "source": payload.source or "offre_fidelite", "interest": category,
        "center": payload.center or "",
        # Voir routers/inscriptions.py — même logique : présence de `fbc` = arrivée
        # via clic sur une pub Meta (fbclid), fiable contrairement à `source`.
        "from_meta_ads": bool(payload.fbc),
        "handled": False, "notes": "",
        "created_at": now_iso(),
    }
    await db.callback_requests.insert_one(doc)

    # Chaque demande de rappel/contact public doit aussi apparaître dans les
    # Leads (dédoublonné par email/téléphone) — avant, seules certaines
    # landing pages créaient un lead en plus, d'où le décalage entre les deux
    # pages. `session` porte le libellé de la formation choisie, plus lisible
    # que le code de catégorie interne comme intérêt affiché sur le lead.
    lead = await create_lead_from_contact(
        name=f"{payload.prenom} {payload.nom}".strip(),
        email=payload.email or None, phone=payload.telephone or None,
        interest=payload.session or CATEGORY_LABELS.get(category, "") or "",
        notes=payload.message or "", source=doc["source"], from_meta_ads=doc["from_meta_ads"],
        demande_site=True,
    )
    if lead:
        await db.callback_requests.update_one({"id": doc["id"]}, {"$set": {"lead_id": lead["id"]}})

    is_contact_form = doc["source"] == "contact_form"
    subject = (
        f"Nouveau message de contact — {payload.prenom} {payload.nom}" if is_contact_form
        else f"Nouvelle demande de rappel — {payload.prenom} {payload.nom}"
    )
    lines = [
        f"<p>Nouveau {'message de contact' if is_contact_form else 'demande de rappel'} depuis le site :</p>",
        f"<p>Nom : <b>{payload.prenom} {payload.nom}</b><br>",
        f"Téléphone : <b>{payload.telephone}</b>",
    ]
    if payload.email:
        lines.append(f"<br>Email : <b>{payload.email}</b>")
    lines.append("</p>")
    if category:
        lines.append(f"<p>Intérêt : <b>{CATEGORY_LABELS.get(category, category)}</b></p>")
    if payload.center:
        lines.append(f"<p>Centre : <b>{payload.center}</b></p>")
    if payload.session:
        lines.append(f"<p>Session souhaitée : <b>{payload.session}</b></p>")
    if payload.message:
        lines.append(f"<p>Message :<br>{payload.message}</p>")

    await notify_new_contact(
        category=category, roles=_NOTIFY_ROLES,
        email_subject=subject, email_body_html="".join(lines),
        push_title="Nouvelle demande de rappel",
        push_body=f"{payload.prenom} {payload.nom} — {CATEGORY_LABELS.get(category, 'formation non précisée')}",
        push_url=f"/admin/rappels?rappel={doc['id']}",
        center=payload.center,
        type_email="demande_rappel",
        action_label="Traiter la demande",
    )

    await send_capi_event(
        "Lead",
        event_id=payload.event_id,
        email=payload.email, phone=payload.telephone,
        custom_data={"content_name": doc["source"], "session": doc["session"]},
        event_source_url=payload.page_url,
        client_ip_address=(request.headers.get("x-forwarded-for") or "").split(",")[0].strip() or (request.client.host if request.client else None),
        client_user_agent=request.headers.get("user-agent"),
        fbc=payload.fbc, fbp=payload.fbp, external_id=doc["id"],
    )

    doc.pop("_id", None)
    return {"ok": True}


@router.get("")
async def list_callback_requests(user: dict = Depends(require_role(*(ROLES_DOSSIERS_MGMT + _NOTIFY_ROLES)))):
    query = {}
    assigned = effective_assigned_categories(user)
    centers = user.get("assigned_centers") or []
    assignments = user.get("assigned_training_assignments") or []
    if user["role"] in ("commercial", "responsable_commercial", "responsable_admission", "agent_admin", "agent_telephonique"):
        filters = []
        if assignments:
            pair_filters = [{"interest": a.get("category"), "center": a.get("center")} for a in assignments]
            filters.append({"$or": [
                {"interest": None}, {"interest": {"$exists": False}},
                {"center": None}, {"center": {"$exists": False}}, {"center": ""},
                *pair_filters,
            ]})
        elif assigned:
            filters.append({"$or": [{"interest": {"$in": assigned}}, {"interest": None}, {"interest": {"$exists": False}}]})
        if centers and not assignments:
            filters.append({"$or": [{"center": {"$in": centers}}, {"center": None}, {"center": {"$exists": False}}, {"center": ""}]})
        if filters:
            query["$and"] = filters
    return await db.callback_requests.find(query, {"_id": 0}).sort("created_at", -1).to_list(1000)


@router.put("/{cid}")
async def update_callback_request(cid: str, payload: CallbackRequestUpdate, user: dict = Depends(require_role(*(ROLES_DOSSIERS_MGMT + _NOTIFY_ROLES)))):
    existing = await db.callback_requests.find_one({"id": cid}, {"_id": 0})
    if not existing:
        raise HTTPException(status_code=404, detail="Demande introuvable")
    update = {k: v for k, v in payload.model_dump().items() if v is not None}
    if not update:
        raise HTTPException(status_code=400, detail="Aucune modification fournie")
    # Même statut que la page Rappels (routers/call_center.py), sinon une
    # demande marquée traitée ici restait « à rappeler » là-bas.
    if update.get("handled"):
        update.update({"handled_by": user["id"], "handled_by_name": user.get("name", ""), "handled_at": now_iso(), "statut": "traite"})
        await log_action(user, "rappel_traite", "callback_request", cid, {"name": existing.get("name")})
    elif update.get("handled") is False:
        update["statut"] = "a_rappeler"
    update["updated_at"] = now_iso()
    await db.callback_requests.update_one({"id": cid}, {"$set": update})
    if update.get("handled"):
        try:
            await check_dossier_milestone(user["id"])
        except Exception:
            pass
    return await db.callback_requests.find_one({"id": cid}, {"_id": 0})


@router.delete("/{cid}")
async def delete_callback_request(cid: str, user: dict = Depends(require_role(*ROLES_DOSSIERS_MGMT))):
    await db.callback_requests.delete_one({"id": cid})
    return {"ok": True}

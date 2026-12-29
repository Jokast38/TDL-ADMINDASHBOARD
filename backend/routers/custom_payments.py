"""Page "Paiement personnalisé" — permet à un agent d'envoyer par email un
lien de paiement Stripe à prix libre (intitulé + montant choisis à la main),
sans passer par le tunnel d'inscription standard (toujours au tarif
catalogue d'une formation). Utile pour un solde, des frais additionnels, ou
toute demande de paiement ad hoc.

Suivi dans sa propre collection (db.custom_payments), marquée payée par le
même webhook Stripe que les inscriptions (voir routers/payments.py), via
metadata.custom_payment_id plutôt que inscription_id."""
import re
import uuid
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException

from core.database import db
from core.security import require_role
from core.config import ROLES_LEADS, PUBLIC_FRONTEND_URL
from core.utils import now_iso
from models.custom_payment import CustomPaymentIn
from services import stripe_service
from services.email import send_email
from services.email_template import render_branded_email
from services.activity import log_action
from services.whatsapp import send_whatsapp_or_sms
from core import whatsapp_templates as wa

router = APIRouter(prefix="/custom-payments", tags=["custom-payments"])


@router.get("")
async def list_custom_payments(user: dict = Depends(require_role(*ROLES_LEADS))):
    items = await db.custom_payments.find({}, {"_id": 0}).sort("created_at", -1).to_list(500)
    # "Envoyé par" — jointure sur created_by pour afficher un nom plutôt
    # qu'un id brut dans l'historique (voir CustomPayment.jsx).
    staff_ids = {i["created_by"] for i in items if i.get("created_by")}
    staff_by_id = {}
    if staff_ids:
        staff = await db.users.find({"id": {"$in": list(staff_ids)}}, {"_id": 0, "id": 1, "name": 1}).to_list(500)
        staff_by_id = {s["id"]: s.get("name", "") for s in staff}
    for i in items:
        i["created_by_name"] = staff_by_id.get(i.get("created_by"))
    await _statuts_envoi(items)
    return items


async def _statuts_envoi(items: list) -> None:
    """Statut de l'email et du SMS de chaque lien (demande du 2026-11-26),
    retrouvés dans les journaux d'envoi : marche aussi pour les liens envoyés
    avant que ces statuts soient enregistrés sur le paiement."""
    if not items:
        return
    ids = [i["id"] for i in items]
    sms_by_payment = {}
    for s in await db.sms_logs.find({"custom_payment_id": {"$in": ids}}, {"_id": 0, "custom_payment_id": 1, "status": 1, "created_at": 1}).to_list(2000):
        sms_by_payment.setdefault(s["custom_payment_id"], s)
    emails = list({i["recipient_email"] for i in items if i.get("recipient_email")})
    subjects = list({f"Paiement — {i.get('title', '')}" for i in items})
    mails = await db.email_logs.find(
        {"to": {"$in": emails}, "subject": {"$in": subjects}},
        {"_id": 0, "to": 1, "subject": 1, "status": 1, "opened": 1, "created_at": 1},
    ).sort("created_at", 1).to_list(5000) if emails else []
    for i in items:
        if not i.get("sms_status") and i["id"] in sms_by_payment:
            i["sms_status"] = sms_by_payment[i["id"]].get("status")
        # Email du lien : le premier envoyé à cette adresse avec ce sujet, au
        # plus tôt à la création du paiement.
        mail = next((m for m in mails if m["to"] == i.get("recipient_email") and m["subject"] == f"Paiement — {i.get('title', '')}"
                     and (m.get("created_at") or "") >= (i.get("created_at") or "")[:19]), None)
        if mail:
            i["email_status"] = i.get("email_status") or mail.get("status")
            i["email_opened"] = bool(mail.get("opened"))


@router.post("")
async def create_custom_payment(payload: CustomPaymentIn, user: dict = Depends(require_role(*ROLES_LEADS))):
    amount_cents = round(payload.price * 100)
    if amount_cents <= 0:
        raise HTTPException(status_code=400, detail="Le prix doit être supérieur à 0")
    if payload.envoyer and not payload.recipient_email:
        raise HTTPException(status_code=400, detail="Email du destinataire requis pour l'envoi par la plateforme")
    inscription = None
    if payload.inscription_id:
        inscription = await db.inscriptions.find_one({"id": payload.inscription_id}, {"_id": 0})
        if not inscription:
            raise HTTPException(status_code=404, detail="Inscription introuvable")
        if inscription.get("payment_status") == "paid":
            raise HTTPException(status_code=400, detail="Cette inscription est déjà payée")

    payment_id = str(uuid.uuid4())
    success_url = f"{PUBLIC_FRONTEND_URL}/?paiement=succes"
    cancel_url = f"{PUBLIC_FRONTEND_URL}/?paiement=annule"

    try:
        session = await stripe_service.create_custom_checkout_session(
            payload.title, amount_cents, payload.recipient_email, payment_id, success_url, cancel_url,
        )
    except stripe_service.StripeNotConfigured as e:
        raise HTTPException(status_code=400, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    doc = {
        "id": payment_id, "title": payload.title, "price": payload.price,
        "recipient_name": payload.recipient_name, "recipient_email": payload.recipient_email,
        "recipient_phone": payload.recipient_phone,
        "session_label": payload.session_label, "lead_id": payload.lead_id,
        "formation_id": payload.formation_id or (inscription or {}).get("formation_id"),
        "stage_id": payload.stage_id, "hors_inscription": payload.hors_inscription,
        "envoi": "plateforme" if payload.envoyer else "manuel",
        "inscription_id": payload.inscription_id,
        "inscription_label": (f"{inscription.get('student_name') or ''} — {inscription.get('formation_title') or ''}".strip(" —")
                              if inscription else None),
        "stripe_session_id": session.id, "stripe_url": session.url,
        "status": "pending", "created_by": user["id"], "created_at": now_iso(),
        "paid_at": None, "sms_status": None,
    }
    await db.custom_payments.insert_one(doc)
    # Traçabilité pour le bilan d'activité par employé (EmployeeAudit.jsx) —
    # qui a envoyé quel lien de paiement, à qui, pour quel montant.
    await log_action(user, "paiement_lien_envoye", "lead" if payload.lead_id else None, payload.lead_id, {
        "name": payload.recipient_name, "title": payload.title, "price": payload.price,
        "note": None if payload.envoyer else "Lien copié, envoyé par l'agent lui-même",
    })
    if inscription:
        await db.inscriptions.update_one({"id": inscription["id"]}, {"$set": {
            "custom_payment_id": payment_id, "stripe_url": session.url, "updated_at": now_iso()}})
    if not payload.envoyer:
        doc.pop("_id", None)
        return doc

    session_line = f"\nSession concernée : {payload.session_label}\n" if payload.session_label else ""
    body = render_branded_email(
        f"Bonjour {payload.recipient_name or ''},\n\n"
        f"Voici votre lien de paiement pour « {payload.title} » — montant : {payload.price:.2f} €.{session_line}\n"
        "Cliquez sur le bouton ci-dessous pour régler en ligne par carte bancaire, en toute sécurité via Stripe.",
        "Payer maintenant", session.url,
    )
    mail_log = await send_email(payload.recipient_email, f"Paiement — {payload.title}", body)
    doc["email_status"] = (mail_log or {}).get("status")
    await db.custom_payments.update_one({"id": payment_id}, {"$set": {"email_status": doc["email_status"]}})

    # Secours SMS : certains clients ne reçoivent jamais l'email (filtres
    # anti-spam, adresse mal surveillée...) — un lien de paiement manqué veut
    # dire une inscription qui n'aboutit pas, donc on double le canal quand un
    # téléphone est connu (saisi à la main, ou à défaut celui du lead d'origine).
    phone = (payload.recipient_phone or "").strip() or None
    if not phone and payload.lead_id:
        src_lead = await db.leads.find_one({"id": payload.lead_id}, {"_id": 0, "phone": 1})
        phone = src_lead.get("phone") if src_lead else None
    if phone:
        # WhatsApp d'abord, SMS seulement si WhatsApp n'a pas pu partir.
        wa_log = await send_whatsapp_or_sms(
            phone, wa.LIEN_PAIEMENT, [payload.recipient_name, payload.title, f"{payload.price:.2f}", session.url],
            sms_text=f"TDL Formation : voici votre lien de paiement pour {payload.title} ({payload.price:.2f} €) : {session.url}",
            extra={"lead_id": payload.lead_id, "custom_payment_id": payment_id}, sms_category="lien_paiement",
        )
        doc["whatsapp_status"] = wa_log["status"]
        await db.custom_payments.update_one({"id": payment_id}, {"$set": {"whatsapp_status": wa_log["status"]}})

    doc.pop("_id", None)
    return doc


@router.get("/inscriptions")
async def inscriptions_a_payer(q: Optional[str] = None, email: Optional[str] = None, phone: Optional[str] = None,
                               user: dict = Depends(require_role(*ROLES_LEADS))):
    """Inscriptions pas encore payées d'une personne (email, téléphone ou nom),
    pour relier le lien de paiement : payé, il passe l'inscription en payé."""
    ors = []
    if email and email.strip():
        ors.append({"student_email": {"$regex": f"^{re.escape(email.strip())}$", "$options": "i"}})
    if phone and phone.strip():
        chiffres = re.sub(r"\D", "", phone)[-9:]
        if len(chiffres) == 9:
            ors.append({"student_phone": {"$regex": chiffres[:1] + "".join(f"\\D*{c}" for c in chiffres[1:])}})
    if q and len(q.strip()) >= 2:
        ors.append({"student_name": {"$regex": re.escape(q.strip()), "$options": "i"}})
    if not ors:
        return []
    items = await db.inscriptions.find(
        {"$or": ors, "payment_status": {"$ne": "paid"}, "status": {"$ne": "annulee"}},
        {"_id": 0, "id": 1, "student_name": 1, "student_email": 1, "student_phone": 1, "formation_title": 1,
         "formation_id": 1, "price": 1, "payment_status": 1, "stage_id": 1, "created_at": 1},
    ).sort("created_at", -1).to_list(20)
    stage_ids = [i["stage_id"] for i in items if i.get("stage_id")]
    stages = {s["id"]: s for s in await db.stages.find({"id": {"$in": stage_ids}}, {"_id": 0, "id": 1, "date_debut": 1, "lieu_ville": 1}).to_list(50)} if stage_ids else {}
    for i in items:
        s = stages.get(i.get("stage_id"))
        i["session"] = f"{(s.get('date_debut') or '')[:10]}{' — ' + s['lieu_ville'] if s.get('lieu_ville') else ''}" if s else None
    return items


@router.post("/sync")
async def sync_custom_payments(user: dict = Depends(require_role(*ROLES_LEADS))):
    """Bouton « Vérifier sur Stripe » et ouverture de la page (2026-11-27) :
    relit sur Stripe tous les liens encore en attente."""
    from routers.payments import sync_pending_custom_payments
    try:
        await stripe_service.secret_key()
    except stripe_service.StripeNotConfigured as e:
        raise HTTPException(status_code=400, detail=str(e))
    return {"updated": await sync_pending_custom_payments()}


@router.get("/search-person")
async def search_person(q: str, user: dict = Depends(require_role(*ROLES_LEADS))):
    """Recherche unifiée (Prospects + apprenants déjà inscrits) pour
    préremplir le destinataire d'un paiement personnalisé sans ressaisir ses
    coordonnées à la main — évite les fautes de frappe sur l'email, qui
    rendraient le lien de paiement injoignable."""
    q = (q or "").strip()
    if len(q) < 2:
        return []
    regex = {"$regex": q, "$options": "i"}
    leads = await db.leads.find(
        {"$or": [{"name": regex}, {"email": regex}, {"phone": regex}]},
        {"_id": 0, "name": 1, "email": 1, "phone": 1},
    ).limit(10).to_list(10)
    students = await db.users.find(
        {"role": "etudiant", "$or": [{"name": regex}, {"email": regex}, {"phone": regex}]},
        {"_id": 0, "name": 1, "email": 1, "phone": 1},
    ).limit(10).to_list(10)
    seen = set()
    results = []
    for p in [*students, *leads]:
        key = (p.get("email") or "").lower() or p.get("name")
        if not key or key in seen:
            continue
        seen.add(key)
        results.append(p)
    return results[:10]

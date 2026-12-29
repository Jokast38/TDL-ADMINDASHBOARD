import logging
import re
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel

from core.database import db
from core.security import require_role
from core.utils import now_iso
from core.config import PUBLIC_FRONTEND_URL, ROLES_DOSSIERS_MGMT, ROLES_LEADS
from models.payment import PaymentToggleIn, CheckoutIn
from services import stripe_service
from services.meta_capi import send_capi_event
from services.pdf import generate_payment_receipt_pdf
from services.email import send_email
from services.staff_notify import notify_inscription_paid
from services.email_template import render_branded_email
from services.sms import send_sms
from services.lead_payment_sync import sync_lead_payment

router = APIRouter(prefix="/payments", tags=["payments"])
log = logging.getLogger(__name__)

# Chaque landing page qui vend en direct (paiement Stripe sans passer par
# /inscription) a besoin d'une page de remerciement dédiée en retour de Stripe
# — sans ça, l'utilisateur atterrit sur /inscription qui ignore tout du
# tunnel d'origine, et aucun événement Purchase (pixel/CAPI) ne peut s'y
# rattacher correctement. Étendre ce dict pour toute nouvelle landing page
# vendant en direct (voir StripeCheckout.jsx / StageLandingPage.jsx).
# "admin_walkin" : inscription sur place saisie par un agent depuis
# /admin/inscriptions (voir Inscriptions.jsx), avec retour sur une page de
# confirmation dédiée côté dashboard plutôt que le tunnel public.
_LANDING_THANK_YOU_PATHS = {
    "stage_recuperation_points": "/stage-recuperation-points/merci",
    "flash_recup_points_sept2026": "/offre-flash-points/merci",
    "admin_walkin": "/admin/paiement-confirmation",
}
_LANDING_CANCEL_PATHS = {
    "flash_recup_points_sept2026": "/offre-flash-points",
    "admin_walkin": "/admin/inscriptions",
}


async def _settings() -> dict:
    return await db.settings.find_one({"id": "global"}, {"_id": 0}) or {}


async def _mark_paid_and_notify(inscription_id: str, amount_paid: float, payment_intent: str | None):
    """Marque l'inscription payée puis envoie l'évènement CAPI Purchase et le
    reçu de paiement — factorisé entre le webhook Stripe et le filet de
    sécurité (/sync et la boucle de réconciliation périodique) pour que les
    deux chemins aient exactement le même comportement côté notification."""
    result = await db.inscriptions.update_one(
        {"id": inscription_id},
        {"$set": {
            "payment_status": "paid", "amount_paid": amount_paid,
            "stripe_payment_intent": payment_intent, "paid_at": now_iso(), "updated_at": now_iso(),
        }},
    )
    if result.matched_count == 0:
        log.warning(f"_mark_paid_and_notify : inscription {inscription_id} introuvable en base")
        return
    inscription = await db.inscriptions.find_one({"id": inscription_id}, {"_id": 0})
    if not inscription:
        return
    try:
        await send_capi_event(
            "Purchase",
            event_id=f"purchase_{inscription_id}",
            email=inscription.get("student_email"),
            phone=inscription.get("student_phone"),
            custom_data={"value": amount_paid, "currency": "EUR", "content_name": inscription.get("source") or "inscription_formation"},
            event_source_url=inscription.get("landing_url") or f"{PUBLIC_FRONTEND_URL}/inscription",
            client_ip_address=inscription.get("checkout_client_ip"),
            client_user_agent=inscription.get("checkout_user_agent"),
            fbc=inscription.get("checkout_fbc"), fbp=inscription.get("checkout_fbp"),
            external_id=inscription_id,
        )
    except Exception as e:
        log.warning(f"_mark_paid_and_notify : événement CAPI non envoyé pour {inscription_id} — {e}")
    if inscription.get("student_email"):
        try:
            import base64 as _b64
            formation = await db.formations.find_one({"id": inscription.get("formation_id")}, {"_id": 0})
            settings_doc = await _settings()
            pdf_bytes = generate_payment_receipt_pdf(inscription, formation, settings_doc)
            message = (
                f"Bonjour {inscription.get('student_name', '')},\n\n"
                f"Nous confirmons la bonne réception de votre paiement de {amount_paid:.2f} € "
                f"pour {inscription.get('formation_title', '')}.\n\n"
                f"Vous trouverez votre reçu en pièce jointe."
            )
            await send_email(
                inscription["student_email"],
                f"Reçu de paiement — {inscription.get('formation_title', '')}",
                render_branded_email(message),
                attachment={"filename": "recu-paiement.pdf", "content_b64": _b64.b64encode(pdf_bytes).decode("ascii")},
            )
        except Exception as e:
            log.warning(f"_mark_paid_and_notify : reçu de paiement non envoyé pour {inscription_id} — {e}")
    if inscription.get("student_phone"):
        await send_sms(
            inscription["student_phone"],
            f"TDL Formation : paiement de {amount_paid:.2f} € reçu pour {inscription.get('formation_title', '')}. Merci !",
            extra={"inscription_id": inscription_id}, category="paiement_recu",
        )
    try:
        await notify_inscription_paid(inscription)
    except Exception as e:
        log.warning(f"_mark_paid_and_notify : équipe non prévenue du paiement de {inscription_id} — {e}")
    # Stage réservé sur le site : la personne entre dans la session choisie
    # et reçoit sa convocation maintenant qu'elle a payé (2026-11-27).
    try:
        from services.reservations_non_payees import placer_apres_paiement
        from services.candidate_automation import convoquer_apres_paiement
        if not await placer_apres_paiement(inscription_id):
            await convoquer_apres_paiement(inscription_id)
    except Exception as e:
        log.warning(f"_mark_paid_and_notify : placement/convocation non faits pour {inscription_id} — {e}")

    # Accès Brain (TDL Brain) niveau standard pour les élèves VTC/Taxi
    # présentiel dès que le paiement Stripe est confirmé (30/11/2026, voir
    # services/elearning_access.py) - best-effort, ne doit jamais faire
    # échouer le webhook.
    try:
        from services.elearning_access import grant_standard_brain_access
        await grant_standard_brain_access(inscription)
    except Exception as e:
        log.warning(f"_mark_paid_and_notify : activation accès Brain non faite pour {inscription_id} — {e}")

    # Unification des prospects (Phase 1) : le prospect d'origine (retrouvé
    # par email/téléphone) passe en statut "payé" avec le montant réellement
    # encaissé — best-effort, ne doit jamais faire échouer le webhook.
    # Depuis le 2026-12-14 : montant encaissé seulement ; la qualification
    # (« Inscrit » = finalisée + payée) vient de services/lead_inscription_sync.py.
    await sync_lead_payment(email=inscription.get("student_email"), phone=inscription.get("student_phone"), poser_paye=False)
    from services.lead_inscription_sync import synchroniser_inscription
    await synchroniser_inscription(inscription_id)


async def sync_pending_stripe_payments() -> int:
    """Filet de sécurité automatique : relit sur Stripe l'état de toute
    inscription restée bloquée en 'processing'/'pending' alors qu'elle a une
    session Stripe associée — couvre les cas où le webhook n'a jamais atteint
    le backend (secret mal configuré, coupure réseau, retries Stripe épuisés
    avant qu'on s'en aperçoive). Voir aussi POST /payments/{iid}/sync pour le
    déclenchement manuel depuis le dashboard."""
    candidates = await db.inscriptions.find(
        {"payment_status": {"$in": ["processing", "pending"]}, "stripe_session_id": {"$exists": True, "$ne": None}},
        {"_id": 0, "id": 1, "stripe_session_id": 1},
    ).to_list(500)
    updated = 0
    for c in candidates:
        try:
            session = await stripe_service.retrieve_checkout_session(c["stripe_session_id"])
        except Exception as e:
            log.warning(f"sync_pending_stripe_payments : lecture Stripe impossible pour {c['id']} — {e}")
            continue
        stripe_status = session.get("payment_status") if isinstance(session, dict) else session.payment_status
        if stripe_status == "paid":
            amount_total = session.get("amount_total") if isinstance(session, dict) else session.amount_total
            payment_intent = session.get("payment_intent") if isinstance(session, dict) else session.payment_intent
            await _mark_paid_and_notify(c["id"], (amount_total or 0) / 100, payment_intent)
            updated += 1
    # Liens de paiement personnalisés (2026-11-27) : jusque-là seuls les
    # inscriptions étaient rattrapées, un lien payé restait « En attente » si
    # le webhook n'arrivait pas.
    updated += await sync_pending_custom_payments()
    return updated


def _champ(session, key):
    return session.get(key) if isinstance(session, dict) else getattr(session, key, None)


async def mark_custom_payment_paid(custom_payment_id: str, amount_total=None, payment_intent=None) -> bool:
    """Passe un lien de paiement personnalisé en « Payé » (webhook ou
    vérification Stripe). Ne fait rien s'il l'est déjà."""
    upd = {"status": "paid", "paid_at": now_iso(), "stripe_status": "paid"}
    if amount_total is not None:
        upd["amount_paid"] = amount_total / 100
    if payment_intent:
        upd["stripe_payment_intent"] = payment_intent if isinstance(payment_intent, str) else getattr(payment_intent, "id", None)
    res = await db.custom_payments.update_one({"id": custom_payment_id, "status": {"$ne": "paid"}}, {"$set": upd})
    if not getattr(res, "modified_count", 0):
        return False
    cp = await db.custom_payments.find_one({"id": custom_payment_id}, {"_id": 0, "stripe_url": 0})
    if cp:
        await sync_lead_payment(lead_id=cp.get("lead_id"), email=cp.get("recipient_email"), phone=cp.get("recipient_phone"))
    # Lien payé sans inscription reliée (2026-12-29, cas de Kaoutar MOURADI) :
    # la personne n'apparaissait pas dans Inscriptions. On relie son
    # inscription non payée de la même formation, sinon on la crée.
    if cp and not cp.get("inscription_id") and not cp.get("hors_inscription"):
        try:
            iid = await inscription_pour_lien(cp)
            if iid:
                cp["inscription_id"] = iid
        except Exception as e:
            log.error(f"mark_custom_payment_paid : inscription non créée pour le lien {custom_payment_id} — {e}")
    # Lien relié à une inscription (2026-12-22) : elle passe en « Payé » comme
    # après un paiement Stripe du site (reçu, convocation, prospect « Inscrit »).
    if cp and cp.get("inscription_id"):
        insc = await db.inscriptions.find_one({"id": cp["inscription_id"]}, {"_id": 0, "payment_status": 1})
        if insc and insc.get("payment_status") != "paid":
            try:
                await _mark_paid_and_notify(cp["inscription_id"], (amount_total or 0) / 100, upd.get("stripe_payment_intent"))
                await db.custom_payments.update_one({"id": custom_payment_id}, {"$set": {"inscription_payee_at": now_iso()}})
            except Exception as e:
                log.error(f"mark_custom_payment_paid : inscription {cp['inscription_id']} non passée en payé — {e}")
    return True


async def _formation_du_lien(cp: dict) -> Optional[dict]:
    """Formation choisie sur la page (formation_id), ou à défaut celle dont
    le titre est exactement l'intitulé du lien (liens créés avant le 29/12)."""
    if cp.get("formation_id"):
        return await db.formations.find_one({"id": cp["formation_id"]}, {"_id": 0})
    titre = (cp.get("title") or "").strip()
    if not titre:
        return None
    trouvees = await db.formations.find({"title": {"$regex": f"^{re.escape(titre)}$", "$options": "i"}}, {"_id": 0}).to_list(5)
    return trouvees[0] if len(trouvees) == 1 else None


async def inscription_pour_lien(cp: dict) -> Optional[str]:
    """Inscription réglée par un lien personnalisé qui n'en avait pas : celle
    de la même personne (email, sinon téléphone) pour la même formation si
    elle existe — de préférence sur la session choisie —, sinon une nouvelle
    inscription créée au nom de l'agent qui a fait le lien (formation et
    session choisies sur la page). Renvoie son id et la relie au lien ; None
    si la formation ou l'email manque (intitulé libre, lien copié sans email)."""
    formation = await _formation_du_lien(cp)
    email = (cp.get("recipient_email") or "").strip().lower()
    if not formation or not email:
        return None
    candidates = await db.inscriptions.find(
        {"student_email": email, "formation_id": formation["id"], "status": {"$ne": "annulee"}},
        {"_id": 0, "id": 1, "payment_status": 1, "stage_id": 1, "stage_choisi_id": 1, "created_at": 1},
    ).sort("created_at", -1).to_list(20)
    stage_id = cp.get("stage_id")
    non_payees = [c for c in candidates if c.get("payment_status") not in ("paid", "cpf_valide")]
    meme_session = [c for c in non_payees if stage_id and stage_id in (c.get("stage_id"), c.get("stage_choisi_id"))]
    choisie = (meme_session or non_payees or [None])[0]
    if choisie:
        iid = choisie["id"]
        if stage_id and not (choisie.get("stage_id") or choisie.get("stage_choisi_id")):
            st = await db.stages.find_one({"id": stage_id}, {"_id": 0, "formation_titre": 1, "formation_id": 1})
            if st and st.get("formation_id") == formation["id"]:
                await db.inscriptions.update_one({"id": iid}, {"$set": {"stage_choisi_id": stage_id, "stage_choisi_titre": st.get("formation_titre"), "updated_at": now_iso()}})
    else:
        from models.inscription import InscriptionIn
        from routers.inscriptions import creer_inscription
        agent = await db.users.find_one({"id": cp.get("created_by")}, {"_id": 0, "password_hash": 0, "totp_secret": 0, "totp_pending_secret": 0}) if cp.get("created_by") else None
        # Toujours un agent : l'inscription est faite par l'équipe (pas d'alerte « site public »).
        agent = agent or {"id": cp.get("created_by") or "lien_paiement", "name": "Lien de paiement", "role": "admin"}
        nom = (cp.get("recipient_name") or "").strip() or email.split("@")[0]
        base = dict(formation_id=formation["id"], student_name=nom, student_email=email, student_phone=cp.get("recipient_phone"),
                    source="lien_paiement", price=cp.get("price"), session=cp.get("session_label") or "",
                    notes=f"Inscription créée au paiement du lien « {cp.get('title') or ''} » ({cp.get('price') or 0:.2f} €)")
        try:
            res = await creer_inscription(InscriptionIn(**base, stage_id=stage_id), None, naissance_facultative=True, agent=agent)
        except HTTPException as e:
            if not stage_id:
                raise
            # Session complète ou déjà prise : inscription sans session, l'équipe la place.
            log.warning(f"inscription_pour_lien : session {stage_id} refusée ({e.detail}) — inscription sans session")
            res = await creer_inscription(InscriptionIn(**base), None, naissance_facultative=True, agent=agent)
        iid = res["inscription"]["id"]
    await db.custom_payments.update_one({"id": cp["id"]}, {"$set": {"inscription_id": iid, "inscription_creee_auto": not choisie}})
    await db.inscriptions.update_one({"id": iid}, {"$set": {"custom_payment_id": cp["id"]}})
    return iid


async def sync_custom_payment(cp: dict) -> Optional[str]:
    """Relit sur Stripe la session d'un lien personnalisé. Renvoie le statut
    Stripe (paid, unpaid...) ou « expired » ; None si Stripe est illisible."""
    try:
        session = await stripe_service.retrieve_checkout_session(cp["stripe_session_id"])
    except Exception as e:
        log.warning(f"sync_custom_payment : lecture Stripe impossible pour {cp['id']} — {e}")
        return None
    if _champ(session, "payment_status") == "paid":
        await mark_custom_payment_paid(cp["id"], _champ(session, "amount_total"), _champ(session, "payment_intent"))
        return "paid"
    statut = "expired" if _champ(session, "status") == "expired" else _champ(session, "payment_status")
    await db.custom_payments.update_one({"id": cp["id"]}, {"$set": {"stripe_status": statut, "stripe_checked_at": now_iso()}})
    return statut


async def sync_pending_custom_payments() -> int:
    """Liens non payés dont la session Stripe peut encore aboutir (une
    session expirée ne peut plus être payée : on ne la relit plus)."""
    pendants = await db.custom_payments.find(
        {"status": {"$ne": "paid"}, "stripe_status": {"$ne": "expired"}, "stripe_session_id": {"$exists": True, "$ne": None}},
        {"_id": 0, "id": 1, "stripe_session_id": 1},
    ).to_list(500)
    payes = 0
    for cp in pendants:
        if await sync_custom_payment(cp) == "paid":
            payes += 1
    return payes


@router.get("/status")
async def payments_status(user: dict = Depends(require_role("admin", "employe"))):
    s = await _settings()
    return {"configured": await stripe_service.is_configured(), "enabled": bool(s.get("payments_enabled"))}


@router.get("/public-status")
async def payments_public_status():
    """Endpoint public (page d'inscription non authentifiée) — ne renvoie
    qu'un booléen, jamais de clé ni d'info sensible."""
    s = await _settings()
    return {"enabled": bool(s.get("payments_enabled")) and await stripe_service.is_configured()}


@router.put("/toggle")
async def toggle_payments(payload: PaymentToggleIn, user: dict = Depends(require_role("admin"))):
    await db.settings.update_one(
        {"id": "global"}, {"$set": {"payments_enabled": payload.enabled, "updated_at": now_iso()}}, upsert=True
    )
    return await payments_status(user)


@router.post("/checkout")
async def create_checkout(payload: CheckoutIn, request: Request):
    """Public — appelé depuis la page d'inscription (étudiant non connecté)."""
    s = await _settings()
    if not s.get("payments_enabled"):
        raise HTTPException(status_code=400, detail="Le paiement en ligne n'est pas activé pour le moment")

    inscription = await db.inscriptions.find_one({"id": payload.inscription_id}, {"_id": 0})
    if not inscription:
        raise HTTPException(status_code=404, detail="Inscription introuvable")

    formation = await db.formations.find_one({"id": inscription["formation_id"]}, {"_id": 0})
    # Formation CPF-éligible : le paiement en ligne reste bloqué par défaut
    # (prise en charge CPF attendue), sauf si l'étudiant a explicitement
    # choisi l'auto-financement sur le formulaire d'inscription (voir
    # financing_mode dans models/inscription.py et le choix affiché côté
    # PublicInscription.jsx pour les formations éligibles).
    if formation and formation.get("cpf_eligible") and inscription.get("financing_mode") != "auto":
        raise HTTPException(status_code=400, detail="Cette formation est éligible CPF — le paiement en ligne n'est pas proposé")

    if inscription.get("payment_status") in ("paid", "cpf_valide"):
        raise HTTPException(status_code=400, detail="Cette inscription est déjà payée")

    # Lien envoyé par l'équipe (POST /payments/{iid}/envoyer-lien) : c'est
    # l'apprenant qui paie, il ne doit pas revenir sur une page du dashboard.
    thank_you_path = None if inscription.get("lien_paiement_envoye_at") else _LANDING_THANK_YOU_PATHS.get(inscription.get("source"))
    if thank_you_path:
        import urllib.parse
        session_q = urllib.parse.quote(inscription.get("session") or "")
        cancel_path = _LANDING_CANCEL_PATHS.get(inscription.get("source"), thank_you_path.rsplit("/", 1)[0])
        success_url = f"{PUBLIC_FRONTEND_URL}{thank_you_path}?inscription={inscription['id']}&value={inscription.get('price', 0)}&session={session_q}"
        cancel_url = f"{PUBLIC_FRONTEND_URL}{cancel_path}?paiement=annule&inscription={inscription['id']}"
    else:
        success_url = f"{PUBLIC_FRONTEND_URL}/inscription?paiement=succes&inscription={inscription['id']}"
        cancel_url = f"{PUBLIC_FRONTEND_URL}/inscription?paiement=annule&inscription={inscription['id']}"

    try:
        session = await stripe_service.create_checkout_session(inscription, payload.allow_klarna, success_url, cancel_url)
    except stripe_service.StripeNotConfigured as e:
        raise HTTPException(status_code=400, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        # On remonte le message Stripe réel (ex: Klarna non activé sur le compte,
        # montant hors plage éligible...) plutôt qu'un message générique — sans
        # ça, impossible de diagnostiquer une erreur de configuration Stripe.
        detail = getattr(e, "user_message", None) or str(e)
        log.warning(f"Stripe checkout error: {detail}")
        raise HTTPException(status_code=502, detail=f"Erreur Stripe : {detail}")

    if not inscription.get("checkout_started_at"):
        # Point de départ des relances de paiement abandonné (5 min / 24 h).
        await db.inscriptions.update_one({"id": inscription["id"]}, {"$set": {"checkout_started_at": now_iso()}})
    await db.inscriptions.update_one(
        {"id": inscription["id"]},
        {"$set": {
            "payment_status": "processing", "stripe_session_id": session.id,
            "allow_klarna": payload.allow_klarna, "updated_at": now_iso(),
            # Capturés ici (requête directe du navigateur) car le webhook Stripe
            # qui confirme le paiement est un appel serveur-à-serveur sans accès
            # à ce contexte — nécessaires à l'évènement Purchase CAPI pour une
            # bonne qualité de correspondance (voir services/meta_capi.py).
            "checkout_client_ip": (request.headers.get("x-forwarded-for") or "").split(",")[0].strip() or (request.client.host if request.client else None),
            "checkout_user_agent": request.headers.get("user-agent"),
            "checkout_fbc": payload.fbc, "checkout_fbp": payload.fbp,
        }},
    )
    return {"url": session.url}


class EnvoyerLienIn(BaseModel):
    price: float
    email: bool = True
    sms: bool = True


@router.post("/{iid}/envoyer-lien")
async def envoyer_lien_paiement(iid: str, payload: EnvoyerLienIn, user: dict = Depends(require_role(*ROLES_LEADS))):
    """Création d'une inscription depuis le dashboard (2026-12-08) : envoie à
    l'apprenant un lien de paiement Stripe au prix proposé, par email et/ou
    SMS. Le lien (/payments/reprendre) ouvre une page Stripe neuve à chaque
    clic, il n'expire donc pas, et le paiement arrive directement sur
    l'inscription (webhook + réconciliation habituels)."""
    from core.config import PUBLIC_BACKEND_URL
    from services.activity import log_action
    if not payload.email and not payload.sms:
        raise HTTPException(status_code=400, detail="Choisissez l'email, le SMS ou les deux")
    if round(payload.price * 100) <= 0:
        raise HTTPException(status_code=400, detail="Le prix doit être supérieur à 0")
    s = await _settings()
    if not s.get("payments_enabled") or not await stripe_service.is_configured():
        raise HTTPException(status_code=400, detail="Le paiement en ligne n'est pas activé (Paramètres → Paiements)")
    insc = await db.inscriptions.find_one({"id": iid}, {"_id": 0})
    if not insc:
        raise HTTPException(status_code=404, detail="Inscription introuvable")
    if insc.get("payment_status") in ("paid", "cpf_valide"):
        raise HTTPException(status_code=400, detail="Cette inscription est déjà réglée")
    if payload.sms and not insc.get("student_phone"):
        raise HTTPException(status_code=400, detail="Pas de téléphone sur l'inscription : SMS impossible")
    if payload.email and not insc.get("student_email"):
        raise HTTPException(status_code=400, detail="Pas d'email sur l'inscription")

    upd = {"price": round(payload.price, 2), "lien_paiement_envoye_at": now_iso(),
           "lien_paiement_envoye_par": user.get("name"), "updated_at": now_iso()}
    formation = await db.formations.find_one({"id": insc.get("formation_id")}, {"_id": 0, "cpf_eligible": 1})
    if formation and formation.get("cpf_eligible"):
        # Formation éligible CPF payée par la personne elle-même.
        upd["financing_mode"] = "auto"
    await db.inscriptions.update_one({"id": iid}, {"$set": upd})

    lien = f"{PUBLIC_BACKEND_URL}/api/payments/reprendre/{iid}"
    titre = insc.get("formation_title", "")
    prix = f"{payload.price:.2f}".replace(".", ",")
    res = {"lien": lien, "email_status": None, "sms_status": None}
    if payload.email:
        message = (f"Bonjour {insc.get('student_name') or ''},\n\n"
                   f"Votre inscription à « {titre} » est enregistrée. Montant à régler : {prix} €.\n\n"
                   "Cliquez sur le bouton ci-dessous pour payer en ligne par carte bancaire, en toute sécurité via Stripe.")
        log_mail = await send_email(insc["student_email"], f"Paiement — {titre}",
                                    render_branded_email(message, "Payer maintenant", lien))
        res["email_status"] = (log_mail or {}).get("status")
    if payload.sms:
        log_sms = await send_sms(insc["student_phone"],
                                 f"TDL Formation : voici votre lien de paiement pour {titre} ({prix} €) : {lien}",
                                 extra={"inscription_id": iid}, category="lien_paiement")
        res["sms_status"] = (log_sms or {}).get("status")
    await db.inscriptions.update_one({"id": iid}, {"$set": {
        "lien_paiement_email_status": res["email_status"], "lien_paiement_sms_status": res["sms_status"]}})
    await log_action(user, "paiement_lien_envoye", "inscription", iid, {
        "name": insc.get("student_name"), "title": titre, "price": round(payload.price, 2),
        "canaux": [c for c, ok in (("email", payload.email), ("sms", payload.sms)) if ok],
    })
    return res


@router.get("/reprendre/{iid}")
async def reprendre_paiement(iid: str, request: Request):
    """Lien des emails de relance (paiement abandonné) : ouvre une nouvelle
    page de paiement Stripe pour cette inscription."""
    from fastapi.responses import RedirectResponse
    inscription = await db.inscriptions.find_one({"id": iid}, {"_id": 0, "payment_status": 1, "allow_klarna": 1})
    if not inscription:
        return RedirectResponse(f"{PUBLIC_FRONTEND_URL}/inscription", status_code=303)
    if inscription.get("payment_status") in ("paid", "cpf_valide"):
        return RedirectResponse(f"{PUBLIC_FRONTEND_URL}/inscription?paiement=succes&inscription={iid}", status_code=303)
    try:
        res = await create_checkout(CheckoutIn(inscription_id=iid, allow_klarna=bool(inscription.get("allow_klarna"))), request)
    except HTTPException:
        return RedirectResponse(f"{PUBLIC_FRONTEND_URL}/contact", status_code=303)
    return RedirectResponse(res["url"], status_code=303)


@router.post("/sync-pending")
async def run_sync_pending_payments(user: dict = Depends(require_role("admin", "employe"))):
    """Déclenchement manuel de la réconciliation Stripe (voir aussi la boucle
    de fond toutes les 15 min dans server.py) — utile pour forcer une
    vérification immédiate sans attendre le prochain passage automatique."""
    updated = await sync_pending_stripe_payments()
    return {"updated": updated}


@router.post("/{iid}/sync")
async def sync_payment_from_stripe(iid: str, user: dict = Depends(require_role("admin", "employe"))):
    """Filet de sécurité : relit l'état réel du paiement directement sur
    Stripe et met à jour l'inscription en conséquence — utile si le webhook
    n'a pas mis à jour le dashboard (secret de webhook mal configuré,
    paiement différé type Klarna, retry Stripe épuisé...). Évite d'avoir à
    corriger manuellement le statut."""
    inscription = await db.inscriptions.find_one({"id": iid}, {"_id": 0})
    if not inscription:
        raise HTTPException(status_code=404, detail="Inscription introuvable")
    if not inscription.get("stripe_session_id"):
        raise HTTPException(status_code=400, detail="Aucune session de paiement Stripe associée à cette inscription")
    try:
        session = await stripe_service.retrieve_checkout_session(inscription["stripe_session_id"])
    except stripe_service.StripeNotConfigured as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Erreur Stripe : {e}")

    stripe_status = session.get("payment_status") if isinstance(session, dict) else session.payment_status
    if stripe_status == "paid" and inscription.get("payment_status") != "paid":
        amount_total = session.get("amount_total") if isinstance(session, dict) else session.amount_total
        payment_intent = session.get("payment_intent") if isinstance(session, dict) else session.payment_intent
        amount_paid = (amount_total or 0) / 100
        await _mark_paid_and_notify(iid, amount_paid, payment_intent)
        return {"updated": True, "payment_status": "paid", "stripe_payment_status": stripe_status}
    return {"updated": False, "payment_status": inscription.get("payment_status"), "stripe_payment_status": stripe_status}


@router.post("/webhook")
async def stripe_webhook(request: Request):
    payload = await request.body()
    sig_header = request.headers.get("stripe-signature", "")
    try:
        event = await stripe_service.construct_webhook_event(payload, sig_header)
    except stripe_service.StripeNotConfigured as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        log.warning(f"Stripe webhook signature invalide: {e}")
        raise HTTPException(status_code=400, detail="Signature invalide")

    event_type = event["type"]
    log.info(f"Stripe webhook reçu : {event_type}")

    # Klarna (et les autres moyens de paiement différés) : checkout.session.completed
    # se déclenche immédiatement mais avec payment_status="unpaid" — le paiement
    # réel n'est confirmé que plus tard par un évènement async_payment_succeeded/
    # failed séparé. Ne traiter "completed" comme payé que si Stripe le confirme
    # déjà à ce stade (cas normal carte bancaire) ; sinon attendre l'évènement
    # async correspondant. Ignorer cette distinction est la cause la plus probable
    # d'un paiement confirmé côté Stripe mais resté "en attente" côté dashboard.
    if event_type in ("checkout.session.completed", "checkout.session.async_payment_succeeded"):
        session = event["data"]["object"]
        inscription_id = (session.get("metadata") or {}).get("inscription_id")
        custom_payment_id = (session.get("metadata") or {}).get("custom_payment_id")
        if custom_payment_id:
            if event_type == "checkout.session.completed" and session.get("payment_status") != "paid":
                pass  # paiement différé, attend l'évènement async
            else:
                await mark_custom_payment_paid(custom_payment_id, session.get("amount_total"), session.get("payment_intent"))
        elif not inscription_id:
            log.warning(f"Stripe webhook {event_type} : metadata.inscription_id absent (session {session.get('id')}) — aucune mise à jour possible")
        elif event_type == "checkout.session.completed" and session.get("payment_status") != "paid":
            log.info(f"Stripe webhook completed : paiement différé (payment_status={session.get('payment_status')}) pour {inscription_id}, en attente de la confirmation async")
        else:
            try:
                amount_paid = (session.get("amount_total") or 0) / 100
                await _mark_paid_and_notify(inscription_id, amount_paid, session.get("payment_intent"))
            except Exception as e:
                log.error(f"Stripe webhook {event_type} : échec mise à jour inscription {inscription_id} — {e}")
                raise
    elif event_type == "checkout.session.async_payment_failed":
        session = event["data"]["object"]
        inscription_id = (session.get("metadata") or {}).get("inscription_id")
        if inscription_id:
            await db.inscriptions.update_one(
                {"id": inscription_id, "payment_status": "processing"},
                {"$set": {"payment_status": "pending", "updated_at": now_iso()}},
            )
            log.info(f"Stripe webhook async_payment_failed : inscription {inscription_id} repassée en attente")
            insc = await db.inscriptions.find_one({"id": inscription_id}, {"_id": 0})
            if insc and insc.get("student_email"):
                message = (
                    f"Bonjour {insc.get('student_name', '')},\n\n"
                    f"Votre paiement pour {insc.get('formation_title', '')} n'a pas pu être finalisé. "
                    f"Vous pouvez réessayer depuis votre espace ou nous contacter directement."
                )
                await send_email(
                    insc["student_email"],
                    "Votre paiement n'a pas abouti",
                    render_branded_email(message),
                )
    elif event_type == "checkout.session.expired":
        session = event["data"]["object"]
        inscription_id = (session.get("metadata") or {}).get("inscription_id")
        if inscription_id:
            await db.inscriptions.update_one(
                {"id": inscription_id, "payment_status": "processing"},
                {"$set": {"payment_status": "pending", "updated_at": now_iso()}},
            )

    return {"received": True}


@router.get("/{iid}/receipt")
async def download_receipt(iid: str, user: dict = Depends(require_role(*ROLES_DOSSIERS_MGMT))):
    """Reçu PDF téléchargeable une fois l'inscription payée — utilisé depuis
    la page de confirmation de paiement (inscription sur place, voir
    PaiementConfirmation.jsx)."""
    inscription = await db.inscriptions.find_one({"id": iid}, {"_id": 0})
    if not inscription:
        raise HTTPException(status_code=404, detail="Inscription introuvable")
    if inscription.get("payment_status") != "paid":
        raise HTTPException(status_code=400, detail="Cette inscription n'est pas encore marquée comme payée")
    formation = await db.formations.find_one({"id": inscription.get("formation_id")}, {"_id": 0})
    settings_doc = await _settings()
    pdf_bytes = generate_payment_receipt_pdf(inscription, formation, settings_doc)
    return Response(content=pdf_bytes, media_type="application/pdf", headers={
        "Content-Disposition": f'inline; filename="recu-{iid[:8]}.pdf"'
    })

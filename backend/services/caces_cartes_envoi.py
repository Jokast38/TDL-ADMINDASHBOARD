"""Envoi différé des cartes CACES® (demande du 2026-12-11) : le bouton
« Envoyer les résultats » n'envoie plus que le message de réussite et
l'attestation de formation ; la carte part toute seule par email
CARTE_DELAI_JOURS jours plus tard.

Le bouton pose sur la carte (db.caces_certificates) :
  carte_envoi_prevu_le : date d'envoi (AAAA-MM-JJ, heure de Paris)
  carte_envoi_email    : adresse à laquelle les résultats sont partis
La boucle de server.py appelle `envoyer_cartes_prevues()` ; une carte envoyée
reçoit `carte_envoyee_at`. Une carte incomplète (date de naissance ou photo
manquante) n'est pas envoyée : `carte_envoi_bloque` dit ce qui manque, et
l'équipe est prévenue une fois."""
import base64
import logging
from datetime import timedelta

from core.database import db
from core.paris import aujourd_hui_iso
from core.utils import now_iso

logger = logging.getLogger(__name__)

CARTE_DELAI_JOURS = 10


def date_envoi_carte(depuis: str | None = None) -> str:
    from datetime import date
    jour = date.fromisoformat(depuis or aujourd_hui_iso())
    return (jour + timedelta(days=CARTE_DELAI_JOURS)).isoformat()


async def _photo(cert: dict) -> bool:
    dossier_ids = [c.get("dossier_id") for c in cert.get("categories") or [] if c.get("dossier_id")]
    if not dossier_ids:
        return False
    d = await db.dossiers.find({"id": {"$in": dossier_ids}}, {"_id": 0, "id_photo_path": 1}).to_list(20)
    return any(x.get("id_photo_path") for x in d)


def _manque(cert: dict, photo: bool) -> list:
    out = []
    if not cert.get("date_naissance"):
        out.append("date de naissance")
    if not photo:
        out.append("photo")
    return out


async def email_du_titulaire(cert: dict) -> str | None:
    """Adresse du titulaire : celle des résultats, sinon examens, dossier,
    inscription ou compte (jamais une adresse provisoire « sans-email »)."""
    from services.email import is_placeholder_email

    def reel(e):
        return e if e and not is_placeholder_email(e) else None
    if reel(cert.get("carte_envoi_email")):
        return cert["carte_envoi_email"]
    sid = cert.get("student_id")
    if sid:
        for a in await db.caces_exam_attempts.find({"student_id": sid}, {"_id": 0, "student_email": 1}).to_list(20):
            if reel(a.get("student_email")):
                return a["student_email"]
    dossier_ids = [c.get("dossier_id") for c in cert.get("categories") or [] if c.get("dossier_id")]
    if dossier_ids:
        for d in await db.dossiers.find({"id": {"$in": dossier_ids}}, {"_id": 0, "student_email": 1}).to_list(20):
            if reel(d.get("student_email")):
                return d["student_email"]
    if sid:
        for i in await db.inscriptions.find({"student_id": sid}, {"_id": 0, "student_email": 1}).to_list(20):
            if reel(i.get("student_email")):
                return i["student_email"]
        u = await db.users.find_one({"id": sid}, {"_id": 0, "email": 1}) or {}
        if reel(u.get("email")):
            return u["email"]
    return None


async def envoyer_carte(cert: dict, manuel: bool = False) -> dict:
    """Envoie la carte maintenant. Renvoie {"status": "sent" | "bloque" | "echec", ...}.
    `manuel` : bouton « Envoyer la carte » de l'équipe (pas de notification
    d'équipe si incomplète, l'erreur s'affiche directement)."""
    from routers.caces import _card_pdf
    from services.email import send_email
    from services.email_template import render_branded_email
    from core.config import PUBLIC_FRONTEND_URL
    from core.utils import format_date_long_fr

    manque = _manque(cert, await _photo(cert))
    if manque:
        raison = f"À compléter avant l'envoi de la carte : {', '.join(manque)}"
        if manuel:
            return {"status": "bloque", "raison": raison}
        if cert.get("carte_envoi_bloque") != raison:
            await db.caces_certificates.update_one({"id": cert["id"]}, {"$set": {"carte_envoi_bloque": raison}})
            try:
                from core.config import ROLES_DOSSIERS_MGMT
                from services.staff_notify import _assigned_staff, queue_recap_event, send_push_to_users
                texte = (f"🪪 Carte CACES® non envoyée — {cert.get('student_name', '')} : {raison}. "
                         "Elle partira automatiquement dès que ce sera complété.")
                await queue_recap_event("CACES", texte, "/admin/caces", ROLES_DOSSIERS_MGMT)
                equipe = await _assigned_staff("CACES", None, ROLES_DOSSIERS_MGMT)
                if equipe:
                    await send_push_to_users([m["id"] for m in equipe], "Carte CACES® non envoyée", texte, "/admin/caces")
            except Exception as e:  # la notification ne doit pas bloquer la boucle
                logger.warning(f"Carte CACES {cert['id']} : notification équipe impossible — {e}")
        return {"status": "bloque", "raison": raison}

    email = await email_du_titulaire(cert)
    if not email:
        return {"status": "echec", "raison": "pas d'adresse email"}
    cats = [c["category"] for c in cert.get("categories") or []]
    corps = (
        f"Bonjour {cert.get('student_name', '')},\n\n"
        f"Vous trouverez en pièce jointe votre carte CACES® R.489 "
        f"({'catégories' if len(cats) > 1 else 'catégorie'} {', '.join(cats)}), "
        f"valable jusqu'au {format_date_long_fr(cert.get('expiration_date', ''))}.\n\n"
        "Son authenticité peut être vérifiée à tout moment en scannant son QR code, "
        f"ou avec son numéro sur {PUBLIC_FRONTEND_URL}/verif-caces.\n\n"
        "Pour toute question, contactez-nous : contact@tdl-formation.fr."
    )
    pdf = await _card_pdf(cert)
    log = await send_email(
        email, "Votre carte CACES®", render_branded_email(corps),
        attachment=[{"filename": "carte_caces.pdf", "content_b64": base64.b64encode(pdf).decode()}],
        extra={"caces_certificate_id": cert["id"]},
    )
    if log.get("status") not in ("sent", "mocked"):
        return {"status": "echec", "raison": log.get("status")}
    await db.caces_certificates.update_one({"id": cert["id"]}, {"$set": {
        "carte_envoyee_at": now_iso(), "carte_envoi_bloque": None, "carte_envoi_email": email,
        "updated_at": now_iso()}})
    return {"status": "sent", "email": email}


async def envoyer_cartes_prevues() -> int:
    """Cartes dont la date d'envoi est arrivée et pas encore envoyées."""
    today = aujourd_hui_iso()
    certs = await db.caces_certificates.find({"carte_envoi_prevu_le": {"$lte": today}}, {"_id": 0}).to_list(500)
    envoyees = 0
    for cert in certs:
        if not cert.get("carte_envoi_prevu_le") or cert["carte_envoi_prevu_le"] > today or cert.get("carte_envoyee_at"):
            continue
        try:
            if (await envoyer_carte(cert))["status"] == "sent":
                envoyees += 1
        except Exception as e:
            logger.warning(f"Carte CACES {cert.get('id')} : envoi impossible — {e}")
    return envoyees

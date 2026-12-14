"""Changement d'adresse email par l'utilisateur lui-même, dans tous les
espaces (équipe, formateurs, élèves) — demande du 2026-12-14 (Anas).

1. POST /auth/email/demande  {new_email, password} : mot de passe vérifié,
   lien de confirmation (24 h, usage unique) envoyé à la NOUVELLE adresse,
   simple avis à l'ancienne. Rien ne change encore.
2. POST /auth/email/confirmer {token} : clic sur le lien → l'adresse change
   (connexion avec la nouvelle adresse dès lors). Pour un élève, elle est
   reportée sur ses inscriptions, dossiers et examens CACES pour que les
   prochains emails (convocations, résultats, carte) partent au bon endroit.
"""
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from html import escape

from fastapi import HTTPException

from core.config import PUBLIC_FRONTEND_URL
from core.database import db
from core.utils import now_iso
from services.email import send_email

TOKEN_TTL = timedelta(hours=24)
# Collections où l'adresse d'un élève est recopiée (student_id + student_email).
COPIES_ELEVE = ("inscriptions", "dossiers", "caces_exam_attempts")


async def _adresse_libre(email: str, user_id: str) -> None:
    other = await db.users.find_one({"email": email}, {"_id": 0, "id": 1})
    if other and other["id"] != user_id:
        raise HTTPException(status_code=409, detail="Cette adresse email est déjà utilisée par un autre compte")


async def demander(user: dict, new_email: str) -> dict:
    new_email = new_email.strip().lower()
    if new_email == (user.get("email") or "").lower():
        raise HTTPException(status_code=400, detail="C'est déjà votre adresse actuelle")
    await _adresse_libre(new_email, user["id"])
    await db.email_change_tokens.update_many({"user_id": user["id"], "used": False}, {"$set": {"used": True}})
    token = secrets.token_urlsafe(32)
    await db.email_change_tokens.insert_one({
        "id": str(uuid.uuid4()), "user_id": user["id"], "token": token, "used": False,
        "old_email": user.get("email"), "new_email": new_email, "created_at": now_iso(),
        "expires_at": (datetime.now(timezone.utc) + TOKEN_TTL).isoformat(),
    })
    nom = escape(user.get("name") or "")
    lien = f"{PUBLIC_FRONTEND_URL}/confirmer-email?token={token}"
    await send_email(new_email, "Confirmez votre nouvelle adresse email — TDL Formation", f"""
    <p>Bonjour {nom},</p>
    <p>Vous avez demandé à utiliser cette adresse pour votre compte TDL Formation.
    Cliquez sur le bouton pour confirmer le changement :</p>
    <p><a href="{lien}" style="display:inline-block;padding:10px 20px;background:#0a0a0a;color:#fff;text-decoration:none;border-radius:6px;">
      Confirmer ma nouvelle adresse →</a></p>
    <p>Ce lien est valable 24 heures. Si vous n'êtes pas à l'origine de cette demande, ignorez cet email :
    rien ne sera modifié.</p>
    """)
    if user.get("email"):
        await send_email(user["email"], "Demande de changement d'adresse email — TDL Formation", f"""
        <p>Bonjour {nom},</p>
        <p>Une demande de changement de l'adresse email de votre compte TDL Formation vient d'être faite,
        vers <b>{escape(new_email)}</b>. Le changement ne sera effectif qu'après confirmation depuis cette nouvelle adresse.</p>
        <p>Si vous n'êtes pas à l'origine de cette demande, changez votre mot de passe et prévenez-nous au 01 80 90 72 49.</p>
        """)
    return {"ok": True, "new_email": new_email}


async def confirmer(token: str) -> dict:
    record = await db.email_change_tokens.find_one({"token": token}, {"_id": 0})
    if not record or record.get("used"):
        raise HTTPException(status_code=400, detail="Lien invalide ou déjà utilisé")
    if datetime.now(timezone.utc) > datetime.fromisoformat(record["expires_at"]):
        raise HTTPException(status_code=400, detail="Ce lien a expiré : refaites la demande depuis votre espace")
    user = await db.users.find_one({"id": record["user_id"]}, {"_id": 0, "id": 1, "role": 1, "name": 1})
    if not user:
        raise HTTPException(status_code=404, detail="Compte introuvable")
    new_email = record["new_email"]
    await _adresse_libre(new_email, user["id"])
    await db.users.update_one({"id": user["id"]}, {"$set": {
        "email": new_email, "email_precedent": record.get("old_email"), "email_modifie_le": now_iso(), "updated_at": now_iso()}})
    await db.email_change_tokens.update_one({"token": token}, {"$set": {"used": True, "confirmed_at": now_iso()}})
    if user.get("role") == "etudiant":
        for coll in COPIES_ELEVE:
            await getattr(db, coll).update_many({"student_id": user["id"]}, {"$set": {"student_email": new_email}})
    from services.activity import log_action
    await log_action({**user, "email": new_email}, "email_modifie", "user", user["id"],
                     {"ancien": record.get("old_email"), "nouveau": new_email})
    return {"ok": True, "email": new_email}

import uuid
import secrets
from datetime import datetime, timezone
from fastapi import APIRouter, Depends
from fastapi.responses import Response

from core.database import db
from core.security import (
    hash_password, verify_password, create_access_token, get_current_user,
    create_pending_2fa_token, verify_pending_2fa_token, require_role,
)
from core.utils import now_iso
from core.config import COOKIE_SECURE
from models.auth import (
    RegisterIn, LoginIn, ForgotPasswordIn, ResetPasswordIn, ChangePasswordIn,
    TwoFaVerifyLoginIn, TwoFaEnableIn, TwoFaDisableIn,
)
from services.password_reset import create_reset_token, send_reset_link_email
from services import twofa
from services.security_log import log_security_event
from fastapi import HTTPException
from pydantic import BaseModel, EmailStr

router = APIRouter(prefix="/auth", tags=["auth"])


@router.post("/register")
async def register(payload: RegisterIn, response: Response):
    existing = await db.users.find_one({"email": payload.email.lower()})
    if existing:
        raise HTTPException(status_code=400, detail="Email déjà utilisé")
    user_id = str(uuid.uuid4())
    doc = {
        "id": user_id, "email": payload.email.lower(), "name": payload.name,
        "role": payload.role if payload.role in ("etudiant",) else "etudiant",
        "phone": payload.phone, "password_hash": hash_password(payload.password),
        "created_at": now_iso(), "active": True
    }
    await db.users.insert_one(doc)
    token = create_access_token(user_id, doc["email"], doc["role"])
    response.set_cookie("access_token", token, httponly=True, secure=COOKIE_SECURE, samesite="lax", max_age=86400, path="/")
    doc.pop("_id", None)
    return {"token": token, "user": {k: v for k, v in doc.items() if k != "password_hash"}}


@router.post("/login")
async def login(payload: LoginIn, response: Response):
    user = await db.users.find_one({"email": payload.email.lower()})
    if not user or not verify_password(payload.password, user["password_hash"]):
        await log_security_event("login", "Identifiants invalides", {"email": payload.email.lower()})
        raise HTTPException(status_code=401, detail="Identifiants invalides")
    acc_status = user.get("account_status", "actif" if user.get("active", True) else "suspendu")
    if acc_status == "suspendu":
        raise HTTPException(status_code=403, detail="Ce compte a été suspendu. Contactez l'administration.")
    if acc_status == "archive":
        raise HTTPException(status_code=403, detail="Ce compte a été archivé et n'est plus accessible.")

    # Double authentification (27/11/2026) — le mot de passe est bon mais, si la 2FA est
    # activée sur ce compte, on ne pose PAS le cookie de session ici : le front doit
    # d'abord appeler /auth/2fa/verify-login avec le code TOTP et ce jeton temporaire.
    if user.get("totp_enabled"):
        return {"needs_2fa": True, "pending_token": create_pending_2fa_token(user["id"])}

    token = create_access_token(user["id"], user["email"], user["role"])
    response.set_cookie("access_token", token, httponly=True, secure=COOKIE_SECURE, samesite="lax", max_age=86400, path="/")
    user.pop("password_hash", None)
    user.pop("totp_secret", None)
    user.pop("totp_pending_secret", None)
    user.pop("_id", None)
    return {"token": token, "user": user}


@router.post("/2fa/verify-login")
async def two_fa_verify_login(payload: TwoFaVerifyLoginIn, response: Response):
    """Deuxième étape du login quand la 2FA est activée (voir /auth/login ci-dessus) -
    vérifie le code TOTP et pose le vrai cookie de session seulement si correct."""
    user_id = verify_pending_2fa_token(payload.pending_token)
    user = await db.users.find_one({"id": user_id})
    if not user or not user.get("totp_enabled") or not user.get("totp_secret"):
        raise HTTPException(status_code=401, detail="2FA non configurée pour ce compte")
    if not twofa.verify_code(user["totp_secret"], payload.code):
        await log_security_event("2fa_verify_login", "Code TOTP incorrect", {"user_id": user["id"], "email": user["email"]})
        raise HTTPException(status_code=401, detail="Code incorrect")

    token = create_access_token(user["id"], user["email"], user["role"])
    response.set_cookie("access_token", token, httponly=True, secure=COOKIE_SECURE, samesite="lax", max_age=86400, path="/")
    user.pop("password_hash", None)
    user.pop("totp_secret", None)
    user.pop("totp_pending_secret", None)
    user.pop("_id", None)
    return {"token": token, "user": user}


@router.get("/2fa/status")
async def two_fa_status(user: dict = Depends(get_current_user)):
    return {"enabled": bool(user.get("totp_enabled"))}


@router.post("/2fa/setup")
async def two_fa_setup(user: dict = Depends(get_current_user)):
    """Génère un secret TOTP en attente (pas encore actif - voir /2fa/enable) et le QR
    code à scanner. Remplace tout secret en attente précédent si l'utilisateur relance
    l'enrôlement sans avoir confirmé."""
    secret = twofa.generate_secret()
    await db.users.update_one({"id": user["id"]}, {"$set": {"totp_pending_secret": secret, "updated_at": now_iso()}})
    return {"secret": secret, "qr_code": twofa.qr_code_data_uri(secret, user["email"])}


@router.post("/2fa/enable")
async def two_fa_enable(payload: TwoFaEnableIn, user: dict = Depends(get_current_user)):
    """Confirme l'enrôlement : le code doit correspondre au secret EN ATTENTE posé par
    /2fa/setup - preuve que l'app TOTP du candidat est bien synchronisée avant d'activer
    réellement la 2FA (sinon risque de se verrouiller soi-même hors de son compte)."""
    full_user = await db.users.find_one({"id": user["id"]}, {"_id": 0})
    pending_secret = full_user.get("totp_pending_secret") if full_user else None
    if not pending_secret:
        raise HTTPException(status_code=400, detail="Aucun enrôlement 2FA en attente — relancez /2fa/setup")
    if not twofa.verify_code(pending_secret, payload.code):
        raise HTTPException(status_code=400, detail="Code incorrect")
    await db.users.update_one(
        {"id": user["id"]},
        {"$set": {"totp_secret": pending_secret, "totp_enabled": True, "updated_at": now_iso()}, "$unset": {"totp_pending_secret": ""}},
    )
    return {"ok": True}


@router.post("/2fa/disable")
async def two_fa_disable(payload: TwoFaDisableIn, user: dict = Depends(get_current_user)):
    full_user = await db.users.find_one({"id": user["id"]}, {"_id": 0})
    if not full_user or not verify_password(payload.current_password, full_user["password_hash"]):
        raise HTTPException(status_code=401, detail="Mot de passe actuel incorrect")
    await db.users.update_one(
        {"id": user["id"]},
        {"$set": {"totp_enabled": False, "updated_at": now_iso()}, "$unset": {"totp_secret": "", "totp_pending_secret": ""}},
    )
    return {"ok": True}


@router.post("/forgot-password")
async def forgot_password(payload: ForgotPasswordIn):
    """Toujours la même réponse, que l'email existe ou non — ne jamais révéler
    si une adresse est enregistrée (évite l'énumération de comptes)."""
    user = await db.users.find_one({"email": payload.email.lower()}, {"_id": 0})
    if user:
        token = await create_reset_token(user["id"])
        await send_reset_link_email(user, token, triggered_by_admin=False)
    return {"ok": True}


@router.post("/reset-password")
async def reset_password(payload: ResetPasswordIn):
    record = await db.password_reset_tokens.find_one({"token": payload.token, "used": False}, {"_id": 0})
    if not record:
        raise HTTPException(status_code=400, detail="Lien invalide ou déjà utilisé")
    expires_at = datetime.fromisoformat(record["expires_at"])
    if datetime.now(timezone.utc) > expires_at:
        raise HTTPException(status_code=400, detail="Ce lien a expiré, demandez-en un nouveau")
    await db.users.update_one(
        {"id": record["user_id"]},
        {"$set": {"password_hash": hash_password(payload.new_password), "must_change_password": False, "updated_at": now_iso()}},
    )
    await db.password_reset_tokens.update_one({"token": payload.token}, {"$set": {"used": True}})
    return {"ok": True}


@router.post("/change-password")
async def change_password(payload: ChangePasswordIn, user: dict = Depends(get_current_user)):
    full_user = await db.users.find_one({"id": user["id"]}, {"_id": 0})
    if not full_user or not verify_password(payload.current_password, full_user["password_hash"]):
        raise HTTPException(status_code=401, detail="Mot de passe actuel incorrect")
    await db.users.update_one(
        {"id": user["id"]},
        {"$set": {"password_hash": hash_password(payload.new_password), "must_change_password": False, "updated_at": now_iso()}},
    )
    return {"ok": True}


class EmailChangeIn(BaseModel):
    new_email: EmailStr
    password: str


class EmailConfirmIn(BaseModel):
    token: str


@router.post("/email/demande")
async def demande_changement_email(payload: EmailChangeIn, user: dict = Depends(get_current_user)):
    """Changement d'email par l'utilisateur (tous les espaces, 2026-12-14) :
    mot de passe exigé, lien de confirmation envoyé à la nouvelle adresse —
    services/email_change.py."""
    full_user = await db.users.find_one({"id": user["id"]}, {"_id": 0})
    if not full_user or not verify_password(payload.password, full_user.get("password_hash") or ""):
        raise HTTPException(status_code=401, detail="Mot de passe incorrect")
    from services import email_change
    return await email_change.demander(full_user, payload.new_email)


@router.post("/email/confirmer")
async def confirmer_changement_email(payload: EmailConfirmIn):
    from services import email_change
    return await email_change.confirmer(payload.token)


@router.post("/logout")
async def logout(response: Response):
    response.delete_cookie("access_token", path="/")
    return {"ok": True}


@router.get("/me")
async def me(user: dict = Depends(get_current_user)):
    return user


@router.get("/security-logs")
async def security_logs(user: dict = Depends(require_role("admin"))):
    """Tentatives de connexion échouées et accès refusés par un garde de rôle (voir
    services/security_log.py, core/security.py require_role) - demandé le 27/11/2026
    pour détecter rapidement un incident (obligation Uber de notification sous 24h)."""
    entries = await db.security_logs.find({}, {"_id": 0}).sort("created_at", -1).to_list(200)
    return {"entries": entries}

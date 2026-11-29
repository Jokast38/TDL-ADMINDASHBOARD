import asyncio
import bcrypt
import jwt
import uuid
from datetime import datetime, timezone, timedelta
from fastapi import HTTPException, Request, Depends

from .config import JWT_SECRET, JWT_ALGORITHM, COOKIE_SECURE
from .database import db


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def verify_password(plain: str, hashed: str) -> bool:
    try:
        return bcrypt.checkpw(plain.encode("utf-8"), hashed.encode("utf-8"))
    except Exception:
        return False


def create_access_token(user_id: str, email: str, role: str) -> str:
    payload = {
        "sub": user_id, "email": email, "role": role,
        "exp": datetime.now(timezone.utc) + timedelta(hours=24),
        "type": "access"
    }
    return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGORITHM)


# Double authentification (2FA/TOTP, 27/11/2026) — jeton temporaire émis une fois le mot
# de passe validé mais AVANT que le code TOTP ne soit vérifié (voir routers/auth.py
# login/2fa/verify-login). Volontairement de type différent ("pending_2fa") et très
# court (5 min) : get_current_user ci-dessous le rejette explicitement, impossible de
# l'utiliser comme un vrai token d'accès même s'il fuite.
def create_pending_2fa_token(user_id: str) -> str:
    payload = {"sub": user_id, "exp": datetime.now(timezone.utc) + timedelta(minutes=5), "type": "pending_2fa"}
    return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGORITHM)


def verify_pending_2fa_token(token: str) -> str:
    """Renvoie le user_id si le jeton est un pending_2fa valide, lève sinon."""
    try:
        payload = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
    except jwt.PyJWTError:
        raise HTTPException(status_code=401, detail="Session de connexion expirée, recommencez")
    if payload.get("type") != "pending_2fa":
        raise HTTPException(status_code=401, detail="Jeton invalide")
    return payload["sub"]


async def get_current_user(request: Request) -> dict:
    token = request.cookies.get("access_token")
    if not token:
        auth = request.headers.get("Authorization", "")
        if auth.startswith("Bearer "):
            token = auth[7:]
    if not token:
        raise HTTPException(status_code=401, detail="Non authentifié")
    try:
        payload = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
        # Un jeton "pending_2fa" (2FA pas encore vérifiée) ne doit JAMAIS pouvoir servir
        # de session normale, même si on l'envoie à la place d'un vrai access_token.
        if payload.get("type") != "access":
            raise HTTPException(status_code=401, detail="Authentification incomplète (2FA requise)")
        user = await db.users.find_one({"id": payload["sub"]}, {"_id": 0, "password_hash": 0, "totp_secret": 0, "totp_pending_secret": 0})
        if not user:
            raise HTTPException(status_code=401, detail="Utilisateur introuvable")
        # Heartbeat de connexion (throttlé en interne) pour le suivi RH du temps
        # de connexion — en tâche de fond pour ne jamais ralentir la requête.
        from services.activity import ping_session
        asyncio.create_task(ping_session(user["id"]))
        return user
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Token expiré")
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail="Token invalide")


async def get_optional_user(request: Request) -> dict | None:
    """Comme get_current_user, mais ne lève jamais — pour les routes
    publiques (ex: POST /inscriptions, utilisée à la fois par le formulaire
    public sans authentification ET par un agent qui inscrit quelqu'un sur
    place depuis le dashboard) qui ont besoin de savoir SI un membre du staff
    est à l'origine de l'appel, sans rendre l'authentification obligatoire."""
    token = request.cookies.get("access_token")
    if not token:
        auth = request.headers.get("Authorization", "")
        if auth.startswith("Bearer "):
            token = auth[7:]
    if not token:
        return None
    try:
        payload = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
        return await db.users.find_one({"id": payload["sub"]}, {"_id": 0, "password_hash": 0, "totp_secret": 0, "totp_pending_secret": 0})
    except Exception:
        return None


def require_role(*roles):
    async def dep(user: dict = Depends(get_current_user)):
        if user.get("role") not in roles:
            # Journalisation sécurité (27/11/2026, voir services/security_log.py) - pas
            # d'await ici pour ne jamais ralentir le rejet, import différé pour éviter un
            # cycle (security_log ne dépend pas de core.security).
            from services.security_log import log_security_event
            import asyncio
            asyncio.create_task(log_security_event(
                "require_role", "Rôle insuffisant", {"user_id": user.get("id"), "role": user.get("role"), "required": roles}
            ))
            raise HTTPException(status_code=403, detail="Accès refusé")
        return user
    return dep

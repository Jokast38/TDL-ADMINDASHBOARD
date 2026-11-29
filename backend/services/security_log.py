import uuid

from core.database import db
from core.utils import now_iso

# Journal des incidents de sécurité (27/11/2026) — demandé par la direction avant le
# partenariat Uber (obligation de détecter un incident sous 24h, voir le fil email
# Roddy du 24/10/2026). Distinct des logs applicatifs classiques : tentatives de
# connexion échouées et accès refusés par un garde de rôle (core.security.require_role).
# Jamais bloquant pour la requête qui le déclenche (best-effort).
async def log_security_event(check: str, detail: str, metadata: dict | None = None) -> None:
    try:
        await db.security_logs.insert_one({
            "id": str(uuid.uuid4()),
            "check": check,
            "detail": detail,
            "metadata": metadata or {},
            "created_at": now_iso(),
        })
    except Exception:
        pass

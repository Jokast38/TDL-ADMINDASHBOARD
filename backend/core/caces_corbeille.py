"""Archive des suppressions et remplacements CACES (demande du 2026-12-23,
contrôle anti-fraude) : rien de ce qui touche un examen n'est effacé sans
laisser une copie complète de l'état d'avant, avec QUI l'a fait et QUAND.

Collection `caces_suppressions` (jamais purgée) ; l'entrée du journal
d'activité correspondante porte son `archive_id`, et
GET /caces/suppressions/{id} permet à l'admin de relire l'objet supprimé.
"""
import uuid
from typing import Any, Optional

from core.database import db
from core.utils import now_iso


async def archiver(user: dict, type_: str, objet: Any, stage: Optional[dict] = None, **meta) -> str:
    """Copie intégrale de `objet` avant suppression ou remplacement. Renvoie
    l'id de l'archive (à mettre dans le journal)."""
    doc = {
        "id": str(uuid.uuid4()), "type": type_, "objet": objet,
        "stage_id": (stage or {}).get("id"), "par_id": user.get("id"), "par_name": user.get("name"),
        "par_role": user.get("role"), "le": now_iso(), **{k: v for k, v in meta.items() if v is not None},
    }
    await db.caces_suppressions.insert_one(dict(doc))
    return doc["id"]

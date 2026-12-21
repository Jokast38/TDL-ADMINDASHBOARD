import uuid
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException

from core.database import db
from core.security import require_role
from core.utils import now_iso, slugify
from models.formation import FormationIn
from services.fiches_formations import fiche

router = APIRouter(prefix="/formations", tags=["formations"])


async def _unique_slug(title: str, exclude_id: Optional[str] = None) -> str:
    """Slug lisible et indexable (ex: /formations/caces-r489) plutôt que
    l'UUID brut utilisé jusqu'ici pour /formations/{id} — sans mot-clé dans
    l'URL, Google a beaucoup plus de mal à comprendre le sujet de la page.
    Ajoute un suffixe numérique en cas de collision (deux formations au
    titre identique)."""
    base = slugify(title)
    slug = base
    n = 2
    while True:
        q = {"slug": slug}
        if exclude_id:
            q["id"] = {"$ne": exclude_id}
        existing = await db.formations.find_one(q, {"_id": 0, "id": 1})
        if not existing:
            return slug
        slug = f"{base}-{n}"
        n += 1


@router.get("")
async def list_formations(category: Optional[str] = None, active_only: bool = False):
    q = {}
    if category:
        q["category"] = category
    if active_only:
        q["active"] = True
    return await db.formations.find(q, {"_id": 0}).to_list(500)


@router.get("/fiche/{slug}")
async def fiche_formation(slug: str):
    """Contenu rédigé de la fiche publique (maquettes d'Ayoub, 2026-12-21).
    404 = pas de fiche rédigée : le site affiche l'ancienne fiche."""
    contenu = fiche(slug)
    if not contenu:
        raise HTTPException(status_code=404, detail="Pas de fiche rédigée pour cette formation")
    return contenu


@router.post("")
async def create_formation(payload: FormationIn, user: dict = Depends(require_role("admin", "employe"))):
    doc = payload.model_dump()
    doc["id"] = str(uuid.uuid4())
    doc["slug"] = await _unique_slug(payload.title)
    doc["created_at"] = now_iso()
    await db.formations.insert_one(doc)
    doc.pop("_id", None)
    return doc


def _formules_valides(formules: list) -> list:
    """Formules d'une formation : clé unique, libellé et prix > 0."""
    out, vues = [], set()
    for f in formules or []:
        cle = (f.get("cle") or "").strip().lower().replace(" ", "_")
        if not cle or cle in vues or not (f.get("libelle") or "").strip():
            raise HTTPException(status_code=400, detail="Chaque formule doit avoir un nom et une clé unique")
        if (f.get("prix") or 0) <= 0:
            raise HTTPException(status_code=400, detail=f"Prix invalide pour la formule « {f.get('libelle')} »")
        if f.get("elearning_tier") not in (None, "", "standard", "premium"):
            raise HTTPException(status_code=400, detail="Niveau e-learning : standard ou premium")
        if f.get("nb_categories") not in (None, 0, 1, 2, 3):
            raise HTTPException(status_code=400, detail="Catégories CACES comprises : 1, 2 ou 3")
        vues.add(cle)
        out.append({**f, "cle": cle, "libelle": f["libelle"].strip(), "elearning_tier": f.get("elearning_tier") or None})
    return out


@router.put("/{fid}")
async def update_formation(fid: str, payload: FormationIn, user: dict = Depends(require_role("admin", "employe"))):
    update = payload.model_dump()
    if update.get("diplome") is None:
        update.pop("diplome", None)  # non envoyé : on garde celui en base
    else:
        update["diplome"] = update["diplome"].strip()
    if update.get("formules") is None:
        update.pop("formules", None)  # non envoyées : on garde celles en base
    else:
        update["formules"] = _formules_valides(update["formules"])
        if update["formules"]:
            update["price"] = update["formules"][0]["prix"]  # prix affiché = première formule
    existing = await db.formations.find_one({"id": fid}, {"_id": 0, "slug": 1})
    # Ne jamais régénérer un slug déjà attribué (casserait l'URL déjà
    # indexée/partagée) — seulement combler celles créées avant l'ajout de
    # ce champ.
    if not (existing or {}).get("slug"):
        update["slug"] = await _unique_slug(payload.title, exclude_id=fid)
    await db.formations.update_one({"id": fid}, {"$set": update})
    return await db.formations.find_one({"id": fid}, {"_id": 0})


@router.delete("/{fid}")
async def delete_formation(fid: str, user: dict = Depends(require_role("admin"))):
    await db.formations.delete_one({"id": fid})
    return {"ok": True}

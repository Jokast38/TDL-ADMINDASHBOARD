"""Arrivée d'un lead Meta (import CSV, synchro API, webhook) — règle commune
depuis le 2026-12-03.

Une personne déjà connue qui revient par une AUTRE campagne publicitaire
montre un nouvel intérêt (autre offre) : c'est un NOUVEAU lead à appeler
pour les commerciaux, avec ses propres réponses au formulaire, relié à sa
fiche précédente (`lead_precedent_id`). Avant, la nouvelle demande était
rattachée à l'ancienne fiche et ses réponses étaient perdues.

Si elle revient par la MÊME campagne, sa fiche existante est mise à jour
avec les nouvelles réponses (les précédentes sont gardées dans
`meta_historique`), sans créer de doublon.

« Même campagne » : même nom de campagne quand les deux sont connus, sinon
même formulaire, sinon même catégorie de formation ; si rien ne permet de
comparer, on considère que c'est la même demande (pas de doublon).
"""
import uuid
from typing import Optional, Tuple

from core.database import db
from core.utils import now_iso

NOUVEAU, NOUVEL_INTERET, MIS_A_JOUR, DEJA_IMPORTE, DEJA_INSCRIT = (
    "nouveau", "nouvel_interet", "mis_a_jour", "deja_importe", "deja_inscrit")


def _norm(v) -> str:
    return " ".join(str(v or "").lower().split())


def meme_interet(lead: dict, campaign: Optional[str], form: Optional[str], category: Optional[str]) -> bool:
    details = lead.get("meta_details") or {}
    c1, c2 = _norm(lead.get("campaign_name") or lead.get("campagne")), _norm(campaign)
    if c1 and c2:
        return c1 == c2
    f1, f2 = _norm(details.get("form_name")), _norm(form)
    if f1 and f2:
        return f1 == f2
    k1, k2 = lead.get("category"), category
    if k1 and k2:
        return k1 == k2
    return True


async def enregistrer_lead_meta(
    *, name: str, email: Optional[str], phone: Optional[str], meta_details: dict,
    campaign_name: Optional[str], form_name: Optional[str], ville: Optional[str], category: Optional[str],
    meta_account: Optional[str] = None,
) -> Tuple[str, Optional[dict]]:
    """Renvoie (résultat, lead). Le lead n'est renvoyé que s'il faut prévenir
    les commerciaux (NOUVEAU ou NOUVEL_INTERET)."""
    meta_id = str(meta_details.get("meta_lead_id") or "")
    if meta_id:
        bare = meta_id[2:] if meta_id.startswith("l:") else meta_id
        ids = [bare, f"l:{bare}"]
        if await db.leads.find_one({"$or": [{"meta_details.meta_lead_id": {"$in": ids}},
                                            {"meta_historique.meta_lead_id": {"$in": ids}}]}, {"_id": 0, "id": 1}):
            return DEJA_IMPORTE, None
    contact = [*([{"email": email}] if email else []), *([{"phone": phone}] if phone else [])]
    if not contact:
        return DEJA_IMPORTE, None

    # Déjà apprenant (inscription active) POUR LA MÊME formation : rien à
    # démarcher. Inscrit à une autre formation : c'est un nouvel intérêt.
    insc_filter = {"$or": [*([{"student_email": email}] if email else []),
                           *([{"student_phone": phone}] if phone else [])], "status": "active"}
    for insc in await db.inscriptions.find(insc_filter, {"_id": 0, "category": 1}).to_list(50):
        if not category or not insc.get("category") or insc["category"] == category:
            return DEJA_INSCRIT, None

    connus = await db.leads.find({"$or": contact}, {"_id": 0}).sort("created_at", -1).to_list(50)
    meme = next((l for l in connus if meme_interet(l, campaign_name, form_name, category)), None)
    if meme:
        maj = {"updated_at": now_iso(), "sources": sorted({*(meme.get("sources") or []), "meta"}),
               "meta_details": meta_details, "from_meta_ads": True}
        if meme.get("meta_details") and (meme["meta_details"].get("meta_lead_id") or meme["meta_details"].get("answers")):
            maj["meta_historique"] = [*(meme.get("meta_historique") or []), meme["meta_details"]]
        if campaign_name and not meme.get("campaign_name"):
            maj["campaign_name"] = campaign_name
        if meta_account:
            maj["meta_account"] = meta_account
        if ville and not meme.get("ville"):
            maj["ville"] = ville
        if category and not meme.get("category"):
            maj["category"] = category
        await db.leads.update_one({"id": meme["id"]}, {"$set": maj})
        return MIS_A_JOUR, None

    precedent = connus[0] if connus else None
    lead = {
        "id": str(uuid.uuid4()), "name": name or (precedent or {}).get("name") or email or phone or "Lead Meta",
        "email": email or (precedent or {}).get("email"), "phone": phone or (precedent or {}).get("phone"),
        "interest": form_name or campaign_name or "", "notes": "", "tags": [], "contacted": False,
        "status": "nouveau", "statut": "a_contacter", "chaleur": "froid", "motif_cloture": None, "relancer_le": None,
        "source": "meta", "sources": ["meta"], "category": category, "ville": ville,
        "meta_account": meta_account, "campagne": campaign_name, "campaign_name": campaign_name,
        "meta_details": meta_details, "from_meta_ads": True, "is_test": False,
        "created_at": now_iso(), "updated_at": now_iso(),
    }
    if precedent:
        avant = precedent.get("campaign_name") or (precedent.get("meta_details") or {}).get("form_name") \
            or precedent.get("interest") or "une autre demande"
        lead.update({
            "nouvel_interet": True, "lead_precedent_id": precedent["id"],
            "notes": f"[Nouvel intérêt] Déjà venu(e) le {(precedent.get('created_at') or '')[:10]} pour : {avant}.",
        })
    await db.leads.insert_one(lead)
    lead.pop("_id", None)
    from routers.leads import _leads_cache_clear
    _leads_cache_clear()
    return (NOUVEL_INTERET if precedent else NOUVEAU), lead

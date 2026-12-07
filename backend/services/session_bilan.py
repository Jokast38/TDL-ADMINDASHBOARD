"""Comptage des inscrits d'une session et bilan (2026-12-07).

Règle de l'équipe : seule une inscription réglée (« Payé » ou « CPF validé »)
prend une place. Les autres sont visibles dans la session comme « en
attente » mais ne la remplissent pas et ne la bloquent pas. Pour les
formations VTC / Taxi, on suit en plus le compte CMA : un inscrit est
« prêt » quand il est réglé ET que sa CMA est à OUI.
"""
import unicodedata
from typing import Dict, Iterable, List, Optional

from core.database import db

STATUTS_REGLES = ("paid", "cpf_valide")

CMA_LIBELLES = {
    "ok": "CMA OK",
    "non": "Pas de CMA",
    "a_payer": "CMA à payer",
    "verification": "CMA en vérification",
    "refusee": "CMA pièces refusées",
    "a_completer": "CMA à compléter",
    "a_renseigner": "CMA à renseigner",
    "autre": "CMA : autre",
}


def _sans_accents(s: str) -> str:
    return unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode().upper().strip()


def place_prise(inscription: dict) -> bool:
    return inscription.get("status", "active") == "active" and inscription.get("payment_status") in STATUTS_REGLES


def besoin_cma(category: Optional[str]) -> bool:
    c = _sans_accents(category)
    return "VTC" in c or "TAXI" in c


def cma_etat(valeur: Optional[str]) -> str:
    """La colonne CMA est du texte libre (« OUI », « À PAYER », « CMA à régler
    par le centre »…) : on la range dans quelques états."""
    v = _sans_accents(valeur)
    if not v:
        return "a_renseigner"
    if v == "OUI":
        return "ok"
    if v == "NON":
        return "non"
    if "REFUS" in v:
        return "refusee"
    if "VERIF" in v:
        return "verification"
    if "PAYER" in v or "REGLER" in v or "CENTRE" in v:
        return "a_payer"
    if "COMPL" in v:
        return "a_completer"
    return "autre"


def pret(inscription: dict) -> bool:
    """Réglé, et CMA à OUI quand la formation en demande une."""
    if not place_prise(inscription):
        return False
    return not besoin_cma(inscription.get("category")) or cma_etat(inscription.get("cma")) == "ok"


async def places_prises(stage_id: str, sauf_inscription: Optional[str] = None) -> int:
    q = {"stage_id": stage_id, "status": "active", "payment_status": {"$in": list(STATUTS_REGLES)}}
    if sauf_inscription:
        q["id"] = {"$ne": sauf_inscription}
    return await db.inscriptions.count_documents(q)


def compter(inscriptions: Iterable[dict]) -> Dict[str, float]:
    """KPI d'une liste d'inscriptions actives d'une même session."""
    k = {"total": 0, "confirmes": 0, "en_attente": 0, "cpf_attente": 0, "besoin_cma": 0, "cma_ok": 0,
         "cma_a_regulariser": 0, "prets": 0, "encaisse": 0.0, "a_encaisser": 0.0}
    for i in inscriptions:
        k["total"] += 1
        regle = place_prise(i)
        if regle:
            k["confirmes"] += 1
            k["encaisse"] += float(i.get("amount_paid") or i.get("price") or 0)
        else:
            k["en_attente"] += 1
            if i.get("payment_status") == "cpf_attente":
                k["cpf_attente"] += 1
            k["a_encaisser"] += float(i.get("price") or 0)
        if besoin_cma(i.get("category")):
            k["besoin_cma"] += 1
            if cma_etat(i.get("cma")) == "ok":
                k["cma_ok"] += 1
            else:
                k["cma_a_regulariser"] += 1
        if pret(i):
            k["prets"] += 1
    return k


def avec_places(stage: dict, kpi: dict) -> dict:
    capacite = stage.get("capacite_max") or 0
    externes = stage.get("external_reserved") or 0
    restantes = capacite - kpi["confirmes"] - externes
    return {
        **kpi,
        "capacite": capacite,
        "reserve_ailleurs": externes,
        "places_restantes": max(0, restantes),
        "surreservation": max(0, -restantes),
        "remplissage": round(100 * (kpi["confirmes"] + externes) / capacite) if capacite else 0,
    }


CHAMPS_INSCRIT = {
    "_id": 0, "id": 1, "student_name": 1, "student_email": 1, "student_phone": 1, "payment_status": 1, "contact_status": 1,
    "category": 1, "source": 1, "status": 1, "cma": 1, "cma_dossier_number": 1, "cpf": 1, "price": 1, "amount_paid": 1,
    "paid_at": 1, "processed_by": 1, "created_at": 1, "stage_id": 1, "stage_choisi_id": 1, "payment_method": 1,
    "formation_title": 1, "notes": 1,
}


async def inscriptions_des_sessions(stage_ids: List[str]) -> Dict[str, List[dict]]:
    if not stage_ids:
        return {}
    docs = await db.inscriptions.find(
        {"stage_id": {"$in": stage_ids}, "status": "active"}, CHAMPS_INSCRIT
    ).to_list(20000)
    par_session: Dict[str, List[dict]] = {sid: [] for sid in stage_ids}
    for d in docs:
        par_session.setdefault(d["stage_id"], []).append(d)
    return par_session

"""Session de formation d'un prospect inscrit (demande du 2026-12-08).

Sur les tableaux Prospects, Cosmosia, Meta et Rendez-vous, la qualification
« Inscrit » / « Payé » affiche la session de l'inscription, comme la colonne
Session de la page Inscriptions : dates de la session, sinon « Non affecté »,
la session choisie sur le site en attente de paiement, ou « En attente de
placement » quand la session choisie a été retirée.

L'inscription est retrouvée par `inscription_id` (lien posé par le bouton
« Inscrire »), sinon par email, sinon par téléphone ; la plus récente non
annulée l'emporte.
"""
from typing import Dict, Iterable, List, Optional

from core.database import db

QUALIFS_INSCRIT = ("inscrit", "paye")

_CHAMPS = {
    "_id": 0, "id": 1, "student_email": 1, "student_phone": 1, "formation_title": 1, "status": 1,
    "stage_id": 1, "stage_choisi_id": 1, "reservation_non_payee": 1, "en_attente_placement": 1,
    "session_choisie_retiree": 1, "payment_status": 1, "lieu_ville": 1, "created_at": 1,
}


def _norm_phone(v: Optional[str]) -> str:
    digits = "".join(c for c in str(v or "") if c.isdigit())
    return digits[-9:] if len(digits) >= 9 else ""


def _variantes_phone(v: Optional[str]) -> List[str]:
    n = _norm_phone(v)
    if not n:
        return []
    return list({str(v).strip(), "0" + n, "+33" + n, "33" + n,
                 "0" + " ".join([n[0]] + [n[i:i + 2] for i in range(1, 9, 2)])})


def resume(insc: dict, stages: Dict[str, dict]) -> dict:
    """Ce qu'affiche la colonne Session pour une inscription."""
    st = stages.get(insc.get("stage_id")) if insc.get("stage_id") else None
    choisie = stages.get(insc.get("stage_choisi_id")) if insc.get("reservation_non_payee") else None
    retiree = insc.get("session_choisie_retiree") or {}
    return {
        "inscription_id": insc.get("id"),
        "formation_title": insc.get("formation_title"),
        "payment_status": insc.get("payment_status"),
        "stage_id": insc.get("stage_id"),
        "date_debut": (st or {}).get("date_debut"),
        "date_fin": (st or {}).get("date_fin"),
        "lieu": (st or {}).get("lieu_ville") or (st or {}).get("lieu") or insc.get("lieu_ville"),
        "reservation_non_payee": bool(insc.get("reservation_non_payee")),
        "session_choisie_debut": (choisie or {}).get("date_debut"),
        "en_attente_placement": bool(not insc.get("stage_id") and insc.get("en_attente_placement")),
        "session_retiree_debut": retiree.get("date_debut"),
    }


async def ajouter_sessions(items: Iterable[dict], *, qualif_key: str = "qualification", email_key: str = "email",
                           phone_key: str = "phone", lien_key: str = "inscription_id",
                           cible: str = "session_inscription") -> None:
    """Ajoute `cible` (voir resume) aux lignes qualifiées Inscrit / Payé."""
    lignes = [it for it in items if it.get(qualif_key) in QUALIFS_INSCRIT]
    if not lignes:
        return
    ids = [it[lien_key] for it in lignes if it.get(lien_key)]
    emails = list({(it.get(email_key) or "").strip().lower() for it in lignes if it.get(email_key)} - {""})
    emails += [e for e in {(it.get(email_key) or "").strip() for it in lignes if it.get(email_key)} if e and e not in emails]
    phones = list({p for it in lignes for p in _variantes_phone(it.get(phone_key))})
    ors = []
    if ids:
        ors.append({"id": {"$in": ids}})
    if emails:
        ors.append({"student_email": {"$in": emails}})
    if phones:
        ors.append({"student_phone": {"$in": phones}})
    if not ors:
        return
    inscs = await db.inscriptions.find({"$or": ors}, _CHAMPS).sort("created_at", -1).to_list(5000)
    actives = [i for i in inscs if i.get("status") != "annulee"]
    by_id = {i["id"]: i for i in inscs}
    by_email: Dict[str, dict] = {}
    by_phone: Dict[str, dict] = {}
    for i in actives:  # plus récente d'abord
        if i.get("student_email"):
            by_email.setdefault(i["student_email"].strip().lower(), i)
        if _norm_phone(i.get("student_phone")):
            by_phone.setdefault(_norm_phone(i.get("student_phone")), i)

    trouvees = {}
    for it in lignes:
        lie = by_id.get(it.get(lien_key))
        insc = (lie if lie and lie.get("status") != "annulee" else None) \
            or by_email.get((it.get(email_key) or "").strip().lower()) \
            or by_phone.get(_norm_phone(it.get(phone_key))) or lie
        if insc:
            trouvees[id(it)] = insc
    stage_ids = list({s for i in trouvees.values() for s in (i.get("stage_id"), i.get("stage_choisi_id")) if s})
    stages = {}
    if stage_ids:
        for s in await db.stages.find({"id": {"$in": stage_ids}},
                                      {"_id": 0, "id": 1, "date_debut": 1, "date_fin": 1, "lieu_ville": 1, "lieu": 1}).to_list(len(stage_ids)):
            stages[s["id"]] = s
    for it in lignes:
        insc = trouvees.get(id(it))
        it[cible] = resume(insc, stages) if insc else None

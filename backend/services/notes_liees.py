"""Toutes les notes d'une personne, où qu'elles aient été écrites (demande du
2026-12-16 : « les notes ne sont pas laissées »).

Avant, chaque note restait là où elle avait été saisie :
- la note tapée à la création d'un rendez-vous restait sur le RDV ;
- les notes d'une inscription restaient sur l'inscription ;
- une ancienne note de prospect (champ `notes`, sans `notes_history`)
  n'apparaissait plus dans la fiche ;
- les notes d'un prospect Meta repris dans db.leads restaient sur l'ancien
  document db.meta_lead_imports.

Rien n'est recopié : les notes sont rassemblées à la lecture, depuis le
prospect ET depuis l'inscription, pour que les deux côtés montrent toujours
la même chose. Une personne est reliée par `inscription_id`, l'email ou le
téléphone (même règle que services/lead_inscription_sync.py).
"""
import re
from typing import Iterable, List, Optional

from core.database import db
from services.lead_inscription_sync import _cle_tel

SOURCES = {
    "prospect": "Prospect",
    "rdv": "Rendez-vous",
    "inscription": "Inscription",
    "rappel": "Rappel",
}


def _note(text, at, by_name, source: str, ref: Optional[str] = None, label: Optional[str] = None) -> Optional[dict]:
    text = (text or "").strip()
    if not text:
        return None
    return {"text": text, "at": at or "", "by_name": by_name or "", "source": source,
            "source_label": label or SOURCES[source], "ref": ref}


def notes_prospect(p: dict) -> List[dict]:
    """Historique du prospect + l'ancienne note sans historique. Les copies
    de notes de RDV (rdv_id) sont ignorées : elles viennent du RDV lui-même."""
    out = []
    hist = [n for n in (p.get("notes_history") or []) if not n.get("rdv_id")]
    for n in hist:
        out.append(_note(n.get("text"), n.get("at"), n.get("by_name"), "prospect", p.get("id")))
    textes = {(n.get("text") or "").strip() for n in (p.get("notes_history") or [])}
    ancienne = (p.get("notes") or "").strip()
    if ancienne and ancienne not in textes and not ancienne.startswith("📅 RDV du"):
        out.append(_note(ancienne, p.get("notes_updated_at") or p.get("updated_at") or p.get("created_at"),
                         p.get("notes_updated_by_name"), "prospect", p.get("id")))
    return [n for n in out if n]


def notes_rdv(appt: dict) -> List[dict]:
    from services.appointment_notify import format_rdv
    label = f"Rendez-vous du {format_rdv(appt.get('scheduled_at'))}"
    out = [_note(appt.get("notes"), appt.get("created_at"), appt.get("created_by_name"), "rdv", appt.get("id"), label)]
    for n in appt.get("notes_history") or []:
        out.append(_note(n.get("text"), n.get("at"), n.get("by_name"), "rdv", appt.get("id"), label))
    return [n for n in out if n]


def notes_inscription(insc: dict) -> List[dict]:
    label = "Inscription" + (f" — {insc['formation_title']}" if insc.get("formation_title") else "")
    hist = list(insc.get("notes_history") or [])
    if not hist and (insc.get("notes") or "").strip():
        hist = [{"text": insc["notes"], "at": insc.get("notes_updated_at") or insc.get("created_at"),
                 "by_name": insc.get("created_by_name") or "Inscription en ligne"}]
    return [n for n in (_note(h.get("text"), h.get("at"), h.get("by_name"), "inscription", insc.get("id"), label)
                        for h in hist) if n]


def notes_rappel(cb: dict) -> List[dict]:
    out = [_note(cb.get("notes"), cb.get("updated_at") or cb.get("created_at"), cb.get("handled_by_name"), "rappel", cb.get("id"))]
    for n in cb.get("notes_history") or []:
        out.append(_note(n.get("text"), n.get("at"), n.get("by_name"), "rappel", cb.get("id")))
    return [n for n in out if n]


def anciens_ids_meta(p: dict) -> List[str]:
    """Id de l'ancien import Meta repris dans ce prospect (legacy_ids.meta_lead_imports :
    une chaîne en base, une liste tolérée)."""
    v = (p.get("legacy_ids") or {}).get("meta_lead_imports")
    if not v:
        return []
    return [v] if isinstance(v, str) else [x for x in v if x]


def fusionner(groupes: Iterable[List[dict]]) -> List[dict]:
    """Plus récente en premier, sans doublon (même texte, même source, même minute)."""
    vues, out = set(), []
    for n in sorted((n for g in groupes for n in g), key=lambda n: n.get("at") or "", reverse=True):
        cle = (n["source"], n.get("ref"), n["text"], (n.get("at") or "")[:16])
        if cle not in vues:
            vues.add(cle)
            out.append(n)
    return out


def _ou_contact(email: Optional[str], phone: Optional[str], champ_email: str, champ_tel: str) -> list:
    ou = []
    if (email or "").strip():
        ou.append({champ_email: {"$regex": f"^{re.escape(email.strip())}$", "$options": "i"}})
    tel = _cle_tel(phone)
    if tel:
        ou.append({champ_tel: {"$regex": f"{tel}$"}})
    return ou


async def _personne(prospects: List[dict], inscriptions: List[dict]) -> List[dict]:
    """Notes de tous les prospects / inscriptions d'une même personne, plus
    leurs RDV et rappels."""
    ids_prospects = [p["id"] for p in prospects]
    for p in prospects:  # anciens imports Meta repris dans db.leads
        ids_prospects += anciens_ids_meta(p)
    anciens = await db.meta_lead_imports.find({"id": {"$in": ids_prospects}}, {"_id": 0}).to_list(50) if ids_prospects else []
    rdv = await db.call_appointments.find({"lead_id": {"$in": ids_prospects + [i["id"] for i in inscriptions]}},
                                          {"_id": 0}).to_list(500) if ids_prospects or inscriptions else []
    rappels = await db.callback_requests.find({"lead_id": {"$in": ids_prospects}}, {"_id": 0}).to_list(200) if ids_prospects else []
    vus = {p["id"] for p in prospects}
    return fusionner([*(notes_prospect(p) for p in prospects), *(notes_prospect(a) for a in anciens if a["id"] not in vus),
                      *(notes_rdv(a) for a in rdv), *(notes_inscription(i) for i in inscriptions),
                      *(notes_rappel(c) for c in rappels)])


async def notes_du_prospect(lead_id: str) -> Optional[List[dict]]:
    p = await db.leads.find_one({"id": lead_id}, {"_id": 0}) or await db.meta_lead_imports.find_one({"id": lead_id}, {"_id": 0})
    if not p:
        return None
    ou = _ou_contact(p.get("email"), p.get("phone"), "student_email", "student_phone")
    if p.get("inscription_id"):
        ou.append({"id": p["inscription_id"]})
    inscriptions = await db.inscriptions.find({"$or": ou}, {"_id": 0}).to_list(50) if ou else []
    return await _personne([p], inscriptions)


async def notes_de_l_inscription(insc_id: str) -> Optional[List[dict]]:
    insc = await db.inscriptions.find_one({"id": insc_id}, {"_id": 0})
    if not insc:
        return None
    ou = _ou_contact(insc.get("student_email"), insc.get("student_phone"), "email", "phone") + [{"inscription_id": insc_id}]
    prospects = await db.leads.find({"$or": ou}, {"_id": 0}).to_list(20)
    if not prospects:
        prospects = await db.meta_lead_imports.find({"$or": ou}, {"_id": 0}).to_list(20)
    autres = _ou_contact(insc.get("student_email"), insc.get("student_phone"), "student_email", "student_phone")
    inscriptions = await db.inscriptions.find({"$or": autres}, {"_id": 0}).to_list(50) if autres else []
    if not any(i["id"] == insc_id for i in inscriptions):
        inscriptions.append(insc)
    return await _personne(prospects, inscriptions)

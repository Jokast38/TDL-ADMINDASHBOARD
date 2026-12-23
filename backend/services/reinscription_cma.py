"""Réinscription à l'examen CMA après un échec (demande du 2026-12-23).

Un candidat VTC ou Taxi qui a échoué à l'épreuve théorique ou pratique revient
pour repasser l'examen : il ne refait pas la formation et ne paie que les frais
de réinscription, dont le montant varie et est saisi par l'agent.

Ces inscriptions sont rattachées à une formation interne « Réinscription
examen CMA (après échec) », inactive (jamais dans le catalogue public), créée
à la première utilisation. L'examen et l'épreuve repassés sont gardés dans
`reinscription_cma` et repris dans le titre de l'inscription.

À ne pas confondre avec la réinscription automatique à 119 € créée quand un
échec à l'examen pratique est saisi sur un dossier (routers/exams.py).
"""
import uuid

from core.database import db
from core.utils import now_iso

FORMATION_TITRE = "Réinscription examen CMA (après échec)"
CATEGORIE = "VTC_TAXI"
EXAMENS = {"VTC": "VTC", "TAXI": "Taxi"}
EPREUVES = {"theorique": "théorique", "pratique": "pratique"}


async def formation_reinscription() -> dict:
    existante = await db.formations.find_one({"reinscription_cma": True}, {"_id": 0})
    if existante:
        return existante
    doc = {
        "id": str(uuid.uuid4()), "title": FORMATION_TITRE, "category": CATEGORIE,
        "description": "Frais de réinscription à l'examen CMA (VTC ou Taxi) après un échec.",
        "duration_hours": 0, "price": 0, "sessions_per_month": 0,
        "active": False, "image_url": None, "documents_requis": [], "cpf_eligible": False,
        "reinscription_cma": True, "created_at": now_iso(),
    }
    await db.formations.insert_one(doc)
    doc.pop("_id", None)
    return doc


def valider(examen: str | None, epreuve: str | None) -> dict:
    examen = (examen or "").strip().upper()
    epreuve = (epreuve or "").strip().lower()
    if examen not in EXAMENS:
        raise ValueError("Indiquez l'examen repassé (VTC ou Taxi)")
    if epreuve not in EPREUVES:
        raise ValueError("Indiquez l'épreuve repassée (théorique ou pratique)")
    return {"examen": examen, "epreuve": epreuve}


def titre(r: dict) -> str:
    return f"Réinscription examen CMA — {EXAMENS[r['examen']]} ({EPREUVES[r['epreuve']]})"

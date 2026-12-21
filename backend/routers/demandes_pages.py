"""Demandes d'inscription des nouvelles pages formations (2026-12-14).

Les pages refaites par l'équipe (une page par formation, formulaire
« Réservez votre place ») envoient en JSON :

    {formation, formation_title, type, centre, session, financement,
     participants, permis_year, name, email, phone, price_estimate, source_url}

vers /api/inscriptions du site. Sur www.tdl-formation.fr, cette adresse est
la fonction Vercel frontend/api/inscriptions.js, qui relaie ici. On en fait
une inscription comme celles du formulaire /inscription (même création,
mêmes automatismes, mêmes garde-fous anti-doublon) : `type` désigne la
formation exacte, `formation` (vtc, taxi, caces…) sert de secours.
"""
import re
from typing import Optional

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, EmailStr, Field

from core.database import db
from models.inscription import InscriptionIn
from routers.inscriptions import creer_inscription

router = APIRouter(tags=["demandes-pages"])

# Formation choisie dans la liste « Type de formation » → (slug, formule, extra)
TYPES = {
    "Formation initiale VTC": ("formation-vtc", None),
    "Formation VTC en ligne – Silver": ("formation-vtc-en-ligne", None),
    "Formation VTC en ligne – Gold": ("formation-vtc-en-ligne", "gold"),
    "Formation VTC en ligne – Platinum": ("formation-vtc-en-ligne", "platinum"),
    "Formation continue VTC": ("formation-continue-vtc", None),
    "Passerelle Taxi → VTC": ("formation-passerelle-taxi-vtc", None),
    "Formation initiale Taxi": ("formation-taxi-initiale", None),
    "Formation continue Taxi": ("formation-continue-taxi", None),
    "Passerelle VTC → Taxi": ("formation-passerelle-vtc-vers-taxi", None),
    "Mobilité Taxi banlieue": ("formation-mobilite-taxi-banlieue-60-75-92-93-95", None),
    "R489 Cat. 3 – Chariot élévateur": ("caces-r489-cat-3-chariot-elevateur", "une_categorie"),
    "R489 Cat. 3 – Recyclage": ("caces-r489-cat-3-chariot-elevateur", "recyclage"),
    # Libellés des maquettes du 18/12 (formules CACES R489 du 17/12).
    "R489 – Pack 1B + 3 + 5": ("caces-r489-cat-3-chariot-elevateur", "pack_3_categories"),
    "R489 – 1 catégorie (1B, 3 ou 5)": ("caces-r489-cat-3-chariot-elevateur", "une_categorie"),
    "R489 – Recyclage": ("caces-r489-cat-3-chariot-elevateur", "recyclage"),
    "R482 – Engins de chantier": ("caces-r482-engins-de-chantier", None),
    "SSIAP 1 – Formation initiale": ("ssiap-1-agent-de-securite-incendie", None),
    "SSIAP 2 – Chef d'équipe": ("ssiap-2-chef-dequipe-securite-incendie", None),
    "SSIAP 3 – Chef de service": ("ssiap-3-chef-de-service-securite-incendie", None),
    "Titre pro ECSR": ("ecsr-enseignant-de-la-conduite-et-de-la-securite-routiere", None),
    "Stage volontaire": ("recuperation-points-de-permis", None),
    "Stage obligatoire (lettre 48N)": ("recuperation-points-de-permis", None),
}
# Secours : famille de la page (champ `formation`).
FAMILLES = {
    "vtc": "formation-vtc", "taxi": "formation-taxi-initiale", "caces": "caces-r489-cat-3-chariot-elevateur",
    "ssiap": "ssiap-1-agent-de-securite-incendie", "ecsr": "ecsr-enseignant-de-la-conduite-et-de-la-securite-routiere",
    "points": "recuperation-points-de-permis", "vente": "titre-professionnel-conseiller-de-vente",
}
CAS_STAGE = {"Stage volontaire": "volontaire", "Stage obligatoire (lettre 48N)": "obligatoire_probatoire"}
CENTRES = {"epinay": "Épinay-sur-Seine", "creil": "Creil"}


class DemandePageIn(BaseModel):
    formation: Optional[str] = Field(None, max_length=60)
    formation_title: Optional[str] = Field(None, max_length=200)
    type: Optional[str] = Field(None, max_length=120)
    centre: Optional[str] = Field(None, max_length=40)
    session: Optional[str] = Field(None, max_length=120)
    financement: Optional[str] = Field(None, max_length=80)
    participants: Optional[int] = Field(1, ge=1, le=50)
    permis_year: Optional[str] = Field(None, max_length=10)
    name: str = Field(..., min_length=2, max_length=120)
    email: EmailStr
    phone: str = Field(..., min_length=6, max_length=30)
    price_estimate: Optional[float] = None
    source_url: Optional[str] = Field(None, max_length=500)


def _notes(d: DemandePageIn) -> str:
    lignes = ["Demande envoyée depuis une page formation du site."]
    for label, val in (("Formation demandée", d.type), ("Centre", CENTRES.get(d.centre or "", d.centre)),
                       ("Session souhaitée", d.session), ("Financement", d.financement),
                       ("Nombre de participants", d.participants if (d.participants or 1) > 1 else None),
                       ("Année d'obtention du permis", d.permis_year),
                       ("Estimation affichée", f"{d.price_estimate:,.0f} €".replace(",", " ") if d.price_estimate else None)):
        if val:
            lignes.append(f"{label} : {val}")
    return "\n".join(lignes)


async def _formation(d: DemandePageIn) -> tuple:
    slug, formule = TYPES.get((d.type or "").strip(), (None, None))
    slug = slug or FAMILLES.get((d.formation or "").strip().lower())
    if not slug:
        raise HTTPException(status_code=400, detail="Formation inconnue")
    f = await db.formations.find_one({"slug": slug}, {"_id": 0, "id": 1, "category": 1})
    if not f:
        raise HTTPException(status_code=404, detail="Formation introuvable")
    return f, formule


@router.post("/inscriptions/demande-page", status_code=201)
async def demande_page(d: DemandePageIn, request: Request):
    formation, formule = await _formation(d)
    phone = re.sub(r"[\s.\-]", "", d.phone)
    typ = (d.type or "").strip()
    categories = ["3"] if typ.startswith("R489 Cat. 3") else ["1B", "3", "5"] if typ == "R489 – Pack 1B + 3 + 5" else None
    payload = InscriptionIn(
        formation_id=formation["id"], student_name=" ".join(d.name.split()), student_email=d.email,
        student_phone=phone, notes=_notes(d), source="page_formation", landing_url=d.source_url,
        session=d.session, center=CENTRES.get(d.centre or "", d.centre),
        cas_stage=CAS_STAGE.get(d.type or ""), formule=formule,
        financing_mode="cpf" if (d.financement or "").upper() == "CPF" else None,
        caces_categories=categories,
    )
    res = await creer_inscription(payload, request, naissance_facultative=True)
    inscription = res.get("inscription", res) if isinstance(res, dict) else {}
    return {"ok": True, "id": inscription.get("id")}

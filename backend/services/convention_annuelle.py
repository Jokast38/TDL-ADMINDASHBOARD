"""Conventions annuelles des formateurs récup de points (demande du
2026-12-02) — une par formateur et par année, sur le modèle papier du centre
(PDF : services/convention_pdf.py).

Parcours : le formateur complète sa partie (civilité, nom, prénom, qualité,
n° d'immatriculation, adresse) et les horaires de chaque lieu (pré-remplis,
modifiables), relit, signe et clique « Valider et recevoir ma convention » :
le PDF est généré, archivé (collection formateur_conventions), envoyé par
email au formateur et visible dans son dossier sur la page Formateurs.
Ensuite, chaque date ajoutée ou retirée sur cette année régénère le PDF avec
la même signature et les mêmes informations (celles du jour de validation).
"""
import base64
import uuid
from datetime import date
from typing import Dict, List, Optional

from core.config import APP_NAME
from core.database import db
from core.storage import get_object, put_object
from core.utils import now_iso

HORAIRES_DEFAUT = "8H30-12H30 et 13H30-16H30"
TARIF_DEFAUT_HT = 850.0

# Lieux connus : adresse et département tels qu'écrits sur la convention.
LIEUX = {
    "creil": {"nom": "TDL FORMATION", "adresse": "27 Place Saint-Médard, 60100 Creil",
              "departement": "de l'Oise"},
    "epinay": {"nom": "TDL FORMATION", "adresse": "59 avenue Joffre, 93800 Épinay-sur-Seine",
               "departement": "de la Seine-Saint-Denis"},
}

INFOS_CHAMPS = {
    "civilite": "Civilité", "nom": "Nom", "prenom": "Prénom", "qualite": "Qualité (BAFM ou Psychologue)",
    "immatriculation": "N° d'immatriculation (agrément)", "adresse": "Adresse", "code_postal": "Code postal",
    "ville": "Ville",
}


def lieu_key(stage: dict) -> str:
    ville = f"{stage.get('lieu_ville') or ''} {stage.get('lieu_adresse') or ''}".lower()
    if "creil" in ville:
        return "creil"
    if "pinay" in ville or "joffre" in ville:
        return "epinay"
    return (stage.get("lieu_ville") or "autre").strip().lower() or "autre"


def lieu_info(key: str, stage: Optional[dict] = None) -> dict:
    if key in LIEUX:
        return dict(LIEUX[key])
    stage = stage or {}
    adresse = ", ".join(p for p in (stage.get("lieu_adresse"), stage.get("lieu_ville")) if p) or key
    return {"nom": "TDL FORMATION", "adresse": adresse, "departement": ""}


async def _permis_ids() -> List[str]:
    return [f["id"] for f in await db.formations.find({"category": "PERMIS"}, {"_id": 0, "id": 1}).to_list(200)]


async def sessions_par_annee(uid: str, depuis: Optional[int] = None) -> Dict[int, List[dict]]:
    """Sessions récup (non annulées) du formateur, groupées par année de
    leur premier jour, à partir de l'année en cours."""
    depuis = depuis or date.today().year
    ids = await _permis_ids()
    if not ids:
        return {}
    stages = await db.stages.find(
        {"formation_id": {"$in": ids}, "statut": {"$ne": "annule"}, "date_debut": {"$gte": f"{depuis}-01-01"},
         "$or": [{"animateur_ids": uid}, {"animateur_id": uid}]},
        {"_id": 0},
    ).sort("date_debut", 1).to_list(2000)
    out: Dict[int, List[dict]] = {}
    for s in stages:
        out.setdefault(int(s["date_debut"][:4]), []).append(s)
    return out


def infos_par_defaut(u: dict) -> dict:
    titre = (u.get("titre") or "").upper()
    return {
        "civilite": "", "nom": (u.get("nom") or "").upper(), "prenom": u.get("prenom") or "",
        "qualite": "Psychologue" if "PSY" in titre else ("BAFM" if "BAFM" in titre else ""),
        "immatriculation": u.get("agrement_bafm_numero") or u.get("matricule") or "",
        "adresse": "", "code_postal": "", "ville": "",
    }


def infos_formateur(u: dict) -> dict:
    infos = infos_par_defaut(u)
    infos.update({k: v for k, v in (u.get("convention_infos") or {}).items() if k in INFOS_CHAMPS and v})
    return infos


def infos_manquantes(infos: dict, u: Optional[dict] = None) -> List[str]:
    manque = [label for k, label in INFOS_CHAMPS.items() if not str(infos.get(k) or "").strip()]
    # Tarif convenu au préalable avec la direction, saisi par le formateur (2026-12-02).
    if u is not None and not u.get("convention_tarif_ht"):
        manque.append("Tarif convenu (€ HT le stage de 2 jours)")
    return manque


def horaires_de_session(stage: dict) -> str:
    """« 8H00-12H00 et 13H00-16H00 » d'après les horaires de la session
    (4 h le matin, 1 h de pause, l'après-midi jusqu'à la fin)."""
    try:
        h, m = (int(x) for x in (stage.get("heure_debut") or "").split(":"))
        hf, mf = (int(x) for x in (stage.get("heure_fin") or "").split(":"))
        f = lambda hh, mm: f"{hh}H{mm:02d}"  # noqa: E731
        return f"{f(h, m)}-{f(h + 4, m)} et {f(h + 5, m)}-{f(hf, mf)}"
    except Exception:
        return HORAIRES_DEFAUT


def horaires_formateur(u: dict, keys: List[str], sessions: Optional[List[dict]] = None) -> Dict[str, str]:
    """Horaires par lieu : ceux saisis par le formateur, sinon ceux des
    sessions de ce lieu (Épinay 8h-16h, Creil 8h30-16h30)."""
    saved = u.get("convention_horaires") or {}
    out = {}
    for k in keys:
        s = next((x for x in sessions or [] if lieu_key(x) == k), None)
        out[k] = saved.get(k) or (horaires_de_session(s) if s else HORAIRES_DEFAUT)
    return out


def _directeur(nom: str) -> str:
    """« TAFIAL RODDY » -> « TAFIAL Roddy » (comme sur le modèle)."""
    words = (nom or "").split()
    if len(words) >= 2 and all(w.isupper() for w in words):
        return f"{words[0]} {' '.join(w.capitalize() for w in words[1:])}"
    return nom or ""


async def _centre() -> dict:
    s = await db.settings.find_one({"id": "global"}, {"_id": 0}) or {}
    return {
        "centre": {
            "nom": "TOP DRIVE LEARNING", "siret": s.get("attestation_centre_siret") or "90096880100010",
            "adresse": "59 Avenue Joffre", "ville": "93800 Epinay sur seine",
            "agrement": s.get("attestation_agrement_numero") or "",
        },
        "directeur": _directeur(s.get("attestation_directeur_nom") or "TAFIAL RODDY"),
        "cachet_path": s.get("attestation_cachet_path"),
        "tarif": float(s.get("convention_tarif_stage_ht") or TARIF_DEFAUT_HT),
    }


async def _bytes(path: Optional[str]) -> Optional[bytes]:
    if not path:
        return None
    try:
        data, _ = await get_object(path)
        return data or None
    except Exception:
        return None


async def build_pdf(u: dict, annee: int, infos: dict, horaires: Dict[str, str], date_effet: str,
                    signature: Optional[bytes], tarif_ht: Optional[float] = None) -> bytes:
    from services.convention_pdf import convention_pdf
    from services.caces_attestation_pdf import SIGNATURE_PAR_DEFAUT
    sessions = (await sessions_par_annee(u["id"], annee)).get(annee, [])
    info = await _centre()
    keys: List[str] = []
    rows = []
    for s in sessions:
        k = lieu_key(s)
        if k not in keys:
            keys.append(k)
        li = lieu_info(k, s)
        rows.append({"date_debut": s["date_debut"][:10], "date_fin": (s.get("date_fin") or s["date_debut"])[:10],
                     "lieu_nom": li["nom"], "lieu_adresse": li["adresse"]})
    lieux = []
    for k in keys:
        li = lieu_info(k, next((s for s in sessions if lieu_key(s) == k), None))
        lieux.append({"nom": f"Centre {li['nom']}", "adresse": li["adresse"], "horaires": horaires.get(k) or HORAIRES_DEFAUT})
    depts = [LIEUX[k]["departement"] for k in keys if k in LIEUX and LIEUX[k]["departement"]] or ["de la Seine-Saint-Denis"]
    civ = "Mme" if infos["civilite"] == "Mme" else "Mr"
    nom_court = f"{infos['nom'].upper()} {infos['prenom']}".strip()
    cachet = await _bytes(info["cachet_path"]) or SIGNATURE_PAR_DEFAUT.read_bytes()
    tarif = float(tarif_ht or u.get("convention_tarif_ht") or info["tarif"])
    data = {
        "annee": annee, "centre": info["centre"], "directeur": info["directeur"],
        "intervenant": f"{civ} {nom_court}", "nom_court": nom_court, "qualite": infos["qualite"],
        "immatriculation": infos["immatriculation"],
        "domicile": f"{infos['adresse']}, {infos['code_postal']} {infos['ville'].upper()}",
        "date_effet": date_effet, "lieu_signature": "Epinay sur seine",
        "departements": " et ".join(dict.fromkeys(depts)), "sessions": rows, "lieux": lieux, "tarif_ht": tarif,
    }
    return convention_pdf(data, signature, cachet)


async def etat(u: dict) -> dict:
    """Ce que voit le formateur (et l'équipe) : ses infos, les années à
    couvrir et l'état de chaque convention."""
    par_annee = await sessions_par_annee(u["id"])
    docs = {c["annee"]: c for c in await db.formateur_conventions.find({"user_id": u["id"]}, {"_id": 0}).to_list(50)}
    infos = infos_formateur(u)
    annees = []
    for annee in sorted(set(par_annee) | set(docs)):
        sessions = par_annee.get(annee, [])
        keys = list(dict.fromkeys(lieu_key(s) for s in sessions))
        c = docs.get(annee) or {}
        annees.append({
            "annee": annee, "nb_dates": len(sessions),
            "lieux": [{"key": k, **lieu_info(k, next((s for s in sessions if lieu_key(s) == k), None)),
                       "horaires": horaires_formateur(u, keys, sessions)[k]} for k in keys],
            "validee_le": c.get("signed_at"), "pdf": bool(c.get("pdf_path")), "mise_a_jour_le": c.get("regenerated_at"),
        })
    # Tarif appliqué (celui du formateur, sinon celui des Paramètres) :
    # affiché au formateur, en lecture seule (2026-12-02).
    return {"infos": infos, "champs": INFOS_CHAMPS, "manquantes": infos_manquantes(infos, u), "annees": annees,
            "a_valider": [a["annee"] for a in annees if a["nb_dates"] and not a["validee_le"]],
            "tarif_ht": u.get("convention_tarif_ht")}


async def valider(u: dict, annee: int, signature: bytes) -> dict:
    infos = infos_formateur(u)
    manque = infos_manquantes(infos, u)
    if manque:
        raise ValueError("Complétez d'abord : " + ", ".join(manque))
    par_annee = await sessions_par_annee(u["id"], annee)
    if not par_annee.get(annee):
        raise ValueError(f"Vous n'avez aucune date en {annee}")
    keys = list(dict.fromkeys(lieu_key(s) for s in par_annee[annee]))
    horaires = horaires_formateur(u, keys, par_annee[annee])
    date_effet = date.today().isoformat()
    sig = await put_object(f"{APP_NAME}/conventions/{u['id']}_{annee}_signature.png", signature, "image/png")
    tarif = float(u["convention_tarif_ht"])
    pdf = await build_pdf(u, annee, infos, horaires, date_effet, signature, tarif)
    stored = await put_object(f"{APP_NAME}/conventions/{u['id']}_{annee}.pdf", pdf, "application/pdf")
    doc = {
        "id": str(uuid.uuid4()), "user_id": u["id"], "user_name": u.get("name"), "annee": annee,
        "infos": infos, "horaires": horaires, "date_effet": date_effet, "tarif_ht": tarif, "signature_path": sig["path"],
        "pdf_path": stored["path"], "signed_at": now_iso(), "regenerated_at": None,
    }
    await db.formateur_conventions.update_one({"user_id": u["id"], "annee": annee}, {"$set": doc}, upsert=True)
    return {**doc, "pdf_bytes": pdf}


async def regenerer(uid: str) -> int:
    """Remet à jour l'annexe des dates des conventions déjà validées (même
    signature, mêmes informations). Renvoie le nombre de PDF refaits."""
    u = await db.users.find_one({"id": uid}, {"_id": 0})
    if not u:
        return 0
    n = 0
    for c in await db.formateur_conventions.find({"user_id": uid}, {"_id": 0}).to_list(50):
        if c["annee"] < date.today().year:
            continue
        signature = await _bytes(c.get("signature_path"))
        if not signature:
            continue
        par_annee = await sessions_par_annee(uid, c["annee"])
        keys = list(dict.fromkeys(lieu_key(s) for s in par_annee.get(c["annee"], [])))
        horaires = {k: (c.get("horaires") or {}).get(k) or horaires_formateur(u, [k], par_annee.get(c["annee"], []))[k]
                    for k in keys}
        # Tarif du jour de validation : une correction ultérieure ne change
        # pas une convention déjà signée.
        pdf = await build_pdf(u, c["annee"], c["infos"], horaires, c["date_effet"], signature, c.get("tarif_ht"))
        await put_object(c["pdf_path"], pdf, "application/pdf")
        await db.formateur_conventions.update_one({"user_id": uid, "annee": c["annee"]},
                                                  {"$set": {"regenerated_at": now_iso(), "horaires": horaires}})
        n += 1
    return n


def data_url_bytes(data_url: str) -> bytes:
    if not (data_url or "").startswith("data:image"):
        raise ValueError("Signature invalide")
    return base64.b64decode(data_url.split(",", 1)[1])

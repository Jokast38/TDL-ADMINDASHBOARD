"""Attestations d'un candidat, depuis son dossier (kanban Dossiers), demande
du 2026-12-28 : l'équipe ouvre l'attestation en aperçu ou la télécharge,
notamment pour la faire signer au stagiaire.

  - récupération de points : l'attestation signée par le stagiaire si elle
    existe, sinon l'attestation « à faire signer », générée à la demande avec
    le BAFM et le psychologue placés sur la session ;
  - attestations de présence / de fin de formation déjà générées
    (generated_docs) ;
  - attestations de formation CACES (caces_attestations_formation).
"""
from datetime import datetime
from typing import List

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response

from core.config import ROLES_DOSSIERS_MGMT
from core.database import db
from core.security import require_role
from core.storage import get_object

router = APIRouter(prefix="/dossiers", tags=["attestations"])

_TITRES_DOCS = {"attestation": "Attestation de fin de formation", "attestation_presence": "Attestation de présence"}
_PERIODES = {"matin": "matin", "midi": "midi", "apres_midi": "après-midi", "fin_apres_midi": "fin d'après-midi"}


async def _dossier(did: str) -> dict:
    d = await db.dossiers.find_one({"id": did}, {"_id": 0})
    if not d:
        raise HTTPException(status_code=404, detail="Dossier introuvable")
    return d


def _jour(iso: str) -> str:
    try:
        return datetime.fromisoformat(iso[:10]).strftime("%d/%m/%Y")
    except (TypeError, ValueError):
        return ""


async def _liste(d: dict) -> List[dict]:
    from routers.stage_attestations import (ATTESTATION_CATEGORY, CHAMPS_IDENTITE, stage_du_dossier,
                                            stagiaire_attestation_complet, cas_du_dossier)
    out = []
    if d.get("category") == ATTESTATION_CATEGORY:
        if d.get("attestation_pdf_path"):
            out.append({"cle": "recup_signee", "titre": "Attestation de stage — signée par le stagiaire",
                        "date": d.get("attestation_signed_at"), "signee": True})
        else:
            # Aperçu dès qu'une session est affectée (2026-12-29), avec ce
            # qui manque encore : identité (fiche, pièces, inscription) et cas.
            stage = await stage_du_dossier(d)
            stagiaire = await stagiaire_attestation_complet(d)
            manque = [lib for k, lib in CHAMPS_IDENTITE.items() if not stagiaire.get(k)]
            if not await cas_du_dossier(d):
                manque.append("cas de stage")
            out.append({
                "cle": "recup_a_signer", "titre": "Attestation de stage — à faire signer",
                "date": None, "signee": False, "disponible": bool(stage),
                "raison": None if stage else "Aucune session affectée",
                "manque": manque,
            })
    if d.get("inscription_id"):
        docs = await db.generated_docs.find(
            {"inscription_id": d["inscription_id"], "type_doc": {"$in": list(_TITRES_DOCS)}}, {"_id": 0},
        ).to_list(200)
        for g in sorted(docs, key=lambda x: x.get("generated_at") or x.get("created_at") or "", reverse=True):
            titre = _TITRES_DOCS[g["type_doc"]]
            if g.get("session_date"):
                titre += f" — {_jour(g['session_date'])}" + (f" ({_PERIODES.get(g.get('periode'), g.get('periode'))})" if g.get("periode") else "")
            out.append({"cle": f"doc:{g['id']}", "titre": titre, "date": g.get("generated_at") or g.get("created_at"),
                        "signee": bool(g.get("signed"))})
    for a in await db.caces_attestations_formation.find({"dossier_id": d["id"]}, {"_id": 0}).to_list(50):
        if a.get("supprime") or not a.get("path"):
            continue
        out.append({"cle": f"caces:{a['id']}", "titre": "Attestation de formation CACES®",
                    "date": a.get("created_at"), "signee": False})
    return out


@router.get("/{did}/attestations")
async def attestations_du_dossier(did: str, user: dict = Depends(require_role(*ROLES_DOSSIERS_MGMT))):
    return await _liste(await _dossier(did))


@router.get("/{did}/attestations/{cle}")
async def attestation_pdf(did: str, cle: str, telecharger: bool = False, user: dict = Depends(require_role(*ROLES_DOSSIERS_MGMT))):
    d = await _dossier(did)
    nom = "".join(ch if ch.isalnum() else "_" for ch in (d.get("student_name") or "candidat"))
    if cle == "recup_signee":
        if not d.get("attestation_pdf_path"):
            raise HTTPException(status_code=404, detail="Attestation signée introuvable")
        data, _ = await get_object(d["attestation_pdf_path"])
        fichier = f"attestation_stage_signee_{nom}.pdf"
    elif cle == "recup_a_signer":
        from routers.generated_docs import _generate_stage_recup_copy
        from routers.stage_attestations import stage_du_dossier
        if not await stage_du_dossier(d):
            raise HTTPException(status_code=400, detail="Aucune session affectée")
        data = await _generate_stage_recup_copy(d)
        fichier = f"attestation_stage_a_signer_{nom}.pdf"
    elif cle.startswith("doc:"):
        g = await db.generated_docs.find_one({"id": cle[4:], "inscription_id": d.get("inscription_id") or "-"}, {"_id": 0})
        if not g or not g.get("storage_path"):
            raise HTTPException(status_code=404, detail="Attestation introuvable")
        data, _ = await get_object(g["storage_path"])
        fichier = g.get("nom_fichier") or f"attestation_{nom}.pdf"
    elif cle.startswith("caces:"):
        a = await db.caces_attestations_formation.find_one({"id": cle[6:], "dossier_id": did}, {"_id": 0})
        if not a or not a.get("path"):
            raise HTTPException(status_code=404, detail="Attestation introuvable")
        data, _ = await get_object(a["path"])
        fichier = f"attestation_formation_caces_{nom}.pdf"
    else:
        raise HTTPException(status_code=404, detail="Attestation inconnue")
    mode = "attachment" if telecharger else "inline"
    return Response(content=data, media_type="application/pdf",
                    headers={"Content-Disposition": f'{mode}; filename="{fichier}"'})

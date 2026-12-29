import asyncio
import base64
import re
import uuid
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response

from core.database import db
from core.security import get_current_user, require_role
from core.storage import put_object, get_object
from core.utils import now_iso
from core.config import APP_NAME, ROLES_DOCS_VIEW
from models.document import GeneratedDocIn
from services.pdf import render_html_pdf, overlay_signature_on_pdf, generate_stage_recup_points_attestation
from core.stage_recup_points import cas_stage_label
from services.email import send_email
from services import devis_formation as devis

router = APIRouter(prefix="/documents-generated", tags=["generated-docs"])

# Champs de contexte courants susceptibles de contenir le nom de la personne
# concernée par le document (formulaires très variés d'un modèle à l'autre —
# voir seed_doc_templates.py) — utilisés uniquement pour nommer le fichier
# généré, voir _resolve_person_label ci-dessous.
_NAME_CONTEXT_KEYS = (
    "stagiaire_nom", "student_name", "apprenant_nom", "client_nom",
    "nom_complet", "candidat_nom", "beneficiaire_nom", "nom",
)
_INVALID_FILENAME_CHARS = re.compile(r'[\\/:*?"<>|]')


def _resolve_person_label(context: dict, dossier: Optional[dict]) -> str:
    """Nom à utiliser dans le nom de fichier du document généré — priorité au
    dossier rattaché (base de données, fiable), puis aux champs du
    formulaire, sinon "Unnamed" plutôt qu'un nom de fichier trompeur."""
    if dossier and dossier.get("student_name"):
        return dossier["student_name"]
    for key in _NAME_CONTEXT_KEYS:
        if context.get(key):
            return str(context[key])
    prenom = context.get("prenom") or context.get("stagiaire_prenom") or ""
    nom = context.get("nom") or context.get("stagiaire_nom") or ""
    combined = f"{prenom} {nom}".strip()
    return combined or "Unnamed"


def _safe_filename(name: str) -> str:
    cleaned = _INVALID_FILENAME_CHARS.sub("", name).strip()
    return cleaned or "document"


async def _formation_devis(context: dict) -> dict:
    fid = context.get("formation_id")
    formation = await db.formations.find_one({"id": fid}, {"_id": 0}) if fid else None
    if not formation:
        raise HTTPException(status_code=400, detail="Choisissez la formation du devis")
    return formation


async def _devis_pdf(context: dict) -> bytes:
    formation = await _formation_devis(context)
    return await asyncio.to_thread(render_html_pdf, devis.devis_html(formation, context))


@router.get("/devis/valeurs")
async def devis_valeurs(formation_id: str, formule: Optional[str] = None, user: dict = Depends(require_role(*ROLES_DOCS_VIEW))):
    """Pré-remplissage du devis pour une formation (intitulé, durée, prix,
    objectifs…) + formules et financeurs proposés."""
    formation = await _formation_devis({"formation_id": formation_id})
    return {"valeurs": devis.valeurs_par_defaut(formation, formule), "financeurs": devis.FINANCEURS,
            "formules": [{"cle": f.get("cle"), "libelle": f.get("libelle"), "prix": f.get("prix")} for f in formation.get("formules") or []]}


@router.post("/preview")
async def preview_doc_from_template(payload: GeneratedDocIn, user: dict = Depends(require_role(*ROLES_DOCS_VIEW))):
    """Rendu PDF réel à partir du modèle + contexte fourni, SANS l'enregistrer
    dans la bibliothèque — pour prévisualiser avant de générer pour de bon
    (voir bouton Aperçu du formulaire de génération)."""
    if payload.template_id == devis.DEVIS_ID:
        ctx = {**payload.context, "numero_devis": payload.context.get("numero_devis") or "APERÇU"}
        return Response(content=await _devis_pdf(ctx), media_type="application/pdf")
    tpl = await db.doc_templates.find_one({"id": payload.template_id, "actif": True}, {"_id": 0})
    if not tpl:
        raise HTTPException(status_code=404, detail="Modèle introuvable")
    html = tpl["contenu_html"]
    for k, v in payload.context.items():
        html = html.replace("{{ " + k + " }}", str(v)).replace("{{" + k + "}}", str(v))
    pdf_bytes = await asyncio.to_thread(render_html_pdf, html)
    return Response(content=pdf_bytes, media_type="application/pdf")


@router.post("")
async def generate_doc_from_template(payload: GeneratedDocIn, user: dict = Depends(require_role(*ROLES_DOCS_VIEW))):
    if payload.template_id == devis.DEVIS_ID:
        tpl = dict(devis.MODELE)
        payload.context["numero_devis"] = devis.numero_devis(payload.context)
    else:
        tpl = await db.doc_templates.find_one({"id": payload.template_id, "actif": True}, {"_id": 0})
    if not tpl:
        raise HTTPException(status_code=404, detail="Modèle introuvable")

    dossier = None
    if payload.dossier_id:
        dossier = await db.dossiers.find_one({"id": payload.dossier_id}, {"_id": 0})
        if not dossier:
            raise HTTPException(status_code=404, detail="Dossier introuvable")

    if tpl.get("generator") == "stage_recup":
        # Modèle structuré (signatures, dates de stage...) — ne passe pas par
        # la substitution générique {{ variable }}, voir
        # routers/stage_attestations.py pour le flux officiel élève/agent ;
        # ici on ne fait que régénérer une copie depuis la Bibliothèque PDF,
        # à partir des données déjà enregistrées sur le dossier.
        if not dossier:
            raise HTTPException(status_code=400, detail="Ce modèle nécessite de choisir un dossier (récupération de points) dans la base")
        pdf_bytes = await _generate_stage_recup_copy(dossier)
    elif tpl.get("generator") == "devis_formation":
        pdf_bytes = await _devis_pdf(payload.context)
    else:
        html = tpl["contenu_html"]
        for k, v in payload.context.items():
            html = html.replace("{{ " + k + " }}", str(v)).replace("{{" + k + "}}", str(v))
        pdf_bytes = await asyncio.to_thread(render_html_pdf, html)

    person_label = _resolve_person_label(payload.context, dossier)
    fname = payload.nom_fichier or _safe_filename(f"{person_label} - {tpl['nom']}.pdf")
    if tpl.get("generator") == "devis_formation":
        fname = payload.nom_fichier or _safe_filename(f"Devis {payload.context['numero_devis']} - {person_label}.pdf")
    path = f"{APP_NAME}/generated/{uuid.uuid4()}.pdf"
    result = await put_object(path, pdf_bytes, "application/pdf")
    doc_meta = {
        "id": str(uuid.uuid4()), "type_doc": tpl.get("type_doc", "autre"),
        "template_id": payload.template_id, "template_nom": tpl["nom"],
        "nom_fichier": fname, "dossier_id": payload.dossier_id,
        "storage_path": result["path"], "size": result["size"],
        "generated_by": user["id"], "generated_by_name": user.get("name"),
        "generated_at": now_iso(), "signed": False,
    }
    await db.generated_docs.insert_one(doc_meta)

    if payload.send_to_email:
        try:
            message_line = payload.send_message or f"Veuillez trouver ci-joint votre document « {tpl['nom']} »."
            await send_email(
                payload.send_to_email,
                f"Document : {tpl['nom']}",
                f"<p>Bonjour,</p><p>{message_line}</p><p>TDL Formation</p>",
                attachment={"filename": fname, "content_b64": base64.b64encode(pdf_bytes).decode("ascii")},
            )
            doc_meta["sent_to_email"] = payload.send_to_email
            doc_meta["sent_at"] = now_iso()
            await db.generated_docs.update_one(
                {"id": doc_meta["id"]}, {"$set": {"sent_to_email": payload.send_to_email, "sent_at": doc_meta["sent_at"]}}
            )
        except Exception as e:
            doc_meta["send_error"] = str(e)

    doc_meta.pop("_id", None)
    return doc_meta


async def _generate_stage_recup_copy(dossier: dict) -> bytes:
    """Régénère l'attestation de stage de récupération de points depuis la
    Bibliothèque PDF, à partir des données déjà connues du dossier (identité,
    stage, signatures déjà enregistrées le cas échéant) — réutilise la même
    fonction de rendu que le flux officiel (routers/stage_attestations.py)
    pour ne jamais désynchroniser la mise en page."""
    from routers.stage_attestations import (stage_du_dossier, _data_url_ou_rien, centre_attestation, intervenants_recup,
                                            stagiaire_attestation_complet, adresse_stage, ville_signature,
                                            cas_du_dossier, libelle_cas)
    from routers.stages import _stage_days

    # Session terminée, sinon celle de l'inscription (2026-12-29 : pour une
    # session à venir, dates, adresse, BAFM et psychologue restaient vides).
    stage = await stage_du_dossier(dossier)
    settings_doc = await db.settings.find_one({"id": "global"}, {"_id": 0}) or {}
    centre = centre_attestation(settings_doc)
    # BAFM et psychologue placés sur la session (2026-12-28), comme l'attestation signée.
    animateurs, formateur_signature_data_url, psychologue_signature_data_url = await intervenants_recup(stage, settings_doc)
    cachet_data_url = await _data_url_ou_rien(settings_doc.get("attestation_cachet_path"))
    # Signature de l'élève : fusionnée dans le PDF signé, pas récupérable seule
    # — la copie signée se télécharge depuis le dossier.
    stagiaire = await stagiaire_attestation_complet(dossier)
    today = now_iso()[:10]
    return generate_stage_recup_points_attestation(
        stagiaire, _stage_days(stage) if stage else [], adresse_stage(stage),
        centre, animateurs,
        student_signature_data_url=None,
        formateur_signature_data_url=formateur_signature_data_url,
        psychologue_signature_data_url=psychologue_signature_data_url,
        cachet_data_url=cachet_data_url,
        cas_stage_label=libelle_cas(await cas_du_dossier(dossier)),
        lieu_signature=ville_signature(stage, centre),
        date_signature=today,
    )


@router.get("")
async def list_generated_docs(
    type_doc: Optional[str] = None,
    dossier_id: Optional[str] = None,
    user: dict = Depends(require_role(*ROLES_DOCS_VIEW))
):
    q = {}
    if type_doc: q["type_doc"] = type_doc
    if dossier_id: q["dossier_id"] = dossier_id
    return await db.generated_docs.find(q, {"_id": 0}).sort("generated_at", -1).to_list(1000)


@router.get("/{gid}/download")
async def download_generated_doc(gid: str, user: dict = Depends(get_current_user)):
    doc = await db.generated_docs.find_one({"id": gid}, {"_id": 0})
    if not doc:
        raise HTTPException(status_code=404, detail="Document introuvable")
    if user["role"] not in ROLES_DOCS_VIEW:
        if user["role"] == "animateur":
            is_owner = doc.get("generated_by") == user["id"]
            owns_stage = False
            if doc.get("stage_id"):
                stage = await db.stages.find_one({"id": doc["stage_id"]}, {"_id": 0, "animateur_id": 1})
                owns_stage = bool(stage and stage.get("animateur_id") == user["id"])
            if not (is_owner or owns_stage):
                raise HTTPException(status_code=403, detail="Accès refusé")
        else:
            raise HTTPException(status_code=403, detail="Accès refusé")
    data, ct = await get_object(doc["storage_path"])
    return Response(
        content=data, media_type="application/pdf",
        headers={"Content-Disposition": f'inline; filename="{doc.get("nom_fichier", "document.pdf")}"'}
    )


@router.delete("/{gid}")
async def delete_generated_doc(gid: str, user: dict = Depends(require_role("admin"))):
    await db.generated_docs.delete_one({"id": gid})
    return {"ok": True}


@router.put("/{gid}/sign")
async def sign_generated_doc(gid: str, user: dict = Depends(require_role(*ROLES_DOCS_VIEW))):
    """Appose la signature électronique personnelle de l'utilisateur connecté
    sur la dernière page du document (voir POST /me/signature pour l'enregistrer
    au préalable). Le cachet de l'entreprise reste physique, apposé après
    impression : ceci ne concerne que la signature individuelle."""
    doc = await db.generated_docs.find_one({"id": gid}, {"_id": 0})
    if not doc:
        raise HTTPException(status_code=404, detail="Document introuvable")
    signer = await db.users.find_one({"id": user["id"]}, {"_id": 0, "signature_path": 1})
    if not signer or not signer.get("signature_path"):
        raise HTTPException(status_code=400, detail="Aucune signature enregistrée — ajoutez votre signature dans votre profil")
    pdf_bytes, _ = await get_object(doc["storage_path"])
    sig_bytes, _ = await get_object(signer["signature_path"])
    signed_at = now_iso()
    signed_pdf = await asyncio.to_thread(
        overlay_signature_on_pdf, pdf_bytes, sig_bytes, user.get("name", ""), signed_at[:10]
    )
    result = await put_object(doc["storage_path"], signed_pdf, "application/pdf")
    await db.generated_docs.update_one({"id": gid}, {"$set": {
        "signed": True, "signed_by": user["id"], "signed_by_name": user.get("name"),
        "signed_at": signed_at, "size": result["size"],
    }})
    return await db.generated_docs.find_one({"id": gid}, {"_id": 0})

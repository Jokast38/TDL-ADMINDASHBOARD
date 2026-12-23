"""Fiche de session CACES (demande du 2026-12-14) : tout ce qui concerne une
session au même endroit, pour l'équipe, l'Admin CACES (core/caces_access.py),
le testeur et le formateur.

  GET  /caces/sessions/{sid}/fiche        une ligne par candidat (émargement,
                                          théorie, pratique, résultats, carte,
                                          attestation) + ce qui manque au dossier
  GET  /caces/sessions/bilans             « dossier complet » des sessions passées
  GET  /caces/sessions/{sid}/dossier.zip  tous les documents remplis de la session
  POST /caces/sessions/{sid}/documents    dépôt d'un document papier scanné
                                          (feuille d'émargement signée…)

L'émargement CACES se fait surtout sur papier (feuille matin / après-midi de
GET /caces/sessions/{sid}/emargement.pdf) : un jour est « émargé » s'il a des
signatures en ligne OU une feuille signée déposée pour ce jour.
"""
import io
import re
import uuid
import zipfile
from datetime import date, timedelta
from typing import Dict, List, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import Response

from core.caces_access import est_admin_caces, require_caces_gestion
from core.config import APP_NAME, ROLES_DOSSIERS_MGMT, ROLES_SESSIONS_CONTROL
from core.database import db
from core.security import get_current_user
from core.session_access import access_status, paris_now, stage_days
from core.storage import get_object, put_object
from core.utils import now_iso
from routers.caces_exam import TITRE_TESTEUR, _candidats, _caces_formation_ids, _is_caces, _is_staff, _is_testeur, exam_date
from routers.stages import _stage_animateur_ids
from services.caces import compute_attempt_status

router = APIRouter(prefix="/caces", tags=["caces-sessions"])

# Dossier du zip pour chaque type de document (caces_documents.type).
DOSSIERS_ZIP = {
    "emargement_signe": "1_Emargements",
    "adequation": "2_Examen_adequation",
    "questionnaires": "3_Examen_theorique", "corriges": "3_Examen_theorique", "feuilles_reponses": "3_Examen_theorique",
    "resultat_theorie": "3_Examen_theorique", "copie_theorie": "3_Examen_theorique",
    "grille_pratique": "4_Examen_pratique",
    "carte_caces": "6_Cartes_CACES",
}
TYPES_DEPOT = {"emargement_signe": "Feuille d'émargement signée", "autre": "Document"}
FORMATS_DEPOT = {"application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png"}
_SAFE = re.compile(r"[^A-Za-z0-9._-]+")


def _jour() -> str:
    return paris_now().date().isoformat()


def phase(stage: dict, today: Optional[str] = None) -> str:
    """a_venir | en_cours | terminee | annulee."""
    today = today or _jour()
    if stage.get("statut") == "annule":
        return "annulee"
    if (stage.get("date_debut") or "")[:10] > today:
        return "a_venir"
    if (stage.get("date_fin") or stage.get("date_debut") or "")[:10] < today:
        return "terminee"
    return "en_cours"


async def _stage(sid: str) -> dict:
    stage = await db.stages.find_one({"id": sid}, {"_id": 0})
    if not stage or not await _is_caces(stage):
        raise HTTPException(status_code=404, detail="Session CACES introuvable")
    return stage


def _peut_voir(user: dict, stage: dict) -> None:
    if not _is_staff(user) and user["id"] not in _stage_animateur_ids(stage):
        raise HTTPException(status_code=403, detail="Accès refusé")


def _dans_la_session(d: Optional[str], stage: dict) -> bool:
    """Épreuve passée pendant la session (ou saisie dans les 15 jours qui suivent)."""
    if not d:
        return False
    debut = (stage.get("date_debut") or "")[:10]
    fin = (stage.get("date_fin") or debut)[:10]
    try:
        fin_large = (date.fromisoformat(fin) + timedelta(days=15)).isoformat()
    except ValueError:
        fin_large = fin
    return debut <= d[:10] <= fin_large


async def _donnees(stage: dict) -> dict:
    """Tout ce qu'il faut pour la fiche et le bilan, en un minimum de lectures."""
    sid = stage["id"]
    candidats = await _candidats(stage)
    student_ids = [c["student_id"] for c in candidats if c.get("student_id")]
    dossier_ids = [c["dossier_id"] for c in candidats if c.get("dossier_id")]
    emargements = await db.emargements.find({"stage_id": sid}, {"_id": 0, "inscription_id": 1, "session_date": 1,
                                                                 "periode": 1, "present": 1}).to_list(5000)
    copies = await db.caces_theorie_copies.find({"stage_id": sid}, {"_id": 0, "inscription_id": 1, "resultat": 1,
                                                                    "grille": 1, "numero_copie": 1}).to_list(200)
    evals = await db.caces_pratique_evaluations.find({"stage_id": sid}, {"_id": 0, "notes": 0}).to_list(500)
    attempts = await db.caces_exam_attempts.find({"student_id": {"$in": student_ids}}, {"_id": 0}).to_list(1000) if student_ids else []
    certs = await db.caces_certificates.find({"student_id": {"$in": student_ids}}, {"_id": 0}).to_list(500) if student_ids else []
    attestations = await db.caces_attestations_formation.find(
        {"dossier_id": {"$in": dossier_ids}}, {"_id": 0, "donnees": 0}).sort("created_at", -1).to_list(500) if dossier_ids else []
    documents = await db.caces_documents.find({"stage_id": sid}, {"_id": 0, "path": 0}).sort("created_at", -1).to_list(1000)
    adequations = await db.caces_adequations.find({"stage_id": sid}, {"_id": 0, "id": 1, "date": 1, "categories": 1,
                                                                      "conforme": 1, "testeur_name": 1}).to_list(100)
    return {"candidats": candidats, "emargements": emargements, "copies": copies, "evals": evals, "attempts": attempts,
            "certs": certs, "attestations": attestations, "documents": documents, "adequations": adequations}


def _jours_emarges(stage: dict, d: dict) -> Dict[str, str]:
    """{jour: "en_ligne" | "papier"} pour chaque jour émargé."""
    out = {}
    for e in d["emargements"]:
        if e.get("session_date"):
            out.setdefault(e["session_date"][:10], "en_ligne")
    for doc in d["documents"]:
        if doc.get("type") == "emargement_signe" and doc.get("jour"):
            out[doc["jour"][:10]] = "papier"
    return out


def _lignes(stage: dict, d: dict) -> List[dict]:
    copies = {c["inscription_id"]: c for c in d["copies"]}
    attestation_par_dossier: Dict[str, dict] = {}
    for a in d["attestations"]:
        attestation_par_dossier.setdefault(a["dossier_id"], a)  # triées : la plus récente d'abord
    lignes = []
    for c in d["candidats"]:
        iid, sid_ = c["inscription_id"], c.get("student_id")
        ems = [e for e in d["emargements"] if e["inscription_id"] == iid]
        copie = copies.get(iid) or {}
        res = copie.get("resultat") or {}
        examens = []
        for a in d["attempts"]:
            if a.get("student_id") != sid_:
                continue
            dates = [(a.get("theorie") or {}).get("date"), (a.get("pratique") or {}).get("date")]
            if not any(_dans_la_session(x, stage) for x in dates):
                continue
            examens.append({
                "id": a["id"], "category": a.get("category"), "status": compute_attempt_status(a),
                "theorie": a.get("theorie"), "pratique": a.get("pratique"),
                "results_sent_at": a.get("results_sent_at"), "results_sent_by": a.get("results_sent_by"),
            })
        examens.sort(key=lambda x: x.get("category") or "")
        cert = next((x for x in d["certs"] if x.get("student_id") == sid_), None)
        att = attestation_par_dossier.get(c.get("dossier_id"))
        lignes.append({
            **c,
            "emargement": {"signatures": sum(1 for e in ems if e.get("present")),
                           "absences": sum(1 for e in ems if e.get("present") is False)},
            "theorie": ({"passed": res.get("passed"), "pct": res.get("pct"), "grille": copie.get("grille")}
                        if res else None),
            "pratiques": [{"category": e.get("category"), "passed": e.get("passed"), "total": e.get("total"),
                           "date": e.get("date")} for e in d["evals"] if e.get("inscription_id") == iid],
            "examens": examens,
            "reussi": any(x["status"] == "valide" for x in examens),
            "certificat": ({"id": cert["id"], "categories": [k.get("category") for k in cert.get("categories") or []],
                            "carte_envoyee_at": cert.get("carte_envoyee_at"), "carte_envoi_prevu_le": cert.get("carte_envoi_prevu_le"),
                            "carte_envoi_bloque": cert.get("carte_envoi_bloque")} if cert else None),
            "attestation": ({"id": att["id"], "formateur_nom": att.get("formateur_nom"), "created_at": att.get("created_at")}
                            if att else None),
        })
    return lignes


def _manques(stage: dict, d: dict, lignes: List[dict]) -> List[str]:
    """Ce qui manque au dossier d'une session (vide = dossier complet). Les
    jours à venir ne comptent pas."""
    today = _jour()
    out = []
    jours = [j for j in stage_days(stage) if j <= today]
    emarges = _jours_emarges(stage, d)
    for j in jours:
        if j not in emarges:
            out.append(f"Émargement du {j[8:10]}/{j[5:7]} : ni signatures en ligne, ni feuille signée déposée")
    if exam_date(stage) and exam_date(stage)[:10] <= today and not d["adequations"]:
        out.append("Examen d'adéquation non enregistré")
    if phase(stage, today) != "terminee":
        return out
    for l in lignes:
        nom = l.get("student_name") or "Candidat"
        if not l["examens"] and not l["theorie"] and not l["pratiques"]:
            out.append(f"{nom} : aucun résultat d'examen")
            continue
        if l["reussi"] and not l["attestation"]:
            out.append(f"{nom} : attestation de formation non générée")
        if l["examens"] and not any(x.get("results_sent_at") for x in l["examens"]):
            out.append(f"{nom} : résultats non envoyés")
    return out


async def _equipe(stage: dict) -> dict:
    ids = _stage_animateur_ids(stage)
    users = await db.users.find({"id": {"$in": ids}}, {"_id": 0, "id": 1, "name": 1, "titre": 1}).to_list(10) if ids else []
    return {"testeurs": [u["name"] for u in users if u.get("titre") == TITRE_TESTEUR],
            "formateurs": [u["name"] for u in users if u.get("titre") != TITRE_TESTEUR]}


@router.get("/sessions/bilans")
async def bilans_sessions(user: dict = Depends(require_caces_gestion(*ROLES_DOSSIERS_MGMT))):
    """Archives : sessions CACES commencées, avec réussites et dossier complet ou non."""
    ids = await _caces_formation_ids()
    today = _jour()
    stages = await db.stages.find({"formation_id": {"$in": ids}, "statut": {"$ne": "annule"},
                                   "date_debut": {"$lte": today}}, {"_id": 0}).sort("date_debut", -1).to_list(300)
    out = []
    for s in stages:
        d = await _donnees(s)
        lignes = _lignes(s, d)
        manques = _manques(s, d, lignes)
        out.append({"id": s["id"], "phase": phase(s, today), "nb_candidats": len(lignes),
                    "nb_reussis": sum(1 for l in lignes if l["reussi"]), "nb_documents": len(d["documents"]),
                    "manques": manques, "complet": not manques})
    return out


@router.get("/sessions/{sid}/fiche")
async def fiche_session(sid: str, user: dict = Depends(get_current_user)):
    stage = await _stage(sid)
    _peut_voir(user, stage)
    d = await _donnees(stage)
    lignes = _lignes(stage, d)
    gestion = _is_staff(user)
    if not gestion:
        # Formateur / testeur : pas les adresses email ni le suivi des envois.
        for l in lignes:
            l.pop("student_email", None)
            l.pop("certificat", None)
    documents = d["documents"] if gestion else [x for x in d["documents"] if x.get("testeur_id") == user["id"]
                                               or x.get("type") == "emargement_signe"]
    return {
        "stage": {k: stage.get(k) for k in ("id", "formation_id", "formation_titre", "date_debut", "date_fin", "lieu_adresse",
                                            "lieu_ville", "heure_debut", "heure_fin", "statut")},
        "phase": phase(stage), "date_examen": exam_date(stage), "jours": stage_days(stage),
        "acces_formateur": access_status(stage), **(await _equipe(stage)),
        "droits": {"gestion": gestion, "admin_caces": est_admin_caces(user), "testeur": _is_testeur(user, stage),
                   "ouvrir_session": user.get("role") in ROLES_SESSIONS_CONTROL or est_admin_caces(user)},
        "candidats": lignes, "jours_emarges": _jours_emarges(stage, d),
        "adequations": d["adequations"], "documents": documents,
        "manques": _manques(stage, d, lignes) if gestion else [],
    }


@router.post("/sessions/{sid}/documents")
async def deposer_document(sid: str, type: str = Form(...), jour: Optional[str] = Form(None), titre: Optional[str] = Form(None),
                           file: UploadFile = File(...), user: dict = Depends(get_current_user)):
    """Dépôt d'un document papier scanné ou photographié (PDF, JPG, PNG) :
    feuille d'émargement signée d'un jour, ou autre pièce de la session."""
    stage = await _stage(sid)
    _peut_voir(user, stage)
    if type not in TYPES_DEPOT:
        raise HTTPException(status_code=400, detail="Type de document inconnu")
    if type == "emargement_signe" and (not jour or jour[:10] not in stage_days(stage)):
        raise HTTPException(status_code=400, detail="Choisissez le jour de la session concerné par la feuille")
    ext = FORMATS_DEPOT.get((file.content_type or "").lower())
    if not ext:
        raise HTTPException(status_code=400, detail="Format accepté : PDF, JPG ou PNG")
    data = await file.read()
    if not data or len(data) > 15 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="Fichier vide ou trop lourd (15 Mo maximum)")
    doc_id = str(uuid.uuid4())
    stored = await put_object(f"{APP_NAME}/caces_archives/{sid}/{doc_id}.{ext}", data, file.content_type)
    j = (jour or "")[:10] or None
    libelle = titre.strip() if titre and titre.strip() else TYPES_DEPOT[type]
    if type == "emargement_signe":
        libelle = f"Feuille d'émargement signée du {j[8:10]}/{j[5:7]}/{j[:4]}"
    doc = {"id": doc_id, "type": type, "titre": libelle, "stage_id": sid, "jour": j, "extension": ext,
           "content_type": file.content_type, "formation_titre": stage.get("formation_titre"), "lieu_ville": stage.get("lieu_ville"),
           "testeur_id": user["id"], "testeur_name": user.get("name"), "depose": True, "date": _jour(),
           "path": stored["path"], "created_at": now_iso()}
    await db.caces_documents.insert_one(dict(doc))
    from routers.caces_exam import journal_caces
    await journal_caces(user, "caces_document_depose", stage, status=libelle, note=f"Fichier {getattr(file, 'filename', None) or ''}".strip() + (f", jour {j}" if j else ""))
    doc.pop("path")
    return doc


@router.get("/sessions/{sid}/dossier.zip")
async def dossier_zip(sid: str, user: dict = Depends(require_caces_gestion(*ROLES_DOSSIERS_MGMT))):
    """Dossier complet de la session : documents d'examen archivés, feuilles
    d'émargement (déposées ou signées en ligne), attestations de formation,
    cartes, et un récapitulatif des manques."""
    stage = await _stage(sid)
    d = await _donnees(stage)
    lignes = _lignes(stage, d)
    docs = await db.caces_documents.find({"stage_id": sid}, {"_id": 0}).sort("created_at", 1).to_list(1000)
    feuilles = await db.generated_docs.find({"stage_id": sid, "type_doc": {"$in": ["attestation", "attestation_presence"]}},
                                            {"_id": 0}).to_list(500)
    buf = io.BytesIO()
    noms = set()

    def nom_unique(chemin: str) -> str:
        base, n = chemin, 2
        while chemin in noms:
            stem, dot, ext = base.rpartition(".")
            chemin = f"{stem} ({n}).{ext}" if dot else f"{base} ({n})"
            n += 1
        noms.add(chemin)
        return chemin

    async def lire(path: Optional[str]) -> Optional[bytes]:
        if not path:
            return None
        try:
            data, _ = await get_object(path)
            return data
        except Exception:
            return None

    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for doc in docs:
            data = await lire(doc.get("path"))
            if data is None:
                continue
            dossier = DOSSIERS_ZIP.get(doc.get("type"), "7_Autres")
            nom = _SAFE.sub("_", f"{doc.get('date') or ''}_{doc.get('titre') or doc['type']}")[:120]
            zf.writestr(nom_unique(f"{dossier}/{nom}.{doc.get('extension') or 'pdf'}"), data)
        for doc in feuilles:
            data = await lire(doc.get("storage_path"))
            if data is not None:
                zf.writestr(nom_unique(f"1_Emargements/en_ligne/{_SAFE.sub('_', doc.get('nom_fichier') or doc['id'] + '.pdf')}"), data)
        for l in lignes:
            if not l.get("attestation"):
                continue
            att = await db.caces_attestations_formation.find_one({"id": l["attestation"]["id"]}, {"_id": 0, "path": 1})
            data = await lire((att or {}).get("path"))
            if data is not None:
                zf.writestr(nom_unique(f"5_Attestations_formation/{_SAFE.sub('_', l.get('student_name') or 'candidat')}.pdf"), data)
        manques = _manques(stage, d, lignes)
        recap = [f"Session : {stage.get('formation_titre')} du {stage.get('date_debut', '')[:10]} au {stage.get('date_fin', '')[:10]}",
                 f"Candidats : {len(lignes)} · réussites : {sum(1 for l in lignes if l['reussi'])}", "",
                 "Dossier complet." if not manques else "Manques :", *[f"  - {m}" for m in manques]]
        zf.writestr("00_Recapitulatif.txt", "\r\n".join(recap))
    nom = _SAFE.sub("_", f"Dossier_CACES_{stage.get('date_debut', '')[:10]}_{stage.get('lieu_ville') or ''}").strip("_")
    return Response(content=buf.getvalue(), media_type="application/zip",
                    headers={"Content-Disposition": f'attachment; filename="{nom}.zip"'})

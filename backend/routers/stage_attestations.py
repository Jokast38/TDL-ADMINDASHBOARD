import base64
import io
import re
import uuid
import zipfile
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response

from core.database import db
from core.security import require_role, get_current_user
from core.storage import put_object, get_object
from core.utils import now_iso
from core.config import APP_NAME, ROLES_DOSSIERS_MGMT
from models.attestation import AttestationIdentityIn, AttestationSignIn
from services.email import send_email
from services.push import send_push_to_user
from services.pdf import generate_stage_recup_points_attestation
from core.stage_recup_points import cas_stage_label
from services.staff_notify import notify_new_contact
from services import identity_extraction
from routers.stages import _stage_days, _stage_animateur_ids
from core.placement_rules import place_for

router = APIRouter(prefix="/dossiers", tags=["attestations"])

# Statuts de dossier considérés "validés" par l'équipe (voir DOSSIER_STATUS_LABEL
# côté frontend) — condition nécessaire, avec l'attestation signée et la
# session terminée, pour proposer le dossier ANTS téléchargeable en un clic.
_ANTS_READY_DOSSIER_STATUSES = ("complet", "soumis_ants", "termine")
_SAFE_FILENAME_RE = re.compile(r'[\\/:*?"<>|]')


def _safe_name(name: str) -> str:
    return _SAFE_FILENAME_RE.sub("", name or "").strip() or "document"

# Seule la catégorie "Récupération de points" (voir CATEGORY_LABELS dans
# services/staff_notify.py) donne lieu à cette attestation officielle —
# jamais les autres formations (VTC/Taxi, permis B classique, ECSR, etc.).
ATTESTATION_CATEGORY = "PERMIS"


async def _get_dossier_for_admin(dossier_id: str) -> dict:
    d = await db.dossiers.find_one({"id": dossier_id}, {"_id": 0})
    if not d:
        raise HTTPException(status_code=404, detail="Dossier introuvable")
    return d


async def _get_owned_dossier(dossier_id: str, user: dict) -> dict:
    d = await db.dossiers.find_one({"id": dossier_id, "student_id": user["id"]}, {"_id": 0})
    if not d:
        raise HTTPException(status_code=404, detail="Dossier introuvable")
    return d


async def _find_completed_stage(dossier: dict) -> dict | None:
    """Le stage suivi par cet apprenant n'est pas stocké directement sur le
    dossier — on le retrouve via les émargements signés (voir
    routers/emargements.py), qui sont le seul lien fiable entre une
    inscription et une session de stage précise. Retourne le stage le plus
    récent dont la date de fin est passée, ou None si aucun."""
    if not dossier.get("inscription_id"):
        return None
    emargements = await db.emargements.find(
        {"inscription_id": dossier["inscription_id"]}, {"_id": 0, "stage_id": 1}
    ).to_list(200)
    stage_ids = list({e["stage_id"] for e in emargements})
    if not stage_ids:
        # Émargement sur papier (2026-12-28) : pas de signature en ligne, on
        # prend la session de l'inscription.
        insc = await db.inscriptions.find_one({"id": dossier["inscription_id"]}, {"_id": 0, "stage_id": 1, "stage_choisi_id": 1}) or {}
        stage_ids = [x for x in (insc.get("stage_id"), insc.get("stage_choisi_id")) if x]
    if not stage_ids:
        return None
    stages = await db.stages.find({"id": {"$in": stage_ids}}, {"_id": 0}).sort("date_fin", -1).to_list(50)
    today = now_iso()[:10]
    for s in stages:
        if (s.get("date_fin") or "") <= today:
            return s
    return None


async def _path_to_data_url(path: str) -> str:
    data, content_type = await get_object(path)
    b64 = base64.b64encode(data).decode("ascii")
    return f"data:{content_type or 'image/png'};base64,{b64}"


async def _data_url_ou_rien(path: Optional[str]) -> Optional[str]:
    if not path:
        return None
    try:
        return await _path_to_data_url(path)
    except Exception:
        return None


def centre_attestation(settings_doc: dict) -> dict:
    return {
        "nom": settings_doc.get("attestation_centre_nom") or "Top Drive Learning (TDL)",
        "adresse": settings_doc.get("attestation_centre_adresse") or "59 avenue Joffre",
        "ville": settings_doc.get("attestation_centre_ville") or "93800 Epinay-sur-seine",
        "siret": settings_doc.get("attestation_centre_siret") or "90096880100010",
        "directeur_nom": settings_doc.get("attestation_directeur_nom") or "",
        "agrement_numero": settings_doc.get("attestation_agrement_numero") or "",
    }


def separer_nom(complet: Optional[str]) -> tuple:
    """(NOM, prénom) depuis « Prénom NOM » ou « NOM Prénom » : les mots tout
    en majuscules forment le NOM (comme NomPrenomChamps.jsx) ; sinon le
    dernier mot est le NOM."""
    mots = (complet or "").split()
    if not mots:
        return "", ""
    maj = [m for m in mots if len(m) > 1 and m.isupper()]
    if maj and len(maj) < len(mots):
        return " ".join(maj), " ".join(m for m in mots if m not in maj)
    return mots[-1], " ".join(mots[:-1])

def stagiaire_attestation(dossier: dict) -> dict:
    """NOM / prénom séparés quand le dossier les a (formulaires de l'équipe
    depuis le 2026-12-28), sinon découpe de « Prénom NOM »."""
    nom, prenom = dossier.get("student_nom"), dossier.get("student_prenom")
    if not (nom and prenom):
        nom, prenom = separer_nom(dossier.get("student_name"))
    return {
        "nom": nom.upper(), "prenom": prenom.upper(),
        "adresse": dossier.get("attestation_adresse"), "ville": dossier.get("attestation_ville"),
        "date_naissance": dossier.get("attestation_date_naissance"), "lieu_naissance": dossier.get("attestation_lieu_naissance"),
        "numero_permis": dossier.get("attestation_numero_permis"),
        "date_delivrance_permis": dossier.get("attestation_date_delivrance_permis"),
        "prefecture_delivrance": dossier.get("attestation_prefecture_delivrance"),
    }


# Adresse imprimée sur l'attestation selon le centre de la session
# (2026-12-29) : avant, « lieu_adresse lieu_ville » de la session, vide quand
# aucune session n'était trouvée.
ADRESSE_EPINAY = "TOP DRIVE LEARNING, 59 Avenue Joffre, 93800 Épinay-sur-Seine"
ADRESSE_CREIL = "TOP DRIVE LEARNING, 27 Place Saint-Médard, 60100 Creil"


def adresse_stage(stage: Optional[dict]) -> str:
    if not stage:
        return ""
    ville = f"{stage.get('lieu_ville') or ''} {stage.get('lieu_adresse') or ''}".lower()
    return ADRESSE_CREIL if "creil" in ville else ADRESSE_EPINAY


def ville_signature(stage: Optional[dict], centre: dict) -> str:
    if stage and "creil" in f"{stage.get('lieu_ville') or ''}".lower():
        return "Creil"
    if stage:
        return "Épinay-sur-Seine"
    return centre["ville"]


async def stage_du_dossier(dossier: dict) -> Optional[dict]:
    """Session de l'attestation pour l'aperçu et la copie (2026-12-29) : le
    stage terminé s'il y en a un, sinon la session à venir ou en cours de
    l'inscription. L'attestation officielle signée par le stagiaire, elle,
    exige toujours un stage terminé (_find_completed_stage)."""
    fait = await _find_completed_stage(dossier)
    if fait or not dossier.get("inscription_id"):
        return fait
    insc = await db.inscriptions.find_one({"id": dossier["inscription_id"]}, {"_id": 0, "stage_id": 1, "stage_choisi_id": 1}) or {}
    ids = [x for x in (insc.get("stage_id"), insc.get("stage_choisi_id")) if x]
    for sid in ids:
        s = await db.stages.find_one({"id": sid}, {"_id": 0})
        if s and s.get("statut") != "annule":
            return s
    return None


async def _inscription(dossier: dict) -> dict:
    if not dossier.get("inscription_id"):
        return {}
    return await db.inscriptions.find_one({"id": dossier["inscription_id"]}, {"_id": 0}) or {}


async def stagiaire_attestation_complet(dossier: dict) -> dict:
    """Identité de l'attestation (2026-12-29) : la fiche remplie par le
    stagiaire en priorité, sinon ce qui est déjà connu — profil alimenté par
    les pièces déposées (permis, pièce d'identité, justificatif de domicile,
    voir services/identity_extraction.py), puis l'inscription."""
    s = stagiaire_attestation(dossier)
    profil = await identity_extraction.get_profile_defaults(dossier["student_id"]) if dossier.get("student_id") else {}
    insc = await _inscription(dossier)
    ville_profil = " ".join(x for x in (profil.get("code_postal"), profil.get("ville")) if x)
    replis = {
        "adresse": profil.get("adresse") or insc.get("adresse"),
        "ville": ville_profil or insc.get("ville"),
        "date_naissance": profil.get("date_naissance") or insc.get("date_naissance"),
        "lieu_naissance": profil.get("lieu_naissance") or insc.get("lieu_naissance"),
        "numero_permis": profil.get("numero_permis") or insc.get("numero_permis"),
        "date_delivrance_permis": profil.get("date_delivrance_permis"),
        "prefecture_delivrance": profil.get("prefecture_delivrance"),
    }
    for k, v in replis.items():
        if not s.get(k) and v:
            s[k] = v
    return s


CHAMPS_IDENTITE = {
    "adresse": "adresse", "ville": "ville", "date_naissance": "date de naissance",
    "lieu_naissance": "lieu de naissance", "numero_permis": "n° de permis",
    "date_delivrance_permis": "date de délivrance du permis", "prefecture_delivrance": "préfecture de délivrance",
}


async def cas_du_dossier(dossier: dict) -> Optional[str]:
    """Cas de stage choisi : sur le dossier, sinon sur l'inscription."""
    from core.stage_recup_points import cas_stage_valide
    cas = dossier.get("cas_stage") or (await _inscription(dossier)).get("cas_stage")
    return cas if cas and cas_stage_valide(cas) else None


def libelle_cas(cas: Optional[str]) -> str:
    """Plus de « Cas n°1 » imprimé par défaut (2026-12-29) : sans cas choisi,
    la ligne reste à compléter, et l'aperçu du dossier le signale."""
    if not cas:
        return "Cas n° ___ : à préciser (cas de stage non renseigné sur l'inscription)"
    return cas_stage_label(cas)


def _numero(u: dict) -> str:
    return u.get("agrement_bafm_numero") or u.get("matricule") or ""


async def intervenants_recup(stage: Optional[dict], settings_doc: dict) -> tuple:
    """BAFM et psychologue de l'attestation = les formateurs PLACÉS sur la
    session (2026-12-28) ; avant, le 1er formateur de la liste servait de
    BAFM quel que soit son titre, et le psychologue venait toujours des
    Paramètres. La place vient du titre du formateur (core/placement_rules).
    Psychologue par défaut des Paramètres seulement si aucun n'est placé.
    Renvoie (animateurs, signature_bafm, signature_psy)."""
    ids = _stage_animateur_ids(stage) if stage else []
    docs = await db.users.find({"id": {"$in": ids}}, {"_id": 0}).to_list(20) if ids else []
    docs.sort(key=lambda u: ids.index(u["id"]) if u.get("id") in ids else 99)
    bafms = [u for u in docs if place_for(u.get("titre"), "PERMIS") == "BAFM"]
    psys = [u for u in docs if place_for(u.get("titre"), "PERMIS") == "PSY"]
    if len(bafms) > 1 or len(psys) > 1:
        # Plusieurs BAFM ou psychologues placés : chacun avec sa signature.
        liste = []
        for u in bafms + psys:
            liste.append({"nom": u.get("name", ""), "titre": "Psychologue" if u in psys else "BAFM",
                          "numero": _numero(u), "signature_data_url": await _data_url_ou_rien(u.get("signature_path"))})
        return {"formateurs_list": liste}, None, None
    bafm, psy = (bafms or [None])[0], (psys or [None])[0]
    animateurs = {
        "bafm_nom": (bafm or {}).get("name", ""), "bafm_numero": _numero(bafm or {}),
        "psychologue_nom": psy.get("name", "") if psy else (settings_doc.get("attestation_psychologue_nom") or ""),
        "psychologue_numero": _numero(psy) if psy else (settings_doc.get("attestation_psychologue_numero") or ""),
    }
    sig_bafm = await _data_url_ou_rien((bafm or {}).get("signature_path"))
    sig_psy = await _data_url_ou_rien(psy.get("signature_path") if psy else settings_doc.get("attestation_psychologue_signature_path"))
    return animateurs, sig_bafm, sig_psy


@router.get("/{dossier_id}/attestation")
async def get_attestation_status(dossier_id: str, user: dict = Depends(get_current_user)):
    """État de l'attestation pour ce dossier — accessible à l'apprenant
    concerné (pour savoir si elle est disponible et pré-remplir sa fiche
    identité) et au staff (pour vérifier avant de lancer la notification)."""
    if user["role"] == "etudiant":
        dossier = await _get_owned_dossier(dossier_id, user)
    else:
        dossier = await _get_dossier_for_admin(dossier_id)

    eligible = dossier.get("category") == ATTESTATION_CATEGORY
    stage = await _find_completed_stage(dossier) if eligible else None
    # Valeurs déjà connues sur le profil apprenant (issues d'une pièce
    # déposée sur CE dossier ou un autre, ou d'une confirmation humaine
    # antérieure — voir services/identity_extraction.py) : servent de repli
    # si ce dossier-ci n'a pas encore ses propres champs "attestation_*", pour
    # ne jamais faire resaisir une information déjà connue de l'apprenant.
    profile_defaults = await identity_extraction.get_profile_defaults(dossier["student_id"]) if eligible else {}
    return {
        "eligible": eligible,
        "stage_completed": bool(stage),
        "disponible": bool(dossier.get("attestation_disponible")),
        "signed": bool(dossier.get("attestation_signed_at")),
        "identity": {
            "adresse": dossier.get("attestation_adresse") or profile_defaults.get("adresse", ""),
            "ville": dossier.get("attestation_ville") or profile_defaults.get("ville", ""),
            "date_naissance": dossier.get("attestation_date_naissance") or profile_defaults.get("date_naissance", ""),
            "lieu_naissance": dossier.get("attestation_lieu_naissance") or profile_defaults.get("lieu_naissance", ""),
            "numero_permis": dossier.get("attestation_numero_permis") or profile_defaults.get("numero_permis", ""),
            "date_delivrance_permis": dossier.get("attestation_date_delivrance_permis") or profile_defaults.get("date_delivrance_permis", ""),
            "prefecture_delivrance": dossier.get("attestation_prefecture_delivrance") or profile_defaults.get("prefecture_delivrance", ""),
        },
        "stage": {
            "date_debut": stage.get("date_debut"), "date_fin": stage.get("date_fin"),
            "lieu_adresse": stage.get("lieu_adresse"), "lieu_ville": stage.get("lieu_ville"),
        } if stage else None,
    }


@router.put("/{dossier_id}/attestation/identity")
async def save_attestation_identity(dossier_id: str, payload: AttestationIdentityIn, user: dict = Depends(get_current_user)):
    if user["role"] != "etudiant":
        raise HTTPException(status_code=403, detail="Réservé à l'apprenant concerné")
    dossier = await _get_owned_dossier(dossier_id, user)
    if dossier.get("category") != ATTESTATION_CATEGORY:
        raise HTTPException(status_code=400, detail="Cette formation ne donne pas lieu à cette attestation")
    update = {
        "attestation_adresse": payload.adresse, "attestation_ville": payload.ville,
        "attestation_date_naissance": payload.date_naissance, "attestation_lieu_naissance": payload.lieu_naissance,
        "attestation_numero_permis": payload.numero_permis,
        "attestation_date_delivrance_permis": payload.date_delivrance_permis,
        "attestation_prefecture_delivrance": payload.prefecture_delivrance,
        "updated_at": now_iso(),
    }
    await db.dossiers.update_one({"id": dossier_id}, {"$set": update})
    # Confirmation humaine explicite (l'apprenant vient de valider/corriger
    # ce formulaire) : contrairement à un préremplissage OCR automatique, on
    # écrase sans condition la valeur du profil — voir
    # services/identity_extraction.py pour la différence entre les deux.
    await identity_extraction.save_confirmed_fields(dossier["student_id"], {
        "adresse": payload.adresse, "ville": payload.ville,
        "date_naissance": payload.date_naissance, "lieu_naissance": payload.lieu_naissance,
        "numero_permis": payload.numero_permis,
        "date_delivrance_permis": payload.date_delivrance_permis,
        "prefecture_delivrance": payload.prefecture_delivrance,
    })
    return {"ok": True}


@router.post("/{dossier_id}/attestation/notify")
async def notify_attestation_available(dossier_id: str, user: dict = Depends(require_role(*ROLES_DOSSIERS_MGMT))):
    """Bouton agent (page Apprenants) : rend l'attestation disponible côté
    apprenant et le notifie — uniquement pour les stages de récupération de
    points déjà terminés (jamais avant la fin réelle du stage)."""
    dossier = await _get_dossier_for_admin(dossier_id)
    if dossier.get("category") != ATTESTATION_CATEGORY:
        raise HTTPException(status_code=400, detail="Cette formation ne donne pas lieu à cette attestation")
    stage = await _find_completed_stage(dossier)
    if not stage:
        raise HTTPException(status_code=400, detail="Aucun stage terminé trouvé pour cet apprenant — vérifiez que les émargements ont bien été signés")

    await db.dossiers.update_one(
        {"id": dossier_id},
        {"$set": {"attestation_disponible": True, "attestation_notified_at": now_iso(), "updated_at": now_iso()}},
    )
    if dossier.get("student_email"):
        await send_email(
            dossier["student_email"],
            "Votre attestation de stage est disponible",
            (
                f"<p>Bonjour {dossier.get('student_name', '')},</p>"
                f"<p>Votre attestation de suivi de stage de sensibilisation à la sécurité routière est "
                f"disponible dans votre espace apprenant. Il ne reste plus qu'à la signer.</p>"
                f"<p>TDL Formation</p>"
            ),
        )
    if dossier.get("student_id"):
        await send_push_to_user(dossier["student_id"], "Attestation disponible", "Votre attestation de stage est prête à signer", "/espace-etudiant")
    return {"ok": True}


@router.post("/{dossier_id}/attestation/sign")
async def sign_attestation(dossier_id: str, payload: AttestationSignIn, user: dict = Depends(get_current_user)):
    if user["role"] != "etudiant":
        raise HTTPException(status_code=403, detail="Réservé à l'apprenant concerné")
    dossier = await _get_owned_dossier(dossier_id, user)
    if dossier.get("category") != ATTESTATION_CATEGORY:
        raise HTTPException(status_code=400, detail="Cette formation ne donne pas lieu à cette attestation")
    if not dossier.get("attestation_disponible"):
        raise HTTPException(status_code=400, detail="Attestation pas encore disponible")
    required = ["attestation_adresse", "attestation_ville", "attestation_date_naissance", "attestation_lieu_naissance",
                "attestation_numero_permis", "attestation_date_delivrance_permis", "attestation_prefecture_delivrance"]
    if any(not dossier.get(f) for f in required):
        raise HTTPException(status_code=400, detail="Complétez d'abord votre fiche identité")
    if not payload.signature_data_url.startswith("data:image"):
        raise HTTPException(status_code=400, detail="Signature invalide")

    stage = await _find_completed_stage(dossier)
    if not stage:
        raise HTTPException(status_code=400, detail="Aucun stage terminé trouvé")

    settings_doc = await db.settings.find_one({"id": "global"}, {"_id": 0}) or {}
    centre = centre_attestation(settings_doc)
    animateurs, formateur_signature_data_url, psychologue_signature_data_url = await intervenants_recup(stage, settings_doc)
    cachet_data_url = await _data_url_ou_rien(settings_doc.get("attestation_cachet_path"))
    stagiaire = await stagiaire_attestation_complet(dossier)
    today = now_iso()[:10]
    pdf_bytes = generate_stage_recup_points_attestation(
        stagiaire, _stage_days(stage), adresse_stage(stage),
        centre, animateurs,
        student_signature_data_url=payload.signature_data_url,
        formateur_signature_data_url=formateur_signature_data_url,
        psychologue_signature_data_url=psychologue_signature_data_url,
        cachet_data_url=cachet_data_url,
        cas_stage_label=libelle_cas(await cas_du_dossier(dossier)),
        lieu_signature=ville_signature(stage, centre),
        date_signature=today,
    )
    # Nouveau chemin à chaque génération (cache du stockage, voir
    # routers/caces.py _store_dossier_photo).
    path = f"{APP_NAME}/attestations_recup/{dossier_id}_{uuid.uuid4().hex[:8]}.pdf"
    result = await put_object(path, pdf_bytes, "application/pdf")

    await db.dossiers.update_one(
        {"id": dossier_id},
        {"$set": {
            "attestation_pdf_path": result["path"], "attestation_signed_at": now_iso(),
            "updated_at": now_iso(),
        }},
    )
    await notify_new_contact(
        category=dossier.get("category"),
        roles=ROLES_DOSSIERS_MGMT,
        type_email="dossier_attestation",
        email_subject=f"✍️ Attestation de stage signée — {dossier.get('student_name', '')}",
        email_body_html="",
        push_title="Attestation signée",
        push_body=dossier.get("student_name", ""),
        push_url="/admin/apprenants",
        email_now=False,
    )
    return {"ok": True}


@router.get("/{dossier_id}/attestation/download")
async def download_attestation(dossier_id: str, user: dict = Depends(get_current_user)):
    if user["role"] == "etudiant":
        dossier = await _get_owned_dossier(dossier_id, user)
    else:
        dossier = await _get_dossier_for_admin(dossier_id)
    if not dossier.get("attestation_pdf_path"):
        raise HTTPException(status_code=404, detail="Attestation pas encore générée")
    data, content_type = await get_object(dossier["attestation_pdf_path"])
    return Response(content=data, media_type=content_type or "application/pdf")


@router.get("/{dossier_id}/ants-bundle/status")
async def ants_bundle_status(dossier_id: str, user: dict = Depends(require_role(*ROLES_DOSSIERS_MGMT))):
    """Indique si le dossier ANTS (attestation signée + pièces du dossier,
    zippées) peut être téléchargé en un clic — en attendant un accès API ANTS
    (aucune intégration officielle connue à ce jour : à demander au support
    technique ANTS/partenaire agréé ; en attendant, le zip prêt-à-envoyer
    fait gagner le plus de temps)."""
    dossier = await _get_dossier_for_admin(dossier_id)
    reasons = []
    if dossier.get("category") != ATTESTATION_CATEGORY:
        reasons.append("Cette catégorie de dossier n'a pas d'attestation de stage à joindre")
    if not dossier.get("attestation_signed_at"):
        reasons.append("Attestation pas encore signée par l'apprenant")
    if dossier.get("status") not in _ANTS_READY_DOSSIER_STATUSES:
        reasons.append("Dossier pas encore validé (statut requis : complet, soumis ANTS ou terminé)")
    return {"ready": not reasons, "reasons": reasons}


@router.get("/{dossier_id}/ants-bundle")
async def download_ants_bundle(dossier_id: str, user: dict = Depends(require_role(*ROLES_DOSSIERS_MGMT))):
    """Zip prêt à envoyer à l'ANTS : attestation de stage signée + toutes les
    pièces du dossier de l'apprenant — un seul bouton une fois le dossier
    validé, la session terminée et l'attestation signée par toutes les
    parties. Objectif : préparer l'envoi sans ressaisie ni recherche
    éparpillée de documents."""
    dossier = await _get_dossier_for_admin(dossier_id)
    status = await ants_bundle_status(dossier_id, user)
    if not status["ready"]:
        raise HTTPException(status_code=400, detail="; ".join(status["reasons"]))

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        att_data, _ = await get_object(dossier["attestation_pdf_path"])
        zf.writestr("00_Attestation_de_stage_signee.pdf", att_data)

        docs = await db.documents.find(
            {"id": {"$in": dossier.get("documents", [])}, "is_deleted": False}, {"_id": 0}
        ).to_list(200)
        for i, doc in enumerate(docs, start=1):
            try:
                data, _ = await get_object(doc["storage_path"])
            except Exception:
                continue
            ext = (doc.get("original_filename") or "").rsplit(".", 1)[-1] if "." in (doc.get("original_filename") or "") else "pdf"
            label = _safe_name(doc.get("doc_type") or "document")
            zf.writestr(f"{i:02d}_{label}.{ext}", data)

    zip_bytes = buf.getvalue()
    fname = f"Dossier_ANTS_{_safe_name(dossier.get('student_name', 'apprenant'))}.zip"
    return Response(
        content=zip_bytes, media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )

import re
import uuid
from datetime import datetime, timedelta, timezone
from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, Form
from fastapi.responses import Response

from core.database import db
from core.paris import aujourd_hui, aujourd_hui_iso, plage_jours
from core.security import hash_password, get_current_user, require_role
from core.storage import put_object, get_object
from core.utils import now_iso
from core.config import APP_NAME, ROLES_ALL_STAFF, ROLES_TEAM_MGMT, effective_assigned_categories
from core.placement_rules import PERMIS_ONLY_DOC_TYPES, formateur_is_permis
from models.employee import AdminCacesIn, MesInfosFormateurIn, EmployeeIn, AccountStatusIn, AssignedCategoriesIn, AssignedCentersIn, AssignedTrainingAssignmentsIn, AgrementBafmIn, EmployeeTitreIn, ConventionSignIn, DossierAdjustmentIn, AllowedPagesIn, MatriculeIn, RoleIn, IdentiteIn, QuotaIn
from services.password_reset import create_reset_token, send_reset_link_email, send_password_setup_email
from services.pdf import generate_formateur_convention_pdf
from services.email import send_email
from services.push import send_push_to_users
from services.staff_notify import queue_recap_event
from services.convention import upcoming_permis_sessions_for, generate_preview_pdf

router = APIRouter(tags=["employees"])

def _generate_simple_password() -> str:
    """Mot de passe temporaire simple (lisible, à recopier facilement depuis
    l'email) — pas destiné à durer : must_change_password force son
    changement dès la première connexion."""
    import random
    import string
    # Pas de caractères ambigus (0/O, 1/l/I) pour limiter les erreurs de
    # recopie depuis l'email reçu sur mobile.
    alphabet = "abcdefghjkmnpqrstuvwxyz23456789"
    return "".join(random.choice(alphabet) for _ in range(8))


VALID_STAFF_ROLES = (
    "admin", "employe", "animateur", "responsable_admission", "agent_admin",
    "commercial", "responsable_commercial", "agent_telephonique",
)

# Pièces justifiant le droit d'exercer d'un formateur/animateur/psychologue —
# checklist affichée dans son espace ("Mon dossier") et sur la page
# Formateurs du dashboard (voir Formateurs.jsx). Le dossier doit être
# complété (documents + convention signée) dans les 24h suivant la création
# du compte par un agent (voir `dossier_deadline` dans create_employee) —
# objectif : ne plus dépendre de plateformes tierces (Digiforma...).
FORMATEUR_DOC_TYPES = {
    "identite_recto": "Pièce d'identité (recto)",
    "identite_verso": "Pièce d'identité (verso)",
    "diplome_bafm_psy": "Diplôme BAFM / PSY",
    "autorisation_animer_initiale": "Autorisation d'animer initiale",
    "attestation_formation_continue": "Attestation de formation continue",
    "attestation_gta_initiale": "Attestation GTA initiale",
    "attestation_gta_continue": "Attestation GTA continue",
    "kbis": "KBIS de moins de 3 mois",
    "attestation_vigilance_urssaf": "Attestation de vigilance URSSAF",
    "justificatif_domicile": "Justificatif de domicile",
}

FORMATEUR_DOSSIER_SLA = timedelta(hours=24)
FORMATEUR_NOTIFY_ROLES = ["admin", "responsable_admission", "agent_admin"]


def _required_doc_types(user: dict) -> dict:
    if formateur_is_permis(user):
        return FORMATEUR_DOC_TYPES
    return {k: v for k, v in FORMATEUR_DOC_TYPES.items() if k not in PERMIS_ONLY_DOC_TYPES}


async def _formateur_dossier_status(formateur: dict, convention_signed_at: str = None) -> dict:
    uid = formateur["id"]
    created_at = formateur.get("created_at") or now_iso()
    convention_required = formateur_is_permis(formateur)
    profile = await db.staff_profiles.find_one({"user_id": uid}, {"_id": 0}) or {}
    docs = await db.documents.find(
        {"id": {"$in": profile.get("documents", [])}, "is_deleted": False}, {"_id": 0, "doc_type": 1}
    ).to_list(200)
    present_types = {d.get("doc_type") for d in docs}
    missing = [k for k in _required_doc_types(formateur) if k not in present_types]
    # Une convention par année avec des dates (2026-12-02) : à jour quand
    # chaque année où il a des dates est validée.
    a_valider = []
    if convention_required:
        from services.convention_annuelle import sessions_par_annee
        valides = {c["annee"] for c in await db.formateur_conventions.find(
            {"user_id": uid, "signed_at": {"$ne": None}}, {"_id": 0, "annee": 1}).to_list(50)}
        a_valider = [a for a in sorted(await sessions_par_annee(uid)) if a not in valides]
    convention_ok = not a_valider or not convention_required
    deadline = None
    overdue = False
    try:
        deadline = (datetime.fromisoformat(created_at.replace("Z", "+00:00")) + FORMATEUR_DOSSIER_SLA)
        overdue = datetime.now(timezone.utc) > deadline and (bool(missing) or not convention_ok)
    except Exception:
        pass
    return {
        "missing_documents": missing,
        "documents_complete": not missing,
        "convention_required": convention_required,
        "convention_signed": convention_ok,
        "conventions_a_valider": a_valider,
        "dossier_complete": not missing and convention_ok,
        "dossier_deadline": deadline.isoformat() if deadline else None,
        "dossier_overdue": overdue,
    }


async def _get_or_create_staff_profile(uid: str) -> dict:
    p = await db.staff_profiles.find_one({"user_id": uid}, {"_id": 0})
    if not p:
        p = {"id": str(uuid.uuid4()), "user_id": uid, "documents": [], "notes": "", "created_at": now_iso(), "updated_at": now_iso()}
        await db.staff_profiles.insert_one(p)
        p.pop("_id", None)
    return p


@router.get("/users")
async def list_users(user: dict = Depends(require_role("admin"))):
    return await db.users.find({}, {"_id": 0, "password_hash": 0}).sort("created_at", -1).to_list(1000)


# Le responsable commercial gère uniquement l'équipe commerciale et l'agent
# administratif uniquement les formateurs (page Formateurs) — pas tout le
# staff (admins, autres commerciaux...) : on restreint leur périmètre.
MANAGEABLE_ROLES_BY_MANAGER = ("commercial",)
MANAGEABLE_ROLES_BY_ROLE = {
    "responsable_commercial": ("commercial",),
    "agent_admin": ("animateur",),
    "responsable_admission": ("animateur",),
    # Un agent téléphonique doit pouvoir voir ses collègues et les
    # responsables d'admission pour leur attribuer une inscription (colonne
    # "Traité par" de la page Inscriptions) — pas le reste du staff.
    "agent_telephonique": ("agent_telephonique", "responsable_admission"),
}


def _manageable_roles(role: str) -> tuple:
    return MANAGEABLE_ROLES_BY_ROLE.get(role, ())


@router.get("/employees")
async def list_employees(user: dict = Depends(require_role(*ROLES_TEAM_MGMT, "agent_admin", "responsable_admission", "agent_telephonique"))):
    roles = list(VALID_STAFF_ROLES) if user["role"] == "admin" else list(_manageable_roles(user["role"]))
    staff = await db.users.find(
        {"role": {"$in": roles}},
        {"_id": 0, "password_hash": 0}
    ).to_list(500)
    for s in staff:
        if s.get("role") == "animateur":
            status = await _formateur_dossier_status(s, s.get("convention_signed_at"))
            s.update(status)
    return staff


@router.post("/employees")
async def create_employee(payload: EmployeeIn, user: dict = Depends(require_role(*ROLES_TEAM_MGMT, "agent_admin", "responsable_admission"))):
    existing = await db.users.find_one({"email": payload.email.lower()})
    if existing:
        raise HTTPException(status_code=400, detail="Email déjà utilisé")
    if user["role"] != "admin" and payload.role not in _manageable_roles(user["role"]):
        raise HTTPException(status_code=403, detail="Vous ne pouvez créer que des comptes de votre périmètre")
    role = payload.role if payload.role in VALID_STAFF_ROLES else "employe"
    # Mot de passe auto-généré si non fourni (cas du formateur, créé sans
    # qu'un agent n'ait à en inventer un) — envoyé en clair par email ci-
    # dessous, à changer dès la première connexion (must_change_password).
    password = payload.password or _generate_simple_password()
    doc = {
        "id": str(uuid.uuid4()), "email": payload.email.lower(), "name": payload.name,
        "nom": payload.nom, "prenom": payload.prenom,
        "role": role, "phone": payload.phone, "department": payload.department,
        "assigned_categories": payload.assigned_categories,
        "assigned_centers": payload.assigned_centers,
        "assigned_training_assignments": payload.assigned_training_assignments,
        "titre": payload.titre,
        "matricule": payload.matricule,
        "allowed_pages": payload.allowed_pages,
        "password_hash": hash_password(password),
        "created_at": now_iso(), "active": True, "account_status": "actif",
        "must_change_password": True,
    }
    await db.users.insert_one(doc)
    await send_password_setup_email(doc, password)
    doc.pop("password_hash")
    doc.pop("_id", None)
    return doc


@router.post("/employees/{uid}/send-password-reset")
async def send_employee_password_reset(uid: str, user: dict = Depends(require_role(*ROLES_TEAM_MGMT))):
    """Bouton admin "Réinitialiser le mot de passe" : envoie un lien de
    réinitialisation à l'employé plutôt que d'imposer un mot de passe choisi
    par l'admin — l'employé choisit lui-même son nouveau mot de passe."""
    target = await db.users.find_one({"id": uid}, {"_id": 0})
    if not target:
        raise HTTPException(status_code=404, detail="Utilisateur introuvable")
    if user["role"] != "admin" and target.get("role") not in MANAGEABLE_ROLES_BY_MANAGER:
        raise HTTPException(status_code=403, detail="Vous ne pouvez gérer que des comptes commerciaux")
    token = await create_reset_token(uid)
    await send_reset_link_email(target, token, triggered_by_admin=True)
    return {"ok": True}


@router.put("/employees/{uid}/status")
async def update_employee_status(uid: str, payload: AccountStatusIn, user: dict = Depends(require_role(*ROLES_TEAM_MGMT))):
    if payload.account_status not in ("actif", "suspendu", "archive"):
        raise HTTPException(status_code=400, detail="Statut invalide (actif, suspendu, archive)")
    if uid == user["id"] and payload.account_status != "actif":
        raise HTTPException(status_code=400, detail="Impossible de suspendre/archiver son propre compte")
    target = await db.users.find_one({"id": uid}, {"_id": 0})
    if not target:
        raise HTTPException(status_code=404, detail="Utilisateur introuvable")
    if user["role"] != "admin" and target.get("role") not in MANAGEABLE_ROLES_BY_MANAGER:
        raise HTTPException(status_code=403, detail="Vous ne pouvez gérer que des comptes commerciaux")
    await db.users.update_one({"id": uid}, {"$set": {
        "account_status": payload.account_status,
        "active": payload.account_status == "actif",
        "updated_at": now_iso()
    }})
    return await db.users.find_one({"id": uid}, {"_id": 0, "password_hash": 0})


@router.put("/employees/{uid}/role")
async def update_employee_role(uid: str, payload: RoleIn, user: dict = Depends(require_role("admin"))):
    """Changement de rôle — réservé à l'admin (impact large : change les pages
    accessibles, les leads visibles, les permissions...). Pas de vérification
    de périmètre supplémentaire puisque seul un admin peut appeler ceci."""
    if payload.role not in VALID_STAFF_ROLES:
        raise HTTPException(status_code=400, detail=f"Rôle invalide — doit être l'un de : {', '.join(VALID_STAFF_ROLES)}")
    if uid == user["id"] and payload.role != "admin":
        raise HTTPException(status_code=400, detail="Impossible de changer son propre rôle d'admin vers un autre rôle")
    target = await db.users.find_one({"id": uid}, {"_id": 0})
    if not target:
        raise HTTPException(status_code=404, detail="Utilisateur introuvable")
    await db.users.update_one({"id": uid}, {"$set": {"role": payload.role, "updated_at": now_iso()}})
    return await db.users.find_one({"id": uid}, {"_id": 0, "password_hash": 0})


@router.put("/employees/{uid}/categories")
async def update_employee_categories(uid: str, payload: AssignedCategoriesIn, user: dict = Depends(require_role(*ROLES_TEAM_MGMT))):
    """Catégories de formation (CACES, PERMIS, AUTO_ECOLE, SSIAP, VTC_TAXI,
    ECSR, VENTE) attribuées à un commercial/responsable commercial/chargé
    d'admission — détermine quels leads et demandes de rappel il reçoit."""
    target = await db.users.find_one({"id": uid}, {"_id": 0})
    if not target:
        raise HTTPException(status_code=404, detail="Utilisateur introuvable")
    if user["role"] != "admin" and target.get("role") not in MANAGEABLE_ROLES_BY_MANAGER:
        raise HTTPException(status_code=403, detail="Vous ne pouvez gérer que des comptes commerciaux")
    await db.users.update_one({"id": uid}, {"$set": {"assigned_categories": payload.assigned_categories, "updated_at": now_iso()}})
    return await db.users.find_one({"id": uid}, {"_id": 0, "password_hash": 0})


@router.put("/employees/{uid}/centers")
async def update_employee_centers(uid: str, payload: AssignedCentersIn, user: dict = Depends(require_role(*ROLES_TEAM_MGMT))):
    target = await db.users.find_one({"id": uid}, {"_id": 0})
    if not target:
        raise HTTPException(status_code=404, detail="Utilisateur introuvable")
    if user["role"] != "admin" and target.get("role") not in MANAGEABLE_ROLES_BY_MANAGER:
        raise HTTPException(status_code=403, detail="Vous ne pouvez gérer que des comptes commerciaux")
    await db.users.update_one({"id": uid}, {"$set": {"assigned_centers": payload.assigned_centers, "updated_at": now_iso()}})
    return await db.users.find_one({"id": uid}, {"_id": 0, "password_hash": 0})


@router.put("/employees/{uid}/pages")
async def update_employee_allowed_pages(uid: str, payload: AllowedPagesIn, user: dict = Depends(require_role(*ROLES_TEAM_MGMT))):
    """Restreint les pages du dashboard visibles/accessibles pour cet
    employé, en plus de son rôle (voir models/employee.py:AllowedPagesIn).
    Liste vide = pas de restriction (l'employé retrouve tout ce que son rôle
    autorise normalement)."""
    if uid == user["id"]:
        raise HTTPException(status_code=400, detail="Impossible de modifier ses propres accès")
    target = await db.users.find_one({"id": uid}, {"_id": 0})
    if not target:
        raise HTTPException(status_code=404, detail="Utilisateur introuvable")
    if user["role"] != "admin" and target.get("role") not in MANAGEABLE_ROLES_BY_MANAGER:
        raise HTTPException(status_code=403, detail="Vous ne pouvez gérer que des comptes commerciaux")
    await db.users.update_one({"id": uid}, {"$set": {"allowed_pages": payload.allowed_pages, "updated_at": now_iso()}})
    return await db.users.find_one({"id": uid}, {"_id": 0, "password_hash": 0})


@router.put("/employees/{uid}/assignments")
async def update_employee_assignments(uid: str, payload: AssignedTrainingAssignmentsIn, user: dict = Depends(require_role(*ROLES_TEAM_MGMT))):
    target = await db.users.find_one({"id": uid}, {"_id": 0})
    if not target:
        raise HTTPException(status_code=404, detail="Utilisateur introuvable")
    if user["role"] != "admin" and target.get("role") not in MANAGEABLE_ROLES_BY_MANAGER:
        raise HTTPException(status_code=403, detail="Vous ne pouvez gérer que des comptes commerciaux")
    await db.users.update_one({"id": uid}, {"$set": {"assigned_training_assignments": payload.assigned_training_assignments, "updated_at": now_iso()}})
    return await db.users.find_one({"id": uid}, {"_id": 0, "password_hash": 0})


@router.put("/employees/{uid}/titre")
async def update_employee_titre(uid: str, payload: EmployeeTitreIn, user: dict = Depends(require_role(*ROLES_TEAM_MGMT, "agent_admin", "responsable_admission"))):
    """Intitulé affiché sur les documents générés (attestations...) pour ce
    formateur — ex: "Formateur BAFM", "Moniteur auto-école"."""
    target = await db.users.find_one({"id": uid}, {"_id": 0})
    if not target:
        raise HTTPException(status_code=404, detail="Utilisateur introuvable")
    if user["role"] != "admin" and target.get("role") not in _manageable_roles(user["role"]):
        raise HTTPException(status_code=403, detail="Vous ne pouvez gérer que des comptes de votre périmètre")
    update = {"titre": payload.titre, "updated_at": now_iso()}
    if payload.assigned_categories is not None:
        update["assigned_categories"] = payload.assigned_categories
    await db.users.update_one({"id": uid}, {"$set": update})
    return await db.users.find_one({"id": uid}, {"_id": 0, "password_hash": 0})


@router.put("/employees/{uid}/admin-caces")
async def update_employee_admin_caces(uid: str, payload: AdminCacesIn, user: dict = Depends(require_role("admin", "responsable_admission"))):
    """Rôle « Admin CACES » d'un formateur (core/caces_access.py, demande du
    2026-12-14) : sessions, examens, résultats et archives du CACES."""
    target = await db.users.find_one({"id": uid}, {"_id": 0, "role": 1, "name": 1})
    if not target:
        raise HTTPException(status_code=404, detail="Utilisateur introuvable")
    if target.get("role") != "animateur":
        raise HTTPException(status_code=400, detail="Le rôle Admin CACES se donne à un formateur")
    await db.users.update_one({"id": uid}, {"$set": {"admin_caces": payload.admin_caces, "updated_at": now_iso()}})
    from services.activity import log_action
    await log_action(user, "admin_caces_donne" if payload.admin_caces else "admin_caces_retire", "user", uid, {"nom": target.get("name")})
    return await db.users.find_one({"id": uid}, {"_id": 0, "password_hash": 0, "totp_secret": 0, "totp_pending_secret": 0})


@router.put("/employees/{uid}/matricule")
async def update_employee_matricule(uid: str, payload: MatriculeIn, user: dict = Depends(require_role(*ROLES_TEAM_MGMT, "agent_admin", "responsable_admission"))):
    """Matricule saisi manuellement par un agent — affiché à la place du nom
    sur la feuille d'émargement (voir generate_emargement_sheet_pdf)."""
    target = await db.users.find_one({"id": uid}, {"_id": 0})
    if not target:
        raise HTTPException(status_code=404, detail="Utilisateur introuvable")
    if user["role"] != "admin" and target.get("role") not in _manageable_roles(user["role"]):
        raise HTTPException(status_code=403, detail="Vous ne pouvez gérer que des comptes de votre périmètre")
    await db.users.update_one({"id": uid}, {"$set": {"matricule": payload.matricule, "updated_at": now_iso()}})
    return await db.users.find_one({"id": uid}, {"_id": 0, "password_hash": 0})


@router.put("/employees/{uid}/identite")
async def update_employee_identite(uid: str, payload: IdentiteIn, user: dict = Depends(require_role(*ROLES_TEAM_MGMT, "agent_admin", "responsable_admission"))):
    """Nom et prénom séparés d'un compte créé avec un seul "nom complet" —
    `name` reste le "Prénom Nom" affiché partout ailleurs."""
    target = await db.users.find_one({"id": uid}, {"_id": 0})
    if not target:
        raise HTTPException(status_code=404, detail="Utilisateur introuvable")
    if user["role"] != "admin" and target.get("role") not in _manageable_roles(user["role"]):
        raise HTTPException(status_code=403, detail="Vous ne pouvez gérer que des comptes de votre périmètre")
    nom, prenom = payload.nom.strip(), payload.prenom.strip()
    await db.users.update_one({"id": uid}, {"$set": {"nom": nom, "prenom": prenom, "name": f"{prenom} {nom}", "updated_at": now_iso()}})
    return await db.users.find_one({"id": uid}, {"_id": 0, "password_hash": 0})


@router.put("/employees/{uid}/quota")
async def update_employee_quota(uid: str, payload: QuotaIn, user: dict = Depends(require_role(*ROLES_TEAM_MGMT, "agent_admin", "responsable_admission"))):
    """Quota annuel de jours qu'un formateur peut choisir lui-même — réservé
    aux agents, c'est ce qui lui permet de se placer sur des dates en plus."""
    target = await db.users.find_one({"id": uid}, {"_id": 0})
    if not target:
        raise HTTPException(status_code=404, detail="Utilisateur introuvable")
    if user["role"] != "admin" and target.get("role") not in _manageable_roles(user["role"]):
        raise HTTPException(status_code=403, detail="Vous ne pouvez gérer que des comptes de votre périmètre")
    await db.users.update_one({"id": uid}, {"$set": {"quota_jours_annuel": payload.quota_jours_annuel, "updated_at": now_iso()}})
    return await db.users.find_one({"id": uid}, {"_id": 0, "password_hash": 0})


@router.delete("/employees/{uid}")
async def delete_employee(uid: str, user: dict = Depends(require_role("admin", "agent_admin"))):
    if uid == user["id"]:
        raise HTTPException(status_code=400, detail="Impossible de supprimer son propre compte")
    if user["role"] != "admin":
        target = await db.users.find_one({"id": uid}, {"_id": 0, "role": 1})
        if not target or target.get("role") not in _manageable_roles(user["role"]):
            raise HTTPException(status_code=403, detail="Vous ne pouvez supprimer que des comptes de votre périmètre")
    await db.users.delete_one({"id": uid})
    await _retirer_des_sessions(uid)
    return {"ok": True}


async def _retirer_des_sessions(uid: str) -> int:
    """Retire un compte supprimé des équipes des sessions pas encore terminées
    (15/12/2026) : son id restait dans animateur_ids et bloquait ensuite la
    modification de l'équipe (« Formateur introuvable »). Les sessions passées
    gardent leur historique."""
    today = aujourd_hui_iso()
    stages = await db.stages.find(
        {"date_fin": {"$gte": today}, "$or": [{"animateur_ids": uid}, {"animateur_id": uid}, {"formateurs_confirmes": uid}]},
        {"_id": 0, "id": 1, "animateur_ids": 1, "animateur_id": 1, "formateurs_confirmes": 1},
    ).to_list(1000)
    for s in stages:
        ids = [i for i in (s.get("animateur_ids") or []) if i != uid]
        if s.get("animateur_id") and s["animateur_id"] != uid and s["animateur_id"] not in ids:
            ids.insert(0, s["animateur_id"])
        maj = {"animateur_ids": ids, "animateur_id": ids[0] if ids else None, "updated_at": now_iso()}
        if s.get("formateurs_confirmes"):
            maj["formateurs_confirmes"] = [i for i in s["formateurs_confirmes"] if i != uid]
        await db.stages.update_one({"id": s["id"]}, {"$set": maj})
    return len(stages)


@router.post("/me/activity-ping")
async def ping_my_activity(user: dict = Depends(require_role(*ROLES_ALL_STAFF))):
    """Appelé par le frontend sur une vraie interaction (clic, frappe...),
    throttlé côté client — voir services/activity.py::ping_interaction pour
    le calcul du temps de travail réel (pause auto après 10 min d'inactivité)."""
    from services.activity import ping_interaction
    await ping_interaction(user["id"])
    return {"ok": True}


@router.get("/me/profile")
async def get_my_profile(user: dict = Depends(require_role(*ROLES_ALL_STAFF))):
    profile = await _get_or_create_staff_profile(user["id"])
    docs = await db.documents.find({"id": {"$in": profile.get("documents", [])}, "is_deleted": False}, {"_id": 0}).to_list(200)
    profile["documents_details"] = docs
    return profile


@router.post("/me/profile/documents")
async def upload_my_profile_document(
    file: UploadFile = File(...),
    doc_type: str = Form("autre"),
    user: dict = Depends(require_role(*ROLES_ALL_STAFF))
):
    profile = await _get_or_create_staff_profile(user["id"])
    data = await file.read()
    if len(data) > 15 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="Fichier trop volumineux (max 15MB)")
    ext = (file.filename or "bin").rsplit(".", 1)[-1].lower()
    path = f"{APP_NAME}/staff_profiles/{user['id']}/{uuid.uuid4()}.{ext}"
    result = await put_object(path, data, file.content_type or "application/octet-stream")
    doc = {
        "id": str(uuid.uuid4()), "storage_path": result["path"], "original_filename": file.filename,
        "content_type": file.content_type, "size": result["size"], "doc_type": doc_type,
        "verification_status": "pending", "uploaded_by": user["id"], "created_at": now_iso(), "is_deleted": False
    }
    await db.documents.insert_one(doc)
    await db.staff_profiles.update_one(
        {"user_id": user["id"]},
        {"$push": {"documents": doc["id"]}, "$set": {"updated_at": now_iso()}}
    )

    if user["role"] == "animateur":
        # Fait avancer le dossier formateur à valider en 24h — les agents
        # doivent le savoir sans avoir à revérifier la page Formateurs.
        label = FORMATEUR_DOC_TYPES.get(doc_type, doc_type)
        agents = await db.users.find(
            {"active": True, "role": {"$in": FORMATEUR_NOTIFY_ROLES}}, {"_id": 0, "id": 1, "email": 1}
        ).to_list(100)
        await queue_recap_event(None, f"📎 Document formateur déposé — {user.get('name', '')} : {label}", "/admin/formateurs", FORMATEUR_NOTIFY_ROLES)
        if agents:
            await send_push_to_users([a["id"] for a in agents], "Document formateur déposé", f"{user.get('name', '')} — {label}", "/admin/formateurs")

    doc.pop("_id", None)
    return doc


@router.put("/me/infos-formateur")
async def update_my_formateur_infos(payload: MesInfosFormateurIn, user: dict = Depends(require_role("animateur"))):
    """Nom, prénom et matricule saisis par le formateur lui-même (demande du
    2026-11-10 : la liste importée n'avait pas tous les noms ni matricules).
    Uniquement les champs encore vides : une fois rempli, seul un agent peut
    le corriger (page Formateurs)."""
    update = {k: v.strip() for k, v in payload.model_dump().items()
              if v and v.strip() and not (user.get(k) or "").strip()}
    if not update:
        raise HTTPException(status_code=400, detail="Ces informations sont déjà renseignées — contactez l'équipe TDL pour les modifier")
    prenom = update.get("prenom", user.get("prenom") or "")
    nom = update.get("nom", user.get("nom") or "")
    if "prenom" in update or "nom" in update:
        update["name"] = f"{prenom} {nom}".strip()
    update["updated_at"] = now_iso()
    await db.users.update_one({"id": user["id"]}, {"$set": update})
    return await db.users.find_one({"id": user["id"]}, {"_id": 0, "password_hash": 0})


@router.put("/me/agrement-bafm")
async def update_my_agrement_bafm(payload: AgrementBafmIn, user: dict = Depends(require_role(*ROLES_ALL_STAFF))):
    """Numéro d'agrément BAFM de l'animateur — affiché sur l'attestation de
    stage de récupération de points (section "Signature des Animateurs")."""
    await db.users.update_one({"id": user["id"]}, {"$set": {"agrement_bafm_numero": payload.agrement_bafm_numero}})
    return {"ok": True}


@router.post("/me/signature")
async def upload_my_signature(file: UploadFile = File(...), user: dict = Depends(require_role(*ROLES_ALL_STAFF))):
    """Enregistre la signature manuscrite de l'utilisateur (image PNG, ex: capturée
    via un pad de signature) pour qu'elle puisse être apposée sur les documents
    qu'il génère (voir /documents-generated/{id}/sign)."""
    data = await file.read()
    if len(data) > 2 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="Image trop volumineuse (max 2MB)")
    path = f"{APP_NAME}/signatures/{user['id']}.png"
    result = await put_object(path, data, file.content_type or "image/png")
    await db.users.update_one(
        {"id": user["id"]},
        {"$set": {"signature_path": result["path"], "signature_updated_at": now_iso()}}
    )
    return {"ok": True}


@router.delete("/me/signature")
async def delete_my_signature(user: dict = Depends(require_role(*ROLES_ALL_STAFF))):
    await db.users.update_one({"id": user["id"]}, {"$unset": {"signature_path": ""}})
    return {"ok": True}


@router.get("/me/signature/image")
async def get_my_signature_image(user: dict = Depends(require_role(*ROLES_ALL_STAFF))):
    u = await db.users.find_one({"id": user["id"]}, {"_id": 0, "signature_path": 1})
    if not u or not u.get("signature_path"):
        raise HTTPException(status_code=404, detail="Aucune signature enregistrée")
    data, ct = await get_object(u["signature_path"])
    return Response(content=data, media_type=ct or "image/png")


async def _next_upcoming_stage_for_animateur(uid: str) -> dict | None:
    """Prochaine session (non annulée) que ce formateur doit animer — utilisée
    pour afficher une urgence concrète ("vous animez une session le ... dans
    N jours") plutôt que le seul délai générique de 24h après création du
    compte, qui ne dit rien pour un formateur de longue date réassigné à une
    nouvelle session."""
    today = now_iso()[:10]
    stages = await db.stages.find(
        {"$or": [{"animateur_ids": uid}, {"animateur_id": uid}], "date_debut": {"$gte": today}, "statut": {"$ne": "annule"}},
        {"_id": 0, "id": 1, "date_debut": 1, "formation_titre": 1},
    ).sort("date_debut", 1).to_list(1)
    if not stages:
        return None
    stage = stages[0]
    days_until = (datetime.fromisoformat(stage["date_debut"]).date() - datetime.fromisoformat(today).date()).days
    return {**stage, "days_until": days_until}


@router.get("/me/formateur-dossier")
async def get_my_formateur_dossier(user: dict = Depends(require_role("animateur"))):
    """État du dossier d'habilitation du formateur connecté (documents +
    convention) — affiché dans son espace ("Mon dossier"), à compléter dans
    les 24h suivant la création du compte."""
    u = await db.users.find_one({"id": user["id"]}, {"_id": 0})
    profile = await _get_or_create_staff_profile(user["id"])
    docs = await db.documents.find({"id": {"$in": profile.get("documents", [])}, "is_deleted": False}, {"_id": 0}).to_list(200)
    status = await _formateur_dossier_status(u, u.get("convention_signed_at"))
    next_stage = None
    if status["convention_required"] and not status["convention_signed"]:
        next_stage = await _next_upcoming_stage_for_animateur(user["id"])
    return {
        **status, "documents_details": docs, "document_types": _required_doc_types(u),
        "convention_pdf_available": bool(u.get("convention_pdf_path")), "next_upcoming_stage": next_stage,
    }


# ---- Conventions annuelles (2026-12-02) ----------------------------------

from pydantic import BaseModel as _BM  # noqa: E402
from typing import Dict as _Dict, Optional as _Opt  # noqa: E402


class ConventionInfosIn(_BM):
    infos: _Dict[str, _Opt[str]] = {}
    horaires: _Dict[str, _Opt[str]] = {}
    # Somme convenue au préalable avec la direction (€ HT, stage de 2 jours).
    tarif_ht: _Opt[float] = None


class ConventionTarifIn(_BM):
    convention_tarif_ht: _Opt[float] = None


def _pdf(data: bytes, nom: str) -> Response:
    return Response(content=data, media_type="application/pdf",
                    headers={"Content-Disposition": f'inline; filename="{nom}"'})


async def _permis_user(uid: str) -> dict:
    u = await db.users.find_one({"id": uid}, {"_id": 0, "password_hash": 0})
    if not u:
        raise HTTPException(status_code=404, detail="Formateur introuvable")
    if not formateur_is_permis(u):
        raise HTTPException(status_code=400, detail="La convention ne concerne que les stages de récupération de points")
    return u


@router.get("/me/conventions")
async def my_conventions(user: dict = Depends(require_role("animateur"))):
    from services.convention_annuelle import etat
    return await etat(await _permis_user(user["id"]))


@router.put("/me/conventions/infos")
async def save_my_convention_infos(payload: ConventionInfosIn, user: dict = Depends(require_role("animateur"))):
    """Partie du formateur (modifiable par lui) + horaires de chaque lieu."""
    from services.convention_annuelle import INFOS_CHAMPS, etat
    u = await _permis_user(user["id"])
    infos = {**(u.get("convention_infos") or {})}
    for k, v in payload.infos.items():
        if k in INFOS_CHAMPS:
            v = (v or "").strip()
            if k == "civilite" and v not in ("", "M.", "Mme"):
                raise HTTPException(status_code=400, detail="Civilité : M. ou Mme")
            if k == "qualite" and v not in ("", "BAFM", "Psychologue"):
                raise HTTPException(status_code=400, detail="Qualité : BAFM ou Psychologue")
            infos[k] = v.upper() if k == "nom" else v
    horaires = {**(u.get("convention_horaires") or {})}
    for k, v in payload.horaires.items():
        if (v or "").strip():
            horaires[k] = v.strip()[:120]
    maj = {"convention_infos": infos, "convention_horaires": horaires, "updated_at": now_iso()}
    if payload.tarif_ht is not None:
        if not 0 < payload.tarif_ht <= 10000:
            raise HTTPException(status_code=400, detail="Tarif invalide")
        maj["convention_tarif_ht"] = round(payload.tarif_ht, 2)
    await db.users.update_one({"id": u["id"]}, {"$set": maj})
    return await etat({**u, **maj})


@router.get("/me/conventions/{annee}/apercu")
async def preview_my_annual_convention(annee: int, user: dict = Depends(require_role("animateur"))):
    from datetime import date as _date
    from services.convention_annuelle import build_pdf, horaires_formateur, infos_formateur, lieu_key, sessions_par_annee
    u = await _permis_user(user["id"])
    sessions = (await sessions_par_annee(u["id"], annee)).get(annee, [])
    keys = list(dict.fromkeys(lieu_key(s) for s in sessions))
    pdf = await build_pdf(u, annee, infos_formateur(u), horaires_formateur(u, keys, sessions), _date.today().isoformat(), None)
    return _pdf(pdf, f"convention_{annee}_apercu.pdf")


@router.post("/me/conventions/{annee}/valider")
async def validate_my_annual_convention(annee: int, payload: ConventionSignIn, user: dict = Depends(require_role("animateur"))):
    """Bouton « Valider et recevoir ma convention » : génère, archive et
    envoie le PDF signé au formateur ; visible ensuite dans son dossier."""
    import base64 as _b64
    from services.convention_annuelle import data_url_bytes, etat, valider
    from services.email_template import render_branded_email
    u = await _permis_user(user["id"])
    try:
        doc = await valider(u, annee, data_url_bytes(payload.signature_data_url))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    envoye = False
    if u.get("email"):
        log = await send_email(
            u["email"], f"Votre convention de prestation de services {annee} — TDL Formation",
            render_branded_email(
                f"Bonjour {u.get('prenom') or u.get('name') or ''},\n\n"
                f"Merci d'avoir validé votre convention de prestation de services {annee}. Vous la trouverez en pièce "
                "jointe, avec l'annexe de vos dates et lieux de stages et l'annexe tarification.\n\n"
                "Elle est aussi disponible à tout moment dans votre espace formateur (« Mon dossier »). Si une date "
                "est ajoutée ou retirée, l'annexe y est mise à jour automatiquement.\n\nL'équipe TDL Formation"),
            attachment={"filename": f"convention_tdl_{annee}.pdf", "content_b64": _b64.b64encode(doc["pdf_bytes"]).decode()},
            extra={"formateur_convention_annee": annee, "formateur_id": u["id"]},
        )
        envoye = log.get("status") in ("sent", "mocked")
    await queue_recap_event(None, f"✅ Convention {annee} validée — {u.get('name', '')}", "/admin/formateurs", FORMATEUR_NOTIFY_ROLES)
    agents = await db.users.find({"active": True, "role": {"$in": FORMATEUR_NOTIFY_ROLES}}, {"_id": 0, "id": 1}).to_list(100)
    if agents:
        await send_push_to_users([a["id"] for a in agents], f"Convention {annee} validée", u.get("name", ""), "/admin/formateurs")
    return {**await etat(u), "email_envoye": envoye}


@router.get("/me/conventions/{annee}/pdf")
async def download_my_annual_convention(annee: int, user: dict = Depends(require_role("animateur"))):
    return await _convention_pdf(user["id"], annee)


async def _convention_pdf(uid: str, annee: int) -> Response:
    c = await db.formateur_conventions.find_one({"user_id": uid, "annee": annee}, {"_id": 0})
    if not c or not c.get("pdf_path"):
        raise HTTPException(status_code=404, detail=f"Convention {annee} pas encore validée")
    data, _ = await get_object(c["pdf_path"])
    return _pdf(data, f"convention_{annee}_{(c.get('user_name') or 'formateur').replace(' ', '_')}.pdf")


@router.get("/employees/{uid}/conventions")
async def formateur_conventions(uid: str, user: dict = Depends(require_role("admin", "agent_admin", "responsable_admission"))):
    from services.convention_annuelle import etat, TARIF_DEFAUT_HT
    u = await _permis_user(uid)
    s = await db.settings.find_one({"id": "global"}, {"_id": 0, "convention_tarif_stage_ht": 1}) or {}
    return {**await etat(u), "tarif_ht": u.get("convention_tarif_ht"),
            "tarif_defaut_ht": s.get("convention_tarif_stage_ht") or TARIF_DEFAUT_HT,
            "ancienne_convention": bool(u.get("convention_pdf_path"))}


@router.get("/employees/{uid}/conventions/{annee}/pdf")
async def formateur_convention_pdf(uid: str, annee: int, user: dict = Depends(require_role("admin", "agent_admin", "responsable_admission"))):
    return await _convention_pdf(uid, annee)


@router.get("/employees/{uid}/convention-ancienne/pdf")
async def formateur_old_convention_pdf(uid: str, user: dict = Depends(require_role("admin", "agent_admin", "responsable_admission"))):
    u = await db.users.find_one({"id": uid}, {"_id": 0, "convention_pdf_path": 1})
    if not u or not u.get("convention_pdf_path"):
        raise HTTPException(status_code=404, detail="Pas d'ancienne convention")
    data, _ = await get_object(u["convention_pdf_path"])
    return _pdf(data, "convention_ancien_modele.pdf")


@router.put("/employees/{uid}/convention-tarif")
async def set_convention_tarif(uid: str, payload: ConventionTarifIn, user: dict = Depends(require_role("admin"))):
    """Correction par un admin du tarif saisi par le formateur (somme
    convenue avec la direction). S'applique aux conventions validées
    ensuite ; celles déjà signées gardent leur tarif."""
    await _permis_user(uid)
    await db.users.update_one({"id": uid}, {"$set": {"convention_tarif_ht": payload.convention_tarif_ht or None}})
    return {"ok": True}


@router.get("/me/convention/preview")
async def preview_my_convention(user: dict = Depends(require_role("animateur"))):
    """Convention non signée, en lecture seule — permet au formateur de lire
    le document complet (texte d'engagement, annexe des sessions) avant de
    poser sa signature manuscrite via POST /me/convention/sign."""
    u = await db.users.find_one({"id": user["id"]}, {"_id": 0})
    if not formateur_is_permis(u):
        raise HTTPException(status_code=400, detail="La convention ne concerne que les stages de récupération de points")
    pdf_bytes = await generate_preview_pdf(u)
    return Response(content=pdf_bytes, media_type="application/pdf")


@router.post("/me/convention/sign")
async def sign_my_convention(payload: ConventionSignIn, user: dict = Depends(require_role("animateur"))):
    """Signe la convention de collaboration (engagement de présence) avec sa
    signature manuscrite — génère le PDF, l'enregistre comme signature par
    défaut de l'utilisateur si il n'en a pas déjà une, et notifie les agents
    (admin/responsable_admission/agent_admin) que le dossier a avancé."""
    if not payload.signature_data_url.startswith("data:image"):
        raise HTTPException(status_code=400, detail="Signature invalide")
    u = await db.users.find_one({"id": user["id"]}, {"_id": 0})
    if not formateur_is_permis(u):
        raise HTTPException(status_code=400, detail="La convention ne concerne que les stages de récupération de points")
    if u.get("convention_signed_at"):
        raise HTTPException(status_code=400, detail="Convention déjà signée")

    import base64 as _b64
    import io as _io
    img_bytes = _b64.b64decode(payload.signature_data_url.split(",", 1)[1])

    if not u.get("signature_path"):
        sig_path = f"{APP_NAME}/signatures/{user['id']}.png"
        result = await put_object(sig_path, img_bytes, "image/png")
        await db.users.update_one({"id": user["id"]}, {"$set": {"signature_path": result["path"], "signature_updated_at": now_iso()}})
    # Copie propre à la convention, pour la remettre à jour à chaque nouvelle
    # date même si le formateur change ou supprime sa signature (2026-12-02).
    conv_sig = await put_object(f"{APP_NAME}/conventions/{user['id']}_signature.png", img_bytes, "image/png")
    await db.users.update_one({"id": user["id"]}, {"$set": {"convention_signature_path": conv_sig["path"]}})

    settings_doc = await db.settings.find_one({"id": "global"}, {"_id": 0}) or {}
    centre = {
        "nom": settings_doc.get("attestation_centre_nom") or "Top Drive Learning (TDL)",
        "adresse": settings_doc.get("attestation_centre_adresse") or "59 avenue Joffre",
        "ville": settings_doc.get("attestation_centre_ville") or "93800 Epinay-sur-seine",
        "siret": settings_doc.get("attestation_centre_siret") or "90096880100010",
        "directeur_nom": settings_doc.get("attestation_directeur_nom") or "",
    }
    cachet_data_url = None
    if settings_doc.get("attestation_cachet_path"):
        try:
            data, ct = await get_object(settings_doc["attestation_cachet_path"])
            cachet_data_url = f"data:{ct or 'image/png'};base64,{_b64.b64encode(data).decode('ascii')}"
        except Exception:
            cachet_data_url = None

    sessions = await upcoming_permis_sessions_for(user["id"])
    pdf_bytes = generate_formateur_convention_pdf(u, payload.signature_data_url, centre, cachet_data_url, sessions)
    path = f"{APP_NAME}/conventions/{user['id']}.pdf"
    result = await put_object(path, pdf_bytes, "application/pdf")
    signed_at = now_iso()
    await db.users.update_one(
        {"id": user["id"]}, {"$set": {"convention_pdf_path": result["path"], "convention_signed_at": signed_at, "updated_at": signed_at}}
    )

    status = await _formateur_dossier_status(u, signed_at)
    agents = await db.users.find(
        {"active": True, "role": {"$in": FORMATEUR_NOTIFY_ROLES}}, {"_id": 0, "id": 1, "email": 1, "name": 1}
    ).to_list(100)
    label = f"✅ Convention signée — {u.get('name', '')}" + ("" if status["dossier_complete"] else " (dossier encore incomplet)")
    await queue_recap_event(None, label, "/admin/formateurs", FORMATEUR_NOTIFY_ROLES)
    if agents:
        await send_push_to_users([a["id"] for a in agents], "Convention formateur signée", u.get("name", ""), "/admin/formateurs")

    return {"ok": True, **status}


@router.get("/me/convention/download")
async def download_my_convention(user: dict = Depends(require_role("animateur"))):
    u = await db.users.find_one({"id": user["id"]}, {"_id": 0, "convention_pdf_path": 1})
    if not u or not u.get("convention_pdf_path"):
        raise HTTPException(status_code=404, detail="Convention pas encore signée")
    data, ct = await get_object(u["convention_pdf_path"])
    return Response(content=data, media_type=ct or "application/pdf")


@router.get("/employees/activity")
async def employees_activity(user: dict = Depends(require_role("admin"))):
    """Productivité par employé : nombre de leads traités (contactés par lui),
    résultats (intéressé/pas intéressé), demandes de rappel traitées, et charge
    actuelle (leads en attente dans ses catégories assignées). Repose sur
    `last_contacted_by` (leads) et `handled_by` (demandes de rappel), renseignés
    à chaque relance/mise à jour manuelle — les leads traités avant l'ajout de
    ce suivi n'apparaissent pas rétroactivement."""
    staff = await db.users.find(
        {"role": {"$in": list(VALID_STAFF_ROLES)}},
        {"_id": 0, "id": 1, "name": 1, "email": 1, "role": 1, "assigned_categories": 1, "assigned_centers": 1,
         "assigned_training_assignments": 1, "active": 1, "account_status": 1,
         "manual_dossier_adjustment": 1, "manual_dossier_adjustment_note": 1},
    ).to_list(500)

    today = aujourd_hui_iso()
    sessions_today = await db.user_sessions.find({"date": today}, {"_id": 0}).to_list(500)
    sessions_by_user = {s["user_id"]: s for s in sessions_today}
    # Dernière connexion tous jours confondus (2026-11-12) : avant, seule la
    # journée en cours comptait, et un formateur connecté la veille
    # apparaissait « Jamais connecté ».
    since = (datetime.now(timezone.utc) - timedelta(days=365)).strftime("%Y-%m-%d")
    last_seen_by_user: dict = {}
    for sess in await db.user_sessions.find({"date": {"$gte": since}}, {"_id": 0, "user_id": 1, "last_seen": 1}).to_list(50000):
        ls = sess.get("last_seen") or ""
        if ls > last_seen_by_user.get(sess.get("user_id"), ""):
            last_seen_by_user[sess["user_id"]] = ls

    result = []
    for s in staff:
        uid = s["id"]
        leads_contacted = await db.leads.count_documents({"last_contacted_by": uid})
        leads_interesse = await db.leads.count_documents({"last_contacted_by": uid, "status": "interesse"})
        leads_pas_interesse = await db.leads.count_documents({"last_contacted_by": uid, "status": "pas_interesse"})
        # Prospects Meta (db.meta_lead_imports) — collection séparée de
        # Prospects/Cosmosia (db.leads), jamais comptée ci-dessus sinon : un
        # agent qui ne traite que des leads Meta ressortait à 0 contact alors
        # qu'il travaille activement (qualified_by posé dans
        # routers/meta_lead_import.py à chaque changement de qualification).
        meta_leads_qualified = await db.meta_lead_imports.count_documents({"qualified_by": uid})
        meta_leads_inscrits = await db.meta_lead_imports.count_documents({"qualified_by": uid, "qualification": "inscrit"})
        leads_contacted += meta_leads_qualified
        callbacks_handled = await db.callback_requests.count_documents({"handled_by": uid})
        inscriptions_traitees = await db.inscriptions.count_documents({"processed_by": uid})
        calls_today = await db.commercial_calls.count_documents({"agent_id": uid, "at": plage_jours(today, today)})
        calls_total = await db.commercial_calls.count_documents({"agent_id": uid})

        assigned = effective_assigned_categories(s)
        pending_workload = None
        if assigned:
            pending_workload = await db.leads.count_documents({
                "category": {"$in": assigned},
                "contacted": {"$ne": True},
            })

        adjustment = s.get("manual_dossier_adjustment") or 0
        # "Dossiers traités" = dossiers/inscriptions qui changent réellement
        # d'état de traitement (inscriptions_traitees + rappels traités +
        # ajustement manuel) — exclut volontairement leads_contacted, qui est
        # un simple compteur d'appels/contacts et était avant compté deux fois
        # (une fois ici, une fois affiché séparément comme "Leads contactés"),
        # ce qui gonflait artificiellement ce total.
        total_dossiers = inscriptions_traitees + callbacks_handled + adjustment

        # Temps de travail = temps d'interaction réelle (clics/frappe, voir
        # ping_interaction dans services/activity.py), PAS le temps de
        # connexion brut (last_seen - first_seen) qui comptait aussi du
        # polling en arrière-plan sans présence réelle devant l'écran.
        sess = sessions_by_user.get(uid)
        connection_minutes_today = round((sess.get("active_seconds") or 0) / 60) if sess else 0

        result.append({
            **s,
            "leads_contacted": leads_contacted,
            "leads_interesse": leads_interesse,
            "leads_pas_interesse": leads_pas_interesse,
            "leads_meta_inscrits": meta_leads_inscrits,
            "callbacks_handled": callbacks_handled,
            "inscriptions_traitees": inscriptions_traitees,
            "calls_today": calls_today,
            "calls_total": calls_total,
            "manual_dossier_adjustment": adjustment,
            "total_dossiers_traites": total_dossiers,
            "pending_workload": pending_workload,
            "connection_minutes_today": connection_minutes_today,
            "last_seen": last_seen_by_user.get(uid) or (sess.get("last_seen") if sess else None),
            "first_seen": sess.get("first_seen") if sess else None,
        })

    result.sort(key=lambda x: x["total_dossiers_traites"], reverse=True)
    return result


@router.get("/employees/activity-timeseries")
async def employees_activity_timeseries(days: int = 7, user: dict = Depends(require_role("admin", *ROLES_TEAM_MGMT))):
    """Temps de travail réel cumulé de toute l'équipe, par jour, sur les N
    derniers jours — alimente le graphique d'activité de la page Activité.
    Basé sur active_seconds (temps d'interaction réelle, voir
    services/activity.py::ping_interaction), pas le temps de connexion brut."""
    days = min(max(days, 1), 31)
    today = aujourd_hui()
    date_keys = [(today - timedelta(days=i)).strftime("%Y-%m-%d") for i in range(days - 1, -1, -1)]
    sessions = await db.user_sessions.find(
        {"date": {"$in": date_keys}}, {"_id": 0, "date": 1, "active_seconds": 1}
    ).to_list(5000)
    minutes_by_date = {k: 0 for k in date_keys}
    for s in sessions:
        minutes_by_date[s["date"]] += round((s.get("active_seconds") or 0) / 60)
    return [{"date": k, "minutes": minutes_by_date[k]} for k in date_keys]


@router.get("/employees/activity-by-day")
async def employees_activity_by_day(days: int = 14, user: dict = Depends(require_role("admin", *ROLES_TEAM_MGMT, "responsable_admission"))):
    """Temps de travail réel PAR employé ET par jour — contrairement à
    GET /employees/activity (total global uniquement) et à
    GET /employees/activity-timeseries (total de toute l'équipe par jour),
    celui-ci croise les deux pour afficher le détail jour par jour de chaque
    employé (section "Statistiques par jour" de la page Activité)."""
    days = min(max(days, 1), 31)
    today = aujourd_hui()
    date_keys = [(today - timedelta(days=i)).strftime("%Y-%m-%d") for i in range(days - 1, -1, -1)]
    staff = await db.users.find(
        {"role": {"$in": list(VALID_STAFF_ROLES)}}, {"_id": 0, "id": 1, "name": 1, "role": 1}
    ).to_list(500)
    sessions = await db.user_sessions.find(
        {"date": {"$in": date_keys}}, {"_id": 0, "user_id": 1, "date": 1, "active_seconds": 1}
    ).to_list(5000)
    minutes_by_user_date = {}
    for s in sessions:
        minutes_by_user_date[(s["user_id"], s["date"])] = round((s.get("active_seconds") or 0) / 60)

    employees = []
    for s in staff:
        days_data = [{"date": d, "minutes": minutes_by_user_date.get((s["id"], d), 0)} for d in date_keys]
        total = sum(d["minutes"] for d in days_data)
        employees.append({"id": s["id"], "name": s.get("name", ""), "role": s.get("role"), "days": days_data, "total_minutes": total})
    employees.sort(key=lambda x: -x["total_minutes"])
    return {"date_keys": date_keys, "employees": employees}


@router.get("/employees/activity-log")
async def employees_activity_log(
    user_id: str = None, action: str = None, date_from: str = None, date_to: str = None,
    page: int = 1, page_size: int = 50, famille: str = None, q: str = None,
    user: dict = Depends(require_role("admin", *ROLES_TEAM_MGMT, "responsable_admission")),
):
    """Journal chronologique réel ("qui a fait quoi, quand") — distinct des
    compteurs agrégés de GET /employees/activity. Alimenté par
    services.activity.log_action, appelé aux points de mutation clés (lead
    contacté, appel loggé, dossier traité, rappel traité)."""
    page = max(page, 1)
    page_size = min(max(page_size, 1), 200)
    query = {}
    if user_id:
        query["user_id"] = user_id
    if action:
        # Plusieurs actions séparées par des virgules (filtre « Notes »,
        # « Inscriptions »... de la page d'activité d'un employé).
        actions = [a.strip() for a in action.split(",") if a.strip()]
        query["action"] = actions[0] if len(actions) == 1 else {"$in": actions}
    elif famille == "caces":
        # Journal CACES de la page Activité (anti-fraude, 2026-12-23) : toutes
        # les manipulations CACES de toute l'équipe, formateurs compris.
        query["action"] = {"$regex": "^(caces_|emargement_reouverture|inscription_identite_corrigee)"}
    if q and q.strip():
        query["meta.name"] = {"$regex": re.escape(q.strip()), "$options": "i"}
    if date_from or date_to:
        # Journées de Paris (2026-12-09), pas de minuit à minuit UTC.
        query["at"] = plage_jours(date_from, date_to)
    total = await db.activity_log.count_documents(query)
    items = await db.activity_log.find(query, {"_id": 0}).sort("at", -1) \
        .skip((page - 1) * page_size).limit(page_size).to_list(page_size)
    await enrichir_journal(items)
    return {"items": items, "total": total, "page": page, "page_size": page_size,
            "pages": max((total + page_size - 1) // page_size, 1)}


async def enrichir_journal(items: list) -> None:
    """Notes de la fiche et lien vers la page concernée pour chaque entrée
    du journal (utilisé aussi par le compte rendu PDF, 2026-12-08)."""
    # Les notes saisies par l'équipe vivent sur la fiche (lead/inscription/
    # dossier/demande de rappel), pas dans le journal d'activité lui-même —
    # on les rapatrie ici pour que la page "bilan détaillé" montre vraiment
    # ce qui a été écrit au moment de l'action, sans avoir à rouvrir chaque
    # fiche une par une (voir page Activité > bilan employé). Un seul aller-
    # retour par collection cible plutôt qu'une requête par entrée.
    ids_by_type: dict = {}
    for i in items:
        if i.get("target_type") and i.get("target_id"):
            ids_by_type.setdefault(i["target_type"], set()).add(i["target_id"])

    notes_by_key = {}
    links_by_key = {}
    collection_by_type = {
        "lead": ("leads", "/admin/leads"),
        "inscription": ("inscriptions", "/admin/inscriptions"),
        "callback_request": ("callback_requests", "/admin/rappels"),
        "meta_lead": ("meta_lead_imports", "/admin/marketing"),
    }
    for target_type, ids in ids_by_type.items():
        coll_name, link_base = collection_by_type.get(target_type, (None, None))
        if not coll_name:
            continue
        docs = await db[coll_name].find(
            {"id": {"$in": list(ids)}}, {"_id": 0, "id": 1, "notes": 1, "student_email": 1, "email": 1, "name": 1, "student_name": 1}
        ).to_list(len(ids))
        for d in docs:
            key = (target_type, d["id"])
            notes_by_key[key] = d.get("notes")
            # Redirection : la page cible n'a pas de route de détail par id,
            # on pré-remplit sa barre de recherche (email/nom) via le state
            # de navigation — voir EmployeeAudit.jsx côté frontend.
            links_by_key[key] = {"path": link_base, "query": d.get("student_email") or d.get("email") or d.get("name") or d.get("student_name")}

    for i in items:
        key = (i.get("target_type"), i.get("target_id"))
        if key in notes_by_key:
            i["target_notes"] = notes_by_key[key]
            i["target_link"] = links_by_key[key]


# ---- Compte rendu d'une personne sur une période (2026-12-08) : liste des
# inscriptions traitées sur la période et export PDF pour faire suivre.
ROLES_COMPTE_RENDU = ("admin", *ROLES_TEAM_MGMT, "responsable_admission")


@router.get("/employees/{uid}/inscriptions-periode")
async def employee_inscriptions_periode(uid: str, date_from: str, date_to: str,
                                        user: dict = Depends(require_role(*ROLES_COMPTE_RENDU))):
    """Inscriptions créées ou traitées par la personne entre deux dates
    (journal d'activité), avec ce qu'elle y a fait."""
    from services.compte_rendu_employe import inscriptions_periode
    return {"items": await inscriptions_periode(uid, date_from, date_to)}


@router.get("/employees/{uid}/compte-rendu.pdf")
async def employee_compte_rendu_pdf(uid: str, date_from: str, date_to: str, action: str = None,
                                    user: dict = Depends(require_role(*ROLES_COMPTE_RENDU))):
    """Compte rendu d'activité en PDF, à faire suivre (2026-12-08)."""
    from services.compte_rendu_employe import donnees, generer_pdf
    data = await donnees(uid, date_from, date_to, action)
    if not data["employee"]:
        raise HTTPException(status_code=404, detail="Employé introuvable")
    pdf = generer_pdf(data, edite_par=user.get("name", ""))
    nom = "".join(c if c.isalnum() else "-" for c in data["employee"].get("name", "employe")).strip("-").lower()
    return Response(content=pdf, media_type="application/pdf", headers={
        "Content-Disposition": f'attachment; filename="compte-rendu-{nom}-{date_from}_{date_to}.pdf"'})


@router.get("/employees/connection-stats")
async def employees_connection_stats(date: str = None, user: dict = Depends(require_role("admin", *ROLES_TEAM_MGMT))):
    """Temps de connexion estimé par employé pour un jour donné (aujourd'hui
    par défaut) — voir services.activity.ping_session pour la méthode de calcul."""
    day = date or aujourd_hui_iso()
    sessions = await db.user_sessions.find({"date": day}, {"_id": 0}).to_list(500)
    users = await db.users.find(
        {"id": {"$in": [s["user_id"] for s in sessions]}}, {"_id": 0, "id": 1, "name": 1, "role": 1}
    ).to_list(500)
    names = {u["id"]: u for u in users}
    result = []
    for s in sessions:
        minutes = 0
        try:
            fs = datetime.fromisoformat(s["first_seen"].replace("Z", "+00:00"))
            ls = datetime.fromisoformat(s["last_seen"].replace("Z", "+00:00"))
            minutes = max(0, round((ls - fs).total_seconds() / 60))
        except Exception:
            pass
        u = names.get(s["user_id"], {})
        result.append({
            "user_id": s["user_id"], "name": u.get("name", ""), "role": u.get("role", ""),
            "first_seen": s.get("first_seen"), "last_seen": s.get("last_seen"),
            "connection_minutes": minutes, "ping_count": s.get("ping_count", 0),
        })
    result.sort(key=lambda r: r["connection_minutes"], reverse=True)
    return {"date": day, "items": result}


@router.get("/employees/my-stats")
async def my_stats(user: dict = Depends(require_role(*ROLES_ALL_STAFF))):
    """Stats personnelles de l'employé connecté, pour la page d'accueil :
    dossiers traités (compteurs cumulés), charge en attente, appels du jour,
    temps de connexion du jour."""
    uid = user["id"]
    today = aujourd_hui_iso()
    leads_contacted = await db.leads.count_documents({"last_contacted_by": uid})
    inscriptions_traitees = await db.inscriptions.count_documents({"processed_by": uid})
    callbacks_handled = await db.callback_requests.count_documents({"handled_by": uid})
    calls_today = await db.commercial_calls.count_documents({"agent_id": uid, "at": plage_jours(today, today)})

    assigned = effective_assigned_categories(user)
    pending_workload = None
    if assigned:
        pending_workload = await db.leads.count_documents({"category": {"$in": assigned}, "contacted": {"$ne": True}})

    sess = await db.user_sessions.find_one({"user_id": uid, "date": today}, {"_id": 0})
    connection_minutes_today = 0
    if sess and sess.get("first_seen") and sess.get("last_seen"):
        try:
            fs = datetime.fromisoformat(sess["first_seen"].replace("Z", "+00:00"))
            ls = datetime.fromisoformat(sess["last_seen"].replace("Z", "+00:00"))
            connection_minutes_today = max(0, round((ls - fs).total_seconds() / 60))
        except Exception:
            pass

    recent = await db.activity_log.find({"user_id": uid}, {"_id": 0}).sort("at", -1).limit(10).to_list(10)

    return {
        "leads_contacted": leads_contacted, "inscriptions_traitees": inscriptions_traitees,
        "callbacks_handled": callbacks_handled, "calls_today": calls_today,
        "pending_workload": pending_workload, "connection_minutes_today": connection_minutes_today,
        "first_seen": sess.get("first_seen") if sess else None, "last_seen": sess.get("last_seen") if sess else None,
        "recent_activity": recent,
    }


@router.put("/employees/{uid}/dossier-adjustment")
async def set_dossier_adjustment(uid: str, payload: DossierAdjustmentIn, user: dict = Depends(require_role("admin"))):
    """Ajustement manuel (positif ou négatif) ajouté au total de dossiers
    traités d'un employé — sert à créditer un travail effectué avant la mise
    en place du traçage automatique (`processed_by`), impossible à
    reconstituer avec certitude après coup (voir GET /employees/activity)."""
    u = await db.users.find_one({"id": uid}, {"_id": 0, "id": 1})
    if not u:
        raise HTTPException(status_code=404, detail="Employé introuvable")
    await db.users.update_one({"id": uid}, {"$set": {
        "manual_dossier_adjustment": payload.manual_dossier_adjustment,
        "manual_dossier_adjustment_note": payload.note,
    }})
    from services.staff_notify import check_dossier_milestone
    try:
        await check_dossier_milestone(uid)
    except Exception:
        pass
    return {"ok": True}


@router.get("/staff/{uid}/profile")
async def get_staff_profile(uid: str, user: dict = Depends(require_role("admin", "responsable_admission", "agent_admin"))):
    profile = await _get_or_create_staff_profile(uid)
    docs = await db.documents.find({"id": {"$in": profile.get("documents", [])}, "is_deleted": False}, {"_id": 0}).to_list(200)
    profile["documents_details"] = docs
    profile["user"] = await db.users.find_one({"id": uid}, {"_id": 0, "password_hash": 0})
    return profile


@router.post("/staff/{uid}/documents")
async def upload_staff_document(
    uid: str, file: UploadFile = File(...), doc_type: str = Form("autre"),
    user: dict = Depends(require_role("admin", "responsable_admission", "agent_admin")),
):
    """Équivalent admin de POST /me/profile/documents — permet de répertorier
    les habilitations/diplômes d'un formateur directement depuis la page
    Formateurs du dashboard, sans que l'intéressé n'ait à s'en charger."""
    target = await db.users.find_one({"id": uid}, {"_id": 0, "id": 1})
    if not target:
        raise HTTPException(status_code=404, detail="Utilisateur introuvable")
    profile = await _get_or_create_staff_profile(uid)
    data = await file.read()
    if len(data) > 15 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="Fichier trop volumineux (max 15MB)")
    ext = (file.filename or "bin").rsplit(".", 1)[-1].lower()
    path = f"{APP_NAME}/staff_profiles/{uid}/{uuid.uuid4()}.{ext}"
    result = await put_object(path, data, file.content_type or "application/octet-stream")
    doc = {
        "id": str(uuid.uuid4()), "storage_path": result["path"], "original_filename": file.filename,
        "content_type": file.content_type, "size": result["size"], "doc_type": doc_type,
        "verification_status": "pending", "uploaded_by": user["id"], "created_at": now_iso(), "is_deleted": False
    }
    await db.documents.insert_one(doc)
    await db.staff_profiles.update_one(
        {"user_id": uid},
        {"$push": {"documents": doc["id"]}, "$set": {"updated_at": now_iso()}}
    )
    doc.pop("_id", None)
    return doc


@router.delete("/staff/{uid}/documents/{doc_id}")
async def delete_staff_document(uid: str, doc_id: str, user: dict = Depends(require_role("admin", "responsable_admission", "agent_admin"))):
    await db.documents.update_one({"id": doc_id}, {"$set": {"is_deleted": True, "deleted_at": now_iso()}})
    await db.staff_profiles.update_one({"user_id": uid}, {"$pull": {"documents": doc_id}, "$set": {"updated_at": now_iso()}})
    return {"ok": True}

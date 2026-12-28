import io
import re
import uuid
import zipfile
from datetime import datetime
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response

from core.database import db
from core.security import get_current_user, require_role
from core.storage import get_object
from core.utils import now_iso, format_date_long_fr
from core.caces_access import admin_caces_sur, caces_formation_ids, est_admin_caces
from core.config import ROLES_ALL_STAFF, ROLES_SESSIONS_CONTROL, ROLES_SESSIONS_DELETE, ROLES_FORMATEURS_EDIT, PUBLIC_FRONTEND_URL
from core.placement_rules import formateur_categories, place_for, places_of_category
from core.stage_hours import DEFAULT_HOURS, default_hours
from core.session_access import access_status, paris_now
from models.stage import GenerationRecupIn, StageAccessIn, StageFormateursIn, StageIn, StageUpdate
from models.caces import CACES_MAX_CANDIDATS
from services.activity import log_action
from services.email import send_email
from services.email_template import render_staff_notification
from services.push import send_push_to_user, send_push_to_users
from services.convention import regenerate_convention_pdf
from services import session_bilan as bilan

# Alerte « Session complète » : agents et admins seulement. Les formateurs
# n'ont aucune inscription à gérer, l'alerte leur était inutile (demande du
# 2026-11-16).
from services.staff_notify import ROLES_SESSION_FILL_NOTIF as ROLES_SESSION_COMPLETE_NOTIF  # noqa: E402

async def mail_equipe(cle, to, subject, html, **kw):
    """Email à l'équipe, sauf si ce type est coupé dans Paramètres → Email
    (core/emails_equipe.py) ; passe par le db/send_email de ce module."""
    from core.emails_equipe import mail_equipe as _mail
    return await _mail(cle, to, subject, html, base=db, envoi=send_email, **kw)


router = APIRouter(prefix="/stages", tags=["stages"])

_SAFE_NAME_RE = re.compile(r'[\\/:*?"<>|]')


def _stage_animateur_ids(stage: dict) -> list:
    """Un stage peut avoir plusieurs formateurs (animateur_ids) ; l'ancien
    champ animateur_id (1 seul) reste lu pour compatibilité avec les stages
    créés avant ce changement."""
    ids = list(stage.get("animateur_ids") or [])
    if stage.get("animateur_id") and stage["animateur_id"] not in ids:
        ids.append(stage["animateur_id"])
    return ids


def _stage_days(stage: dict) -> list:
    try:
        from datetime import date as _date
        d1 = datetime.fromisoformat(stage["date_debut"][:10]).date()
        d2 = datetime.fromisoformat(stage["date_fin"][:10]).date()
        days, cur = [], d1
        while cur <= d2:
            days.append(cur.isoformat())
            cur = cur.fromordinal(cur.toordinal() + 1)
        return days
    except Exception:
        return [stage.get("date_debut", "")]


@router.get("/public/available")
async def list_public_available_stages(formation_id: str):
    """Sessions à venir avec places restantes, pour l'étape « choisir une
    session » de l'inscription publique (voir PublicInscription.jsx) —
    endpoint public (page d'inscription non authentifiée), ne renvoie que le
    strict nécessaire (pas d'infos internes comme les notes ou l'animateur)."""
    today = datetime.now().date().isoformat()
    # "complet" est un verrou manuel (voir PUT /stages/{id}) utilisé pour
    # fermer les inscriptions AVANT d'atteindre capacite_max — notamment
    # quand des places sont vendues en parallèle sur une plateforme externe
    # (ex: Groupon pour les stages de récupération de points) et qu'il ne
    # faut jamais dépasser le total réel de places physiques.
    # Jamais les sessions de test (scripts/formateur_test.py) ; limite haute
    # pour couvrir une année entière (121 sessions 2027 de récupération de
    # points importées le 2026-11-10 — l'ancienne limite de 100 coupait l'automne).
    stages = await db.stages.find(
        {"formation_id": formation_id, "date_fin": {"$gte": today}, "statut": {"$nin": ["annule", "complet"]},
         "is_test": {"$ne": True}},
        {"_id": 0},
    ).sort("date_debut", 1).to_list(500)
    result = []
    for s in stages:
        nb_inscrits = await bilan.places_prises(s["id"])  # réglés seulement (2026-12-07)
        remaining = max(0, (s.get("capacite_max") or 0) - nb_inscrits - (s.get("external_reserved") or 0))
        if remaining <= 0:
            continue
        result.append({
            "id": s["id"], "date_debut": s["date_debut"], "date_fin": s["date_fin"],
            "lieu_ville": s.get("lieu_ville", ""), "lieu_adresse": s.get("lieu_adresse", ""),
            "places_restantes": remaining, "creneau": s.get("creneau"),
            "heure_debut": s.get("heure_debut"), "heure_fin": s.get("heure_fin"),
        })
    return result


@router.get("")
async def list_stages(
    formation_id: Optional[str] = None,
    statut: Optional[str] = None,
    animateur_id: Optional[str] = None,
    user: dict = Depends(require_role(*ROLES_ALL_STAFF))
):
    q = {}
    if formation_id: q["formation_id"] = formation_id
    if statut: q["statut"] = statut
    if user["role"] == "animateur":
        q["$or"] = [{"animateur_ids": user["id"]}, {"animateur_id": user["id"]}]
        if est_admin_caces(user):
            # Admin CACES : toutes les sessions CACES en plus des siennes.
            q["$or"].append({"formation_id": {"$in": await caces_formation_ids()}})
    elif animateur_id:
        q["$or"] = [{"animateur_ids": animateur_id}, {"animateur_id": animateur_id}]
    stages = await db.stages.find(q, {"_id": 0}).sort("date_debut", -1).to_list(500)
    # `nb_inscrits` stocké sur le stage n'est jamais mis à jour (aucune écriture
    # ne l'incrémente) — on le recalcule ici à partir des inscriptions
    # réellement affectées (voir PUT /inscriptions/{iid}/stage), seule source
    # de vérité, pour ne jamais afficher un compteur figé à 0.
    # Depuis le 2026-12-07 : nb_inscrits = inscrits RÉGLÉS (Payé / CPF validé),
    # seuls à prendre une place ; les autres sont comptés à part (en attente).
    if stages:
        counts = await db.inscriptions.aggregate([
            {"$match": {"stage_id": {"$in": [s["id"] for s in stages]}, "status": "active"}},
            {"$group": {"_id": {"s": "$stage_id", "p": "$payment_status"}, "n": {"$sum": 1}}},
        ]).to_list(5000)
        regles, attente = {}, {}
        for c in counts:
            cible = regles if c["_id"].get("p") in bilan.STATUTS_REGLES else attente
            cible[c["_id"]["s"]] = cible.get(c["_id"]["s"], 0) + c["n"]
        for s in stages:
            s["nb_inscrits"] = regles.get(s["id"], 0)
            s["nb_en_attente"] = attente.get(s["id"], 0)
            s["places_restantes"] = max(0, (s.get("capacite_max") or 0) - s["nb_inscrits"] - (s.get("external_reserved") or 0))
            s["acces_formateur"] = access_status(s)
        # Catégorie de la formation (CACES…) : l'espace formateur ouvre la
        # fiche de session CACES pour ces sessions (2026-12-14).
        fids = list({s.get("formation_id") for s in stages if s.get("formation_id")})
        cats = {f["id"]: f.get("category") for f in await db.formations.find(
            {"id": {"$in": fids}}, {"_id": 0, "id": 1, "category": 1}).to_list(len(fids) + 1)}
        for s in stages:
            s["category"] = cats.get(s.get("formation_id"))
    return stages


def require_formateur_access(user: dict, stage: dict, session_date: Optional[str] = None) -> None:
    """Un formateur n'agit sur sa session (liste d'émargement, signatures,
    feuille PDF) que lorsqu'elle est ouverte, et seulement pour le jour même —
    voir core/session_access.py. Sans effet pour l'équipe TDL."""
    if user["role"] != "animateur":
        return
    if user["id"] not in _stage_animateur_ids(stage):
        raise HTTPException(status_code=403, detail="Accès refusé")
    status = access_status(stage)
    refus = None
    if not status["ouvert"]:
        refus = f"Session fermée — {status['message']}"
    elif session_date and session_date != status["jour"]:
        refus = "Vous ne pouvez émarger que pour la journée en cours"
    if refus:
        _tracer_refus_formateur(user, stage, refus, session_date)
        raise HTTPException(status_code=403, detail=refus)


def _tracer_refus_formateur(user: dict, stage: dict, refus: str, session_date: Optional[str]) -> None:
    """Trace dans l'activité du formateur chaque refus d'accès à sa session
    (2026-12-28 : Wilfrid disait être « souvent bloqué » sans qu'on puisse
    voir quand ni pourquoi). Sans effet si appelé hors d'une requête."""
    import asyncio
    try:
        asyncio.get_running_loop().create_task(log_action(user, "session_acces_refuse", "stage", stage.get("id"), {
            "formation_titre": stage.get("formation_titre"), "title": stage.get("formation_titre"),
            "jour": session_date, "note": refus, "heure": paris_now().strftime("%H:%M")}))
    except RuntimeError:
        pass


async def verifier_acces_formateur(user: dict, stage: dict, session_date: Optional[str] = None) -> bool:
    """require_formateur_access, sauf pour l'Admin CACES sur une session
    CACES (core/caces_access.py) : il consulte et émarge tous les jours, même
    une session fermée ou passée. Renvoie True si l'accès est libre (équipe
    ou Admin CACES), False pour un formateur limité au jour même."""
    if user["role"] != "animateur" or await admin_caces_sur(user, stage):
        return True
    require_formateur_access(user, stage, session_date)
    return False


def _annee_generation(year: int) -> int:
    today = datetime.now().date()
    if not today.year <= year <= today.year + 2:
        raise HTTPException(status_code=400, detail=f"Année entre {today.year} et {today.year + 2}")
    return year


@router.get("/generation-recup/apercu")
async def apercu_generation_recup(year: int, centre: str, formation_id: str,
                                  user: dict = Depends(require_role("admin", "responsable_admission"))):
    """Dates que créerait la génération (lundi-mardi, vendredi-samedi, jours
    fériés gérés : core/recup_calendar.py), et celles déjà en ligne."""
    from services.recup_generation import plan
    return await plan(_annee_generation(year), centre, formation_id)


@router.post("/generation-recup")
async def generation_recup(payload: GenerationRecupIn, user: dict = Depends(require_role("admin", "responsable_admission"))):
    from services.recup_generation import generate
    result = await generate(_annee_generation(payload.year), payload.centre, payload.formation_id, user)
    await log_action(user, "stages_generes", "stage", None, {
        "annee": payload.year, "centre": result["centre_label"], "crees": result["crees"], "batch": result["generation_batch"]})
    return result


@router.post("/{sid}/acces")
async def set_formateur_access(sid: str, payload: StageAccessIn, user: dict = Depends(get_current_user)):
    """Ouvre ou ferme l'accès des formateurs à la session pour aujourd'hui
    (page Sessions de formation, et fiche de session CACES pour l'Admin
    CACES). Ouvrir n'est possible que le jour même et avant la fermeture
    automatique de 16h45."""
    stage = await db.stages.find_one({"id": sid}, {"_id": 0})
    if not stage:
        raise HTTPException(status_code=404, detail="Stage introuvable")
    if user.get("role") not in ROLES_SESSIONS_CONTROL and not await admin_caces_sur(user, stage):
        raise HTTPException(status_code=403, detail="Accès refusé")
    status = access_status(stage)
    if status["raison"] == "reouverte":
        # Émargement rouvert après coup : « Fermer » met fin à la réouverture.
        if payload.action == "ouvrir":
            raise HTTPException(status_code=400, detail=f"Déjà ouverte — {status['message']}")
        await db.stages.update_one({"id": sid}, {"$set": {
            f"reouvertures.{status['jour']}.jusqu_a": paris_now().isoformat(),
            f"reouvertures.{status['jour']}.fermee_par": user.get("name", ""),
        }})
        await log_action(user, "session_acces_fermer", "stage", sid, {"formation_titre": stage.get("formation_titre"), "jour": status["jour"], "note": "Fin de la réouverture de l'émargement"})
        return access_status(await db.stages.find_one({"id": sid}, {"_id": 0}))
    if status["raison"] in ("pas_le_jour", "terminee", "annulee"):
        raise HTTPException(status_code=400, detail=f"Impossible aujourd'hui — {status['message']}")
    if status["raison"] == "fermee_auto":
        raise HTTPException(status_code=400, detail=f"Déjà fermée automatiquement à {status['fermeture_auto']} — l'émargement reste possible depuis cette page")
    today = status["jour"]
    field = "ouvert" if payload.action == "ouvrir" else "ferme"
    await db.stages.update_one({"id": sid}, {"$set": {
        f"acces.{today}.{field}_at": paris_now().isoformat(),
        f"acces.{today}.{field}_par": user.get("name", ""),
    }})
    await log_action(user, f"session_acces_{payload.action}", "stage", sid, {"formation_titre": stage.get("formation_titre"), "jour": today})
    stage = await db.stages.find_one({"id": sid}, {"_id": 0})
    if payload.action == "ouvrir" and _stage_animateur_ids(stage):
        await send_push_to_users(
            _stage_animateur_ids(stage), "Session ouverte",
            f"{stage.get('formation_titre', '')} — vous pouvez commencer l'émargement", "/espace-animateur",
        )
    return access_status(stage)


async def _formateurs_options(stage: dict) -> dict:
    formation = await db.formations.find_one({"id": stage.get("formation_id")}, {"_id": 0, "category": 1}) or {}
    category = formation.get("category")
    users = await db.users.find(
        # Formateurs seulement (2026-12-28) : les admins et autres employés
        # n'ont rien à faire dans la liste des formateurs d'une session.
        {"role": "animateur", "active": {"$ne": False}},
        {"_id": 0, "id": 1, "name": 1, "titre": 1, "role": 1, "assigned_categories": 1},
    ).sort("name", 1).to_list(500)
    # Sessions qui chevauchent celle-ci : un formateur déjà placé dessus est
    # signalé (pas bloqué, l'équipe garde la main).
    overlapping = await db.stages.find(
        {"id": {"$ne": stage["id"]}, "statut": {"$ne": "annule"},
         "date_debut": {"$lte": stage["date_fin"]}, "date_fin": {"$gte": stage["date_debut"]}},
        {"_id": 0, "id": 1, "date_debut": 1, "formation_titre": 1, "animateur_ids": 1, "animateur_id": 1},
    ).to_list(200)
    busy = {}
    for o in overlapping:
        for aid in _stage_animateur_ids(o):
            busy.setdefault(aid, f"{o.get('formation_titre', '')} du {o['date_debut'][:10]}")
    formateurs = [{
        "id": u["id"], "name": u.get("name", ""), "titre": u.get("titre") or "", "role": u.get("role"),
        "place": place_for(u.get("titre"), category),
        "meme_type": category in formateur_categories(u),
        "deja_place": busy.get(u["id"]),
    } for u in users]
    return {"category": category, "places": list(places_of_category(category)),
            "animateur_ids": _stage_animateur_ids(stage), "formateurs": formateurs}


ROLES_BILAN = ("admin", "employe", "responsable_admission", "agent_admin", "agent_telephonique")


@router.get("/bilan")
async def bilan_sessions(
    date_from: Optional[str] = None, date_to: Optional[str] = None, formation_id: Optional[str] = None,
    ville: Optional[str] = None, creneau: Optional[str] = None, category: Optional[str] = None,
    user: dict = Depends(require_role(*ROLES_BILAN)),
):
    """Bilan de toutes les sessions d'une période (2026-12-07) : par session,
    inscrits réglés / en attente / CMA / places, et totaux."""
    q: dict = {"is_test": {"$ne": True}, "statut": {"$ne": "annule"}}
    if formation_id:
        q["formation_id"] = formation_id
    if date_from or date_to:
        q["date_debut"] = {**({"$gte": date_from} if date_from else {}), **({"$lte": date_to} if date_to else {})}
    stages = await db.stages.find(q, {"_id": 0, "modules": 0}).sort("date_debut", 1).to_list(3000)
    if category:
        ids = {f["id"] for f in await db.formations.find({"category": category}, {"_id": 0, "id": 1}).to_list(500)}
        stages = [s for s in stages if s.get("formation_id") in ids]
    if ville:
        v = bilan._sans_accents(ville)
        stages = [s for s in stages if v in bilan._sans_accents(s.get("lieu_ville"))]
    if creneau:
        stages = [s for s in stages if _creneau_de(s) == creneau.upper()]
    par_session = await bilan.inscriptions_des_sessions([s["id"] for s in stages])
    lignes = []
    for s in stages:
        k = bilan.avec_places(s, bilan.compter(par_session.get(s["id"], [])))
        lignes.append({
            "id": s["id"], "formation_id": s.get("formation_id"), "formation_titre": s.get("formation_titre"),
            "date_debut": s.get("date_debut"), "date_fin": s.get("date_fin"), "lieu_ville": s.get("lieu_ville"),
            "creneau": _creneau_de(s), "statut": s.get("statut"), **k,
        })
    cles = ("total", "confirmes", "en_attente", "cpf_attente", "besoin_cma", "cma_ok", "cma_a_regulariser", "prets",
            "encaisse", "a_encaisser", "capacite", "reserve_ailleurs", "places_restantes", "surreservation")
    totaux = {c: sum(lg[c] for lg in lignes) for c in cles}
    totaux["sessions"] = len(lignes)
    totaux["remplissage"] = round(100 * (totaux["confirmes"] + totaux["reserve_ailleurs"]) / totaux["capacite"]) if totaux["capacite"] else 0
    return {"sessions": lignes, "totaux": totaux}


def _creneau_de(s: dict) -> str:
    c = (s.get("creneau") or "").upper()
    if c in ("JOUR", "SOIR"):
        return c
    return "SOIR" if (s.get("heure_debut") or "") >= "17" else "JOUR"


@router.get("/{sid}/bilan")
async def bilan_session(sid: str, user: dict = Depends(require_role(*ROLES_BILAN))):
    """Compte rendu d'une session : KPI + liste détaillée des inscrits
    (réglés / en attente, CMA, dossier, traité par)."""
    stage = await db.stages.find_one({"id": sid}, {"_id": 0})
    if not stage:
        raise HTTPException(status_code=404, detail="Session introuvable")
    inscrits = (await bilan.inscriptions_des_sessions([sid])).get(sid, [])
    from services.reservations_non_payees import reservation_non_payee
    resas = await db.inscriptions.find({"stage_choisi_id": sid, "status": "active"}, bilan.CHAMPS_INSCRIT).to_list(500)
    resas = [r for r in resas if reservation_non_payee(r)]
    tous = inscrits + resas
    ids = [i["id"] for i in tous]
    dossiers = {d["inscription_id"]: d for d in await db.dossiers.find(
        {"inscription_id": {"$in": ids}}, {"_id": 0, "id": 1, "inscription_id": 1, "status": 1}).to_list(len(ids) + 1)} if ids else {}
    staff_ids = list({i["processed_by"] for i in tous if i.get("processed_by")})
    staff = {u["id"]: u.get("name") for u in await db.users.find(
        {"id": {"$in": staff_ids}}, {"_id": 0, "id": 1, "name": 1}).to_list(len(staff_ids) + 1)} if staff_ids else {}
    resa_ids = {r["id"] for r in resas}
    for i in tous:
        d = dossiers.get(i["id"])
        i["dossier_id"], i["dossier_status"] = (d["id"], d["status"]) if d else (None, None)
        i["processed_by_name"] = staff.get(i.get("processed_by"))
        i["reservation_non_payee"] = i["id"] in resa_ids
        i["place_prise"] = bilan.place_prise(i) and not i["reservation_non_payee"]
        i["besoin_cma"] = bilan.besoin_cma(i.get("category"))
        i["cma_etat"] = bilan.cma_etat(i.get("cma")) if i["besoin_cma"] else None
        i["pret"] = bilan.pret(i) and not i["reservation_non_payee"]
    kpi = bilan.avec_places(stage, bilan.compter(inscrits))
    kpi["reservations_non_payees"] = len(resas)
    tous.sort(key=lambda i: (not i["place_prise"], (i.get("student_name") or "").lower()))
    return {"stage": {**stage, "creneau": _creneau_de(stage)}, "kpi": kpi, "inscrits": tous}


@router.get("/{sid}/formateurs")
async def get_stage_formateurs(sid: str, user: dict = Depends(require_role(*ROLES_FORMATEURS_EDIT))):
    """Formateurs assignables à la session, avec leur place (BAFM, PSY...) et
    un signalement s'ils sont déjà placés sur une session aux mêmes dates."""
    stage = await db.stages.find_one({"id": sid}, {"_id": 0})
    if not stage:
        raise HTTPException(status_code=404, detail="Stage introuvable")
    return await _formateurs_options(stage)


@router.put("/{sid}/formateurs")
async def set_stage_formateurs(sid: str, payload: StageFormateursIn, user: dict = Depends(require_role(*ROLES_FORMATEURS_EDIT))):
    """Corrige l'équipe d'une session (demande du 2026-11-12) : remplace un
    formateur placé par erreur, sans passer par la modification complète de la
    session (réservée aux admins). Pas de quota ni de date limite ici : ces
    règles ne concernent que le placement par le formateur lui-même."""
    stage = await db.stages.find_one({"id": sid}, {"_id": 0})
    if not stage:
        raise HTTPException(status_code=404, detail="Stage introuvable")
    ids = list(dict.fromkeys(payload.animateur_ids))
    if ids:
        # Un compte supprimé (ex. formateur recréé avec le bon email, 15/12/2026) peut
        # rester dans l'équipe de la session : son id est renvoyé par l'écran, on
        # l'écarte au lieu de bloquer tout l'enregistrement.
        users = await db.users.find({"id": {"$in": ids}}, {"_id": 0, "id": 1, "role": 1}).to_list(len(ids))
        existants = {u["id"]: u.get("role") for u in users}
        if any(role not in ("animateur", "admin") for role in existants.values()):
            raise HTTPException(status_code=400, detail="Ce compte n'est pas un formateur")
        ids = [i for i in ids if i in existants]
    before = _stage_animateur_ids(stage)
    await db.stages.update_one({"id": sid}, {"$set": {
        "animateur_ids": ids, "animateur_id": ids[0] if ids else None, "updated_at": now_iso()}})

    added = [i for i in ids if i not in before]
    removed = [i for i in before if i not in ids]
    names = {u["id"]: u.get("name", "") for u in await db.users.find(
        {"id": {"$in": list(set(before) | set(ids))}}, {"_id": 0, "id": 1, "name": 1}).to_list(50)}
    formation = await db.formations.find_one({"id": stage.get("formation_id")}, {"_id": 0, "category": 1}) or {}
    if formation.get("category") == "PERMIS":
        # Annexe « Dates » de la convention des formateurs concernés.
        for fid in set(added) | set(removed):
            await regenerate_convention_pdf(fid)
    await log_action(user, "stage_formateurs", "stage", sid, {
        "formation_titre": stage.get("formation_titre"), "date_debut": stage.get("date_debut"),
        "avant": [names.get(i, i) for i in before], "apres": [names.get(i, i) for i in ids],
    })
    libelle = f"{stage.get('formation_titre', '')} du {format_date_long_fr(stage.get('date_debut', ''))}"
    if added:
        await send_push_to_users(added, "Nouvelle session assignée", libelle, "/espace-animateur")
    if removed:
        await send_push_to_users(removed, "Session retirée de votre planning", libelle, "/espace-animateur")
    updated = await db.stages.find_one({"id": sid}, {"_id": 0})
    return {**updated, **await _formateurs_options(updated)}


@router.get("/{sid}/roster")
async def stage_roster(sid: str, user: dict = Depends(require_role(*ROLES_ALL_STAFF))):
    """Liste des candidats affectés à cette session précise (via
    inscription.stage_id) — distinct de GET /stages/{sid}/inscrits qui liste
    tous les inscrits de la formation (toutes sessions confondues, pour
    l'émargement)."""
    stage = await db.stages.find_one({"id": sid}, {"_id": 0})
    if not stage:
        raise HTTPException(status_code=404, detail="Stage introuvable")
    if user["role"] == "animateur" and user["id"] not in _stage_animateur_ids(stage):
        raise HTTPException(status_code=403, detail="Accès refusé")
    roster = await db.inscriptions.find(
        {"stage_id": sid, "status": "active"},
        {"_id": 0, "id": 1, "student_name": 1, "student_email": 1, "student_phone": 1, "payment_status": 1, "contact_status": 1,
         "category": 1, "source": 1, "created_by": 1, "status": 1, "cma": 1, "cma_dossier_number": 1},
    ).sort("student_name", 1).to_list(200)
    # Réservations du site non payées (2026-11-27) : pas encore dans la
    # session pour le formateur ; signalées à l'équipe.
    from services.reservations_non_payees import reservation_non_payee
    for r in roster:
        r["reservation_non_payee"] = False
    # Réservations du site pas encore payées (2026-11-27) : pas dans la
    # session ; montrées à l'équipe seulement, à part, sans compter.
    if user["role"] != "animateur":
        resas = await db.inscriptions.find(
            {"stage_choisi_id": sid, "status": "active"},
            {"_id": 0, "id": 1, "student_name": 1, "student_email": 1, "student_phone": 1, "payment_status": 1, "contact_status": 1,
             "category": 1, "source": 1, "created_by": 1, "status": 1, "cma": 1, "cma_dossier_number": 1},
        ).sort("student_name", 1).to_list(200)
        roster += [{**r, "reservation_non_payee": True} for r in resas if reservation_non_payee(r)]
    # Jointure vers le dossier correspondant — pour pouvoir, depuis le panneau
    # de session (SessionDrawer.jsx), cliquer un inscrit et être redirigé
    # directement sur son dossier (demande du 2026-10-23) plutôt que de devoir
    # le rechercher à la main dans /admin/dossiers.
    insc_ids = [r["id"] for r in roster]
    if insc_ids:
        dossiers = await db.dossiers.find(
            {"inscription_id": {"$in": insc_ids}}, {"_id": 0, "id": 1, "inscription_id": 1, "status": 1}
        ).to_list(len(insc_ids))
        dossier_by_insc = {d["inscription_id"]: d for d in dossiers}
        for r in roster:
            linked = dossier_by_insc.get(r["id"])
            r["dossier_id"] = linked["id"] if linked else None
            r["dossier_status"] = linked["status"] if linked else None
    return roster


@router.post("")
async def create_stage(payload: StageIn, user: dict = Depends(require_role("admin", "responsable_admission"))):
    formation = await db.formations.find_one({"id": payload.formation_id}, {"_id": 0})
    if not formation:
        raise HTTPException(status_code=404, detail="Formation introuvable")
    doc = payload.model_dump()
    # Récupération de points : 8h00-16h00 (demande du 2026-11-09). Le
    # formulaire envoie le défaut générique 9h-17h quand on n'y touche pas :
    # on le remplace ; un horaire saisi exprès (autre que 9h-17h) est gardé.
    # Même chose pour le CACES, en 8h00-16h00 (demande du 2026-12-21).
    if formation.get("category") in ("PERMIS", "CACES") \
            and (doc.get("heure_debut") or "09:00", doc.get("heure_fin") or "17:00") == DEFAULT_HOURS:
        doc["heure_debut"], doc["heure_fin"] = default_hours(formation.get("category"))
    # CACES : 10 candidats maximum par session (demande du 2026-11-10).
    if formation.get("category") == "CACES":
        doc["capacite_max"] = min(doc.get("capacite_max") or CACES_MAX_CANDIDATS, CACES_MAX_CANDIDATS)
    ids = list(doc.get("animateur_ids") or [])
    if doc.get("animateur_id") and doc["animateur_id"] not in ids:
        ids.append(doc["animateur_id"])
    doc["animateur_ids"] = ids
    doc["animateur_id"] = ids[0] if ids else None
    doc["id"] = str(uuid.uuid4())
    doc["formation_titre"] = formation.get("title")
    doc["statut"] = "planifie"
    doc["nb_inscrits"] = 0
    doc["created_at"] = now_iso()
    await db.stages.insert_one(doc)

    if ids:
        formateurs = await db.users.find({"id": {"$in": ids}}, {"_id": 0, "id": 1, "email": 1, "name": 1}).to_list(20)
        for f in formateurs:
            if f.get("email"):
                await mail_equipe(
                    "session_assignee_formateur", f["email"], f"📅 Nouvelle session qui vous est assignée — {formation.get('title', '')}",
                    (
                        f"<p>Bonjour {f.get('name', '')},</p>"
                        f"<p>Une nouvelle session vous a été assignée : <b>{formation.get('title', '')}</b>, "
                        f"du <b>{format_date_long_fr(doc['date_debut'])}</b> au <b>{format_date_long_fr(doc['date_fin'])}</b>, à {doc.get('lieu_ville', '')}.</p>"
                        f"<p>TDL Formation</p>"
                    ),
                )
        if formateurs:
            await send_push_to_users([f["id"] for f in formateurs], "Nouvelle session assignée", formation.get("title", ""), "/espace-animateur")

        # Un formateur qui a déjà signé sa convention voit son annexe "Dates
        # et lieux de stages" régénérée automatiquement — pas besoin de
        # re-signer, la signature manuscrite déjà capturée est réutilisée
        # (voir services/convention.py).
        if formation.get("category") == "PERMIS":
            for fid in ids:
                await regenerate_convention_pdf(fid)

    doc.pop("_id", None)
    return doc


@router.put("/{sid}")
async def update_stage(sid: str, payload: StageUpdate, user: dict = Depends(require_role("admin", "responsable_admission", "animateur"))):
    existing = await db.stages.find_one({"id": sid}, {"_id": 0})
    if not existing:
        raise HTTPException(status_code=404, detail="Stage introuvable")
    if user["role"] == "animateur":
        if user["id"] not in _stage_animateur_ids(existing):
            raise HTTPException(status_code=403, detail="Accès refusé")
        update = {k: v for k, v in payload.model_dump(exclude_unset=True).items() if k in ("statut", "notes")}
    else:
        update = payload.model_dump(exclude_unset=True)
        if update.get("capacite_max") and update["capacite_max"] > CACES_MAX_CANDIDATS:
            formation = await db.formations.find_one({"id": update.get("formation_id") or existing.get("formation_id")}, {"_id": 0, "category": 1})
            if formation and formation.get("category") == "CACES":
                raise HTTPException(status_code=400, detail=f"Session CACES : {CACES_MAX_CANDIDATS} candidats maximum")
        if "animateur_ids" in update or "animateur_id" in update:
            ids = list(update.get("animateur_ids") if update.get("animateur_ids") is not None else existing.get("animateur_ids") or [])
            # animateur_id n'est que le reflet de animateur_ids[0] : quand la
            # liste est envoyée, elle fait foi. Avant le 2026-11-12, l'ancien
            # animateur_id était remis dans la liste, si bien qu'on ne pouvait
            # pas retirer le premier formateur d'une session.
            single = update.get("animateur_id") if update.get("animateur_ids") is None else None
            if single and single not in ids:
                ids.append(single)
            update["animateur_ids"] = ids
            update["animateur_id"] = ids[0] if ids else None
    update["updated_at"] = now_iso()
    await db.stages.update_one({"id": sid}, {"$set": update})
    updated = await db.stages.find_one({"id": sid}, {"_id": 0})

    # Mêmes dates/lieu ou mêmes formateurs touchés -> on régénère l'annexe de
    # tous les formateurs concernés (anciens + nouveaux) dont la convention
    # est déjà signée, pour une session de récupération de points (voir
    # create_stage pour le détail du mécanisme).
    date_or_team_changed = bool({"animateur_ids", "animateur_id", "date_debut", "date_fin", "lieu_ville", "lieu_adresse"} & update.keys())
    if date_or_team_changed:
        formation = await db.formations.find_one({"id": existing.get("formation_id")}, {"_id": 0, "category": 1})
        if formation and formation.get("category") == "PERMIS":
            affected_ids = set(_stage_animateur_ids(existing)) | set(_stage_animateur_ids(updated))
            for fid in affected_ids:
                await regenerate_convention_pdf(fid)

    if update.get("statut") == "annule" and existing.get("statut") != "annule":
        inscriptions = await db.inscriptions.find(
            {"stage_id": sid, "status": "active"}, {"_id": 0, "student_email": 1, "student_name": 1, "student_id": 1}
        ).to_list(200)
        for insc in inscriptions:
            if insc.get("student_email"):
                await send_email(
                    insc["student_email"], f"❌ Session annulée — {existing.get('formation_titre', '')}",
                    (
                        f"<p>Bonjour {insc.get('student_name', '')},</p>"
                        f"<p>La session <b>{existing.get('formation_titre', '')}</b> du "
                        f"<b>{format_date_long_fr(existing.get('date_debut', ''))}</b> a été annulée. Un membre de notre équipe va "
                        f"revenir vers vous pour vous proposer une nouvelle date.</p><p>TDL Formation</p>"
                    ),
                )
            if insc.get("student_id"):
                await send_push_to_user(insc["student_id"], "Session annulée", existing.get("formation_titre", ""), "/espace-etudiant")
        animateur_ids = _stage_animateur_ids(existing)
        if animateur_ids:
            formateurs = await db.users.find({"id": {"$in": animateur_ids}}, {"_id": 0, "id": 1, "email": 1, "name": 1}).to_list(20)
            for f in formateurs:
                if f.get("email"):
                    await mail_equipe(
                        "session_annulee_formateur", f["email"], f"❌ Session annulée — {existing.get('formation_titre', '')}",
                        f"<p>Bonjour {f.get('name', '')},</p><p>La session <b>{existing.get('formation_titre', '')}</b> "
                        f"du <b>{format_date_long_fr(existing.get('date_debut', ''))}</b> que vous deviez animer a été annulée.</p><p>TDL Formation</p>",
                    )
            if formateurs:
                await send_push_to_users([f["id"] for f in formateurs], "Session annulée", existing.get("formation_titre", ""), "/espace-animateur")

    # Verrou manuel "complet" (voir plus haut) : prévient toute l'équipe
    # immédiatement, pour que personne ne continue à promettre une place sur
    # une session déjà pleine (notamment en vente externe, type Groupon).
    if update.get("statut") == "complet" and existing.get("statut") != "complet":
        lieu = ", ".join(filter(None, [existing.get("lieu_adresse"), existing.get("lieu_ville")])) or "lieu non précisé"
        staff = await db.users.find(
            {"active": True, "role": {"$in": ROLES_SESSION_COMPLETE_NOTIF}, "email": {"$exists": True, "$ne": ""}}, {"_id": 0, "id": 1, "email": 1, "name": 1},
        ).to_list(500)
        for member in staff:
            await mail_equipe("session_complete", 
                member["email"], f"🔒 Session complète — {existing.get('formation_titre', '')}",
                render_staff_notification(
                    f"<p>Bonjour {member.get('name', '')},</p>"
                    f"<p>La session <b>{existing.get('formation_titre', '')}</b> du "
                    f"<b>{format_date_long_fr(existing.get('date_debut', ''))}</b> à <b>{lieu}</b> vient d'être marquée complète — "
                    f"plus aucune inscription ne doit y être ajoutée.</p>",
                    "Voir les sessions", f"{PUBLIC_FRONTEND_URL}/admin/stages",
                ),
            )
        if staff:
            await send_push_to_users(
                [m["id"] for m in staff], "🔒 Session complète",
                f"{existing.get('formation_titre', '')} — {format_date_long_fr(existing.get('date_debut', ''))} ({lieu})",
                "/admin/stages",
            )

    return updated


@router.delete("/{sid}")
async def delete_stage(sid: str, user: dict = Depends(require_role(*ROLES_SESSIONS_DELETE))):
    """Suppression d'une session (2026-12-28 : ouverte à la responsable
    d'admission, qui gère les formations). Refusée tant qu'il reste des
    inscrits actifs ; la session et ses émargements sont archivés (copie
    complète dans `caces_suppressions`, type « session ») et l'action est
    journalisée chez son auteur."""
    from core.caces_access import est_session_caces
    from core.caces_corbeille import archiver
    existing = await db.stages.find_one({"id": sid}, {"_id": 0})
    if not existing:
        raise HTTPException(status_code=404, detail="Stage introuvable")
    inscrits = await db.inscriptions.count_documents({
        "$or": [{"stage_id": sid}, {"stage_choisi_id": sid}], "status": "active",
    })
    if inscrits:
        raise HTTPException(
            status_code=409,
            detail=f"Impossible de supprimer : {inscrits} inscrit(s) encore sur cette session. "
                   "Déplace-les ou annule leur inscription d'abord.",
        )
    emargements = await db.emargements.find({"stage_id": sid}, {"_id": 0}).to_list(5000)
    archive_id = await archiver(user, "session", {"stage": existing, "emargements": emargements}, existing)
    await db.stages.delete_one({"id": sid})
    await db.emargements.delete_many({"stage_id": sid})
    meta = {"title": existing.get("formation_titre"), "note": existing.get("date_debut"), "archive_id": archive_id}
    if await est_session_caces(existing):
        from routers.caces_exam import journal_caces
        await journal_caces(user, "session_supprimee", existing, archive_id=archive_id)
    else:
        await log_action(user, "session_supprimee", "stage", sid, meta)
    return {"ok": True}


@router.get("/{sid}/jours")
async def stage_days_route(sid: str, user: dict = Depends(require_role(*ROLES_ALL_STAFF))):
    stage = await db.stages.find_one({"id": sid}, {"_id": 0})
    if not stage:
        raise HTTPException(status_code=404, detail="Stage introuvable")
    return {"jours": _stage_days(stage)}


@router.get("/{sid}/inscrits")
async def stage_inscrits(sid: str, session_date: Optional[str] = None, periode: Optional[str] = None, user: dict = Depends(require_role(*ROLES_ALL_STAFF))):
    stage = await db.stages.find_one({"id": sid}, {"_id": 0})
    if not stage:
        raise HTTPException(status_code=404, detail="Stage introuvable")
    if user["role"] == "animateur" and not await admin_caces_sur(user, stage):
        session_date = session_date or access_status(stage)["jour"]
        require_formateur_access(user, stage, session_date)
    session_date = session_date or _stage_days(stage)[0]
    periode = periode or "journee"
    # Les inscrits DE CETTE SESSION (stage_id), pas tous ceux de la formation :
    # avant le 2026-12-14 la liste reprenait les élèves des sessions passées.
    inscrits = await db.inscriptions.find({"stage_id": sid, "status": "active"}, {"_id": 0}).sort("created_at", -1).to_list(500)
    # Compat : les émargements créés avant l'ajout de la notion de période
    # n'ont pas de champ "periode" — on les considère comme "journee".
    periode_filter = {"$in": [periode, None]} if periode == "journee" else periode
    for ins in inscrits:
        em = await db.emargements.find_one(
            {"stage_id": sid, "inscription_id": ins["id"], "session_date": session_date, "periode": periode_filter}, {"_id": 0}
        )
        ins["emarge"] = bool(em)
        ins["present"] = em.get("present") if em else None
    return inscrits


@router.get("/{sid}/recap")
async def recap_session(sid: str, user: dict = Depends(require_role(*ROLES_ALL_STAFF))):
    """Consultation en lecture seule d'une session (archives de l'espace
    formateur, 2026-12-14) : inscrits et émargements par jour, sans rien
    pouvoir modifier — permis au formateur même session fermée ou passée."""
    stage = await db.stages.find_one({"id": sid}, {"_id": 0})
    if not stage:
        raise HTTPException(status_code=404, detail="Stage introuvable")
    if user["role"] == "animateur" and user["id"] not in _stage_animateur_ids(stage) and not await admin_caces_sur(user, stage):
        raise HTTPException(status_code=403, detail="Accès refusé")
    inscrits = await db.inscriptions.find({"stage_id": sid, "status": "active"},
                                          {"_id": 0, "id": 1, "student_name": 1}).sort("student_name", 1).to_list(500)
    ems = await db.emargements.find({"stage_id": sid}, {"_id": 0, "inscription_id": 1, "session_date": 1,
                                                        "periode": 1, "present": 1}).to_list(5000)
    for i in inscrits:
        i["emargements"] = [{"jour": e.get("session_date"), "periode": e.get("periode") or "journee", "present": e.get("present")}
                            for e in ems if e["inscription_id"] == i["id"]]
    return {"stage": {k: stage.get(k) for k in ("id", "formation_titre", "date_debut", "date_fin", "lieu_adresse", "lieu_ville", "statut")},
            "jours": _stage_days(stage), "inscrits": inscrits}


@router.get("/{sid}/ants-bundle")
async def download_stage_ants_bundle(sid: str, user: dict = Depends(require_role(*ROLES_ALL_STAFF))):
    """Zip prêt à envoyer à l'ANTS pour toute la session : feuilles
    d'émargement (collectives + individuelles) déjà signées par toutes les
    parties, une fois la session terminée — voir aussi
    /dossiers/{id}/ants-bundle pour le dossier individuel d'un apprenant
    (attestation + pièces). En attendant un éventuel accès à une API ANTS
    (aucune intégration publique connue à ce jour — à demander directement
    au support ANTS), ce zip vise à faire gagner le plus de temps possible à
    l'envoi manuel."""
    stage = await db.stages.find_one({"id": sid}, {"_id": 0})
    if not stage:
        raise HTTPException(status_code=404, detail="Stage introuvable")
    if user["role"] == "animateur" and user["id"] not in _stage_animateur_ids(stage):
        raise HTTPException(status_code=403, detail="Accès refusé")
    today = datetime.now().date().isoformat()
    if (stage.get("date_fin") or "") > today:
        raise HTTPException(status_code=400, detail="La session n'est pas encore terminée")

    docs = await db.generated_docs.find(
        {"stage_id": sid, "type_doc": {"$in": ["attestation", "attestation_presence"]}}, {"_id": 0}
    ).to_list(500)
    if not docs:
        raise HTTPException(status_code=404, detail="Aucune feuille d'émargement générée pour cette session")

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for i, doc in enumerate(docs, start=1):
            try:
                data, _ = await get_object(doc["storage_path"])
            except Exception:
                continue
            name = _SAFE_NAME_RE.sub("", doc.get("nom_fichier") or f"document_{i}.pdf")
            zf.writestr(f"{i:02d}_{name}", data)

    zip_bytes = buf.getvalue()
    fname = f"Dossier_ANTS_session_{_SAFE_NAME_RE.sub('', stage.get('formation_titre', 'session'))}_{stage.get('date_debut', '')}.zip"
    return Response(
        content=zip_bytes, media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )

"""Réouverture d'un émargement après l'horaire (demande du 2026-12-22).

Un formateur qui n'a pas pu faire signer (16h45 passées, session fermée par
l'équipe, ou jour déjà passé) demande la réouverture d'un jour de sa session.
La demande va à l'Admin CACES pour une session CACES, sinon aux responsables
des sessions (push + email, désactivable dans Paramètres → Email). L'équipe
des sessions peut aussi décider pour toutes les sessions.

Accordée, la session est rouverte pour CE jour pendant quelques heures
(core/session_access.py : `stage.reouvertures`) : le formateur refait les
signatures sur l'écran comme le jour même. Chaque étape est au journal
d'activité (demande, accord, refus).

    db.emargement_reouvertures = {id, stage_id, session_date, motif,
        demande_par_id, demande_par, created_at, statut: en_attente | acceptee
        | refusee, traite_par_id, traite_par, traite_le, jusqu_a, reponse}
"""
import uuid
from datetime import timedelta
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from core.caces_access import admin_caces_sur, est_admin_caces, est_session_caces
from core.config import PUBLIC_FRONTEND_URL, ROLES_SESSIONS_CONTROL
from core.database import db
from core.emails_equipe import mail_equipe
from core.security import get_current_user
from core.session_access import access_status, paris_now, stage_days
from core.utils import now_iso
from services.activity import log_action
from services.email_template import render_staff_notification
from services.push import send_push_to_users

router = APIRouter(tags=["emargements"])

DUREES_HEURES = (1, 2, 4, 8)
# Raisons pour lesquelles un formateur peut demander la réouverture.
RAISONS_REOUVRABLES = ("fermee_auto", "fermee_agent", "terminee", "en_attente")


class DemandeReouvertureIn(BaseModel):
    session_date: str
    motif: Optional[str] = Field(None, max_length=500)


class DecisionReouvertureIn(BaseModel):
    accepter: bool
    duree_heures: int = 2
    reponse: Optional[str] = Field(None, max_length=500)


def _animateurs(stage: dict) -> list:
    ids = list(stage.get("animateur_ids") or [])
    if stage.get("animateur_id") and stage["animateur_id"] not in ids:
        ids.append(stage["animateur_id"])
    return ids


def _jour_fr(iso: str) -> str:
    return f"{iso[8:10]}/{iso[5:7]}/{iso[:4]}" if len(iso) >= 10 else iso


async def _peut_decider(user: dict, stage: dict) -> bool:
    return user.get("role") in ROLES_SESSIONS_CONTROL or await admin_caces_sur(user, stage)


async def _decideurs(stage: dict) -> list:
    proj = {"_id": 0, "id": 1, "name": 1, "email": 1}
    if await est_session_caces(stage):
        admins = [u for u in await db.users.find({"admin_caces": True}, proj | {"active": 1}).to_list(20)
                  if u.get("active", True) is not False]
        if admins:
            return admins
    return await db.users.find({"role": {"$in": ["admin", "responsable_admission"]}, "active": True}, proj).to_list(50)


async def _journal(user: dict, action: str, stage: dict, **meta) -> None:
    meta.setdefault("title", f"{stage.get('formation_titre') or 'Session'} — session du {_jour_fr((stage.get('date_debut') or '')[:10])}")
    meta.setdefault("stage_id", stage.get("id"))
    if est_admin_caces(user) and await est_session_caces(stage):
        meta.setdefault("admin_caces", True)
    await log_action(user, action, "stage", stage.get("id"), meta)


@router.post("/stages/{sid}/reouverture-emargement")
async def demander_reouverture(sid: str, payload: DemandeReouvertureIn, user: dict = Depends(get_current_user)):
    """Le formateur demande la réouverture de l'émargement d'un jour."""
    stage = await db.stages.find_one({"id": sid}, {"_id": 0})
    if not stage:
        raise HTTPException(status_code=404, detail="Session introuvable")
    if user.get("role") != "animateur" or user["id"] not in _animateurs(stage):
        raise HTTPException(status_code=403, detail="Réservé aux formateurs de la session")
    status = access_status(stage)
    today = paris_now().date().isoformat()
    jour = payload.session_date[:10]
    if jour not in stage_days(stage) or jour > today:
        raise HTTPException(status_code=400, detail="Choisissez un jour de la session déjà commencé")
    if status["ouvert"] and status["jour"] == jour:
        raise HTTPException(status_code=400, detail=f"L'émargement de ce jour est déjà ouvert — {status['message']}")
    if status["raison"] == "annulee":
        raise HTTPException(status_code=400, detail="Session annulée")
    deja = await db.emargement_reouvertures.find_one({"stage_id": sid, "session_date": jour, "statut": "en_attente"}, {"_id": 0})
    if deja:
        return deja
    demande = {
        "id": str(uuid.uuid4()), "stage_id": sid, "session_date": jour, "motif": (payload.motif or "").strip() or None,
        "formation_titre": stage.get("formation_titre"), "lieu_ville": stage.get("lieu_ville"),
        "demande_par_id": user["id"], "demande_par": user.get("name", ""), "created_at": now_iso(), "statut": "en_attente",
    }
    await db.emargement_reouvertures.insert_one(dict(demande))
    await _journal(user, "emargement_reouverture_demandee", stage, name=user.get("name"),
                   status=f"Émargement du {_jour_fr(jour)}", note=demande["motif"])

    decideurs = await _decideurs(stage)
    caces = await est_session_caces(stage)
    chemin = "/espace-animateur?tab=admin_caces" if caces else "/admin/stages"
    titre = f"Réouverture d'émargement demandée — {stage.get('formation_titre', '')}"
    corps = f"{user.get('name', '')} demande à rouvrir l'émargement du {_jour_fr(jour)}"
    await send_push_to_users([u["id"] for u in decideurs], "Réouverture d'émargement", corps, chemin)
    for u in decideurs:
        if not u.get("email"):
            continue
        motif = f"<p>Motif : <i>{demande['motif']}</i></p>" if demande["motif"] else ""
        await mail_equipe(
            "reouverture_emargement", u["email"], titre,
            render_staff_notification(
                f"<p>Bonjour {u.get('name', '')},</p>"
                f"<p><b>{user.get('name', '')}</b> demande à rouvrir l'émargement du <b>{_jour_fr(jour)}</b> "
                f"de la session <b>{stage.get('formation_titre', '')}</b> ({stage.get('lieu_ville') or 'lieu non précisé'}) "
                f"pour refaire des signatures.</p>{motif}"
                f"<p>Accordez ou refusez la demande depuis le dashboard.</p>",
                "Voir la demande", f"{PUBLIC_FRONTEND_URL}{chemin}",
            ),
        )
    return demande


@router.get("/emargement-reouvertures")
async def lister_reouvertures(statut: Optional[str] = "en_attente", stage_id: Optional[str] = None,
                              user: dict = Depends(get_current_user)):
    """Équipe des sessions : toutes les demandes. Admin CACES : celles des
    sessions CACES. Formateur : les siennes."""
    q = {}
    if statut and statut != "toutes":
        q["statut"] = statut
    if stage_id:
        q["stage_id"] = stage_id
    equipe = user.get("role") in ROLES_SESSIONS_CONTROL
    if not equipe and not est_admin_caces(user):
        if user.get("role") != "animateur":
            raise HTTPException(status_code=403, detail="Accès refusé")
        q["demande_par_id"] = user["id"]
    demandes = await db.emargement_reouvertures.find(q, {"_id": 0}).sort("created_at", -1).to_list(200)
    if not equipe and est_admin_caces(user):
        visibles = []
        for d in demandes:
            stage = await db.stages.find_one({"id": d["stage_id"]}, {"_id": 0, "id": 1, "formation_id": 1})
            if d.get("demande_par_id") == user["id"] or (stage and await est_session_caces(stage)):
                visibles.append(d)
        demandes = visibles
    for d in demandes:
        d["peut_decider"] = d["statut"] == "en_attente" and (equipe or est_admin_caces(user))
    return demandes


@router.post("/emargement-reouvertures/{rid}/decision")
async def decider_reouverture(rid: str, payload: DecisionReouvertureIn, user: dict = Depends(get_current_user)):
    """L'Admin CACES (ou l'équipe) accorde la réouverture pour quelques
    heures, ou la refuse. Le formateur est prévenu par notification."""
    demande = await db.emargement_reouvertures.find_one({"id": rid}, {"_id": 0})
    if not demande:
        raise HTTPException(status_code=404, detail="Demande introuvable")
    stage = await db.stages.find_one({"id": demande["stage_id"]}, {"_id": 0})
    if not stage:
        raise HTTPException(status_code=404, detail="Session introuvable")
    if not await _peut_decider(user, stage):
        raise HTTPException(status_code=403, detail="Seuls l'Admin CACES et l'équipe des sessions décident")
    if demande["statut"] != "en_attente":
        raise HTTPException(status_code=409, detail=f"Demande déjà traitée ({demande['statut']} par {demande.get('traite_par') or '—'})")
    if payload.accepter and payload.duree_heures not in DUREES_HEURES:
        raise HTTPException(status_code=400, detail=f"Durée : {', '.join(map(str, DUREES_HEURES))} heure(s)")
    now = paris_now()
    maj = {"statut": "acceptee" if payload.accepter else "refusee", "traite_par_id": user["id"],
           "traite_par": user.get("name", ""), "traite_le": now.isoformat(), "reponse": (payload.reponse or "").strip() or None}
    jour = demande["session_date"]
    if payload.accepter:
        maj["jusqu_a"] = (now + timedelta(hours=payload.duree_heures)).isoformat()
        await db.stages.update_one({"id": stage["id"]}, {"$set": {
            f"reouvertures.{jour}": {"jusqu_a": maj["jusqu_a"], "par": user.get("name", ""), "demande_id": rid,
                                    "demande_par": demande.get("demande_par"), "accorde_le": now.isoformat()},
        }})
    await db.emargement_reouvertures.update_one({"id": rid}, {"$set": maj})
    fin = f"{now + timedelta(hours=payload.duree_heures):%H:%M}" if payload.accepter else ""
    await _journal(user, "emargement_reouverture_accordee" if payload.accepter else "emargement_reouverture_refusee", stage,
                   name=demande.get("demande_par"),
                   status=f"Émargement du {_jour_fr(jour)}" + (f" rouvert jusqu'à {fin}" if payload.accepter else " — refusé"),
                   note=maj["reponse"])
    if payload.accepter:
        corps = f"{user.get('name', '')} a rouvert l'émargement du {_jour_fr(jour)} jusqu'à {fin} : refaites les signatures."
    else:
        corps = f"{user.get('name', '')} a refusé la réouverture de l'émargement du {_jour_fr(jour)}" + (f" : {maj['reponse']}" if maj["reponse"] else ".")
    await send_push_to_users([demande["demande_par_id"]], "Émargement rouvert" if payload.accepter else "Réouverture refusée",
                             corps, "/espace-animateur")
    return {**demande, **maj}

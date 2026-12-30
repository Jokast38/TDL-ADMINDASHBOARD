"""Épreuve théorique CACES® R.489 en ligne (demande du 2026-12-22).

Le testeur génère les copies comme d'habitude (grille du mois, routers/
caces_exam.py), puis ouvre la théorie en ligne : un lien (et son QR code, à
télécharger ou à afficher en grand) permet à chaque candidat, sur son
téléphone ou une tablette, de choisir son nom, de répondre VRAI / FAUX aux
questions de SA copie, et de voir son résultat dès qu'il soumet.

- Le candidat ne voit jamais les réponses attendues ; la correction se fait
  ici, avec les mêmes règles que la correction papier (score_theorie).
- Une copie commencée est liée à l'appareil qui l'a ouverte (`cle`) : un
  autre appareil ne peut pas la reprendre, sauf si le testeur la libère.
- Une copie soumise ne se repasse pas. Le testeur et l'Admin CACES gardent le
  rattrapage (points accordés) par la correction habituelle de la copie, qui
  retrouve les réponses cochées en ligne.
- À chaque copie soumise : notification aux testeurs de la session et à
  l'Admin CACES, et passage au journal d'activité. Le temps passé (début,
  soumission, durée) est gardé sur la copie et affiché dans l'espace admin.

    stage.theorie_en_ligne = {token, active, ouverte_le, ouverte_par, fermee_le, fermee_par}
    copie.en_ligne = {cle, debut_le, soumis_le, duree_secondes, appareil}
"""
import io
import logging
import re
import secrets
from datetime import datetime
from typing import Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel

from core.caces_access import est_admin_caces
from core.caces_corbeille import archiver
from core.caces_grilles import THEMES_THEORIE, score_theorie
from core.config import PUBLIC_FRONTEND_URL
from core.database import db
from core.security import get_current_user
from core.utils import now_iso
from routers import caces_exam as ce
from routers.stages import _stage_animateur_ids
from services import caces_exam_pdf as pdfs
from services import caces_r489_pdf as r489
from services.caces import compute_attempt_status, today_iso
from services.push import send_push_to_users

log = logging.getLogger(__name__)

router = APIRouter(prefix="/caces", tags=["caces-examen"])

THEME_LABELS = {key: label for key, label, _b in THEMES_THEORIE}


class EnLigneIn(BaseModel):
    active: bool


class CommencerIn(BaseModel):
    copie_id: str
    cle: Optional[str] = None


class SoumettreIn(BaseModel):
    copie_id: str
    cle: str
    reponses: Dict[str, Optional[bool]]
    # Signature manuscrite du candidat (2026-12-29, Wilfrid) : case
    # « Signature du candidat » de la copie corrigée.
    signature_data_url: Optional[str] = None


def lien(token: str) -> str:
    return f"{PUBLIC_FRONTEND_URL}/caces-theorie/{token}"


def etat_en_ligne(stage: dict) -> Optional[dict]:
    """Ce que le testeur voit de la théorie en ligne (sans rien de secret
    côté candidats)."""
    t = stage.get("theorie_en_ligne")
    if not t:
        return None
    return {**{k: v for k, v in t.items() if k != "token"}, "url": lien(t["token"])}


def _resume_en_ligne(copie: dict) -> Optional[dict]:
    e = copie.get("en_ligne")
    if not e:
        return None
    return {k: v for k, v in e.items() if k != "cle"}


def _statut(copie: dict) -> str:
    e = copie.get("en_ligne") or {}
    if e.get("soumis_le") or copie.get("resultat"):
        return "termine"
    return "en_cours" if e.get("debut_le") else "a_faire"


async def _stage_par_token(token: str) -> dict:
    if not re.fullmatch(r"[A-Za-z0-9_-]{16,64}", token or ""):
        raise HTTPException(status_code=404, detail="Lien d'examen inconnu")
    stage = await db.stages.find_one({"theorie_en_ligne.token": token}, {"_id": 0})
    if not stage:
        raise HTTPException(status_code=404, detail="Lien d'examen inconnu")
    return stage


def _session_publique(stage: dict) -> dict:
    d = stage.get("date_debut") or ""
    return {"formation_titre": stage.get("formation_titre") or "CACES® R.489", "lieu_ville": stage.get("lieu_ville"),
            "date": ce.exam_date(stage) or d[:10]}


async def _copie(stage: dict, copie_id: str) -> dict:
    copie = await db.caces_theorie_copies.find_one({"id": copie_id, "stage_id": stage["id"]}, {"_id": 0})
    if not copie:
        raise HTTPException(status_code=404, detail="Copie introuvable")
    return copie


# ---------------------------------------------------------------------------
# Testeur / Admin CACES
# ---------------------------------------------------------------------------

@router.put("/sessions/{sid}/theorie/en-ligne")
async def ouvrir_fermer(sid: str, payload: EnLigneIn, user: dict = Depends(get_current_user)):
    """Ouvre (ou ferme) la théorie en ligne de la session. Le lien reste le
    même d'une ouverture à l'autre."""
    stage = await ce._stage(sid)
    ce._require_intervenant(user, stage, exam_day=True)
    t = dict(stage.get("theorie_en_ligne") or {})
    if payload.active:
        copies = await ce._copies(sid)
        if not copies:
            raise HTTPException(status_code=400, detail="Générez d'abord les questionnaires (grille du mois)")
        if not all(ce._officielle(c.get("questions") or [], c.get("grille")) for c in copies):
            raise HTTPException(status_code=400, detail="La théorie en ligne n'est possible qu'avec les grilles officielles")
        t.update({"token": t.get("token") or secrets.token_urlsafe(16), "active": True,
                  "ouverte_le": now_iso(), "ouverte_par": user.get("name", ""), "fermee_le": None, "fermee_par": None})
    else:
        if not t:
            raise HTTPException(status_code=400, detail="La théorie en ligne n'a pas été ouverte")
        t.update({"active": False, "fermee_le": now_iso(), "fermee_par": user.get("name", "")})
    await db.stages.update_one({"id": sid}, {"$set": {"theorie_en_ligne": t}})
    await ce.journal_caces(user, "caces_theorie_en_ligne_ouverte" if payload.active else "caces_theorie_en_ligne_fermee", stage,
                           note=f"Lien : {lien(t['token'])}" if payload.active else None)
    return etat_en_ligne({**stage, "theorie_en_ligne": t})


@router.get("/sessions/{sid}/theorie/en-ligne/qr.png")
async def qr_code(sid: str, taille: int = 12, user: dict = Depends(get_current_user)):
    """QR code du lien, à télécharger ou à afficher en grand."""
    import qrcode
    stage = await ce._stage(sid)
    ce._require_intervenant(user, stage)
    t = stage.get("theorie_en_ligne") or {}
    if not t.get("token"):
        raise HTTPException(status_code=404, detail="La théorie en ligne n'a pas été ouverte")
    qr = qrcode.QRCode(border=2, box_size=max(4, min(int(taille), 30)))
    qr.add_data(lien(t["token"]))
    qr.make(fit=True)
    buf = io.BytesIO()
    qr.make_image(fill_color="black", back_color="white").save(buf, format="PNG")
    return Response(content=buf.getvalue(), media_type="image/png",
                    headers={"Content-Disposition": f'inline; filename="qr_theorie_caces_{sid[:8]}.png"', "Cache-Control": "no-store"})


@router.post("/sessions/{sid}/theorie/copies/{cid}/en-ligne/liberer")
async def liberer_copie(sid: str, cid: str, user: dict = Depends(get_current_user)):
    """Le candidat a changé d'appareil (téléphone déchargé…) : la copie
    commencée peut être reprise ailleurs. Ses réponses ne sont pas gardées."""
    stage = await ce._stage(sid)
    ce._require_testeur(user, stage)
    copie = await _copie(stage, cid)
    if _statut(copie) == "termine":
        raise HTTPException(status_code=409, detail="Copie déjà soumise : utilisez la correction pour un rattrapage")
    e = copie.get("en_ligne") or {}
    archive_id = await archiver(user, "copie_liberee", {"copie_id": cid, "en_ligne": e}, stage, student_name=copie.get("student_name"))
    await db.caces_theorie_copies.update_one({"id": cid}, {"$set": {"en_ligne": None}})
    await ce.journal_caces(user, "caces_theorie_en_ligne_rattrapage", stage, name=copie.get("student_name"),
                           status="Copie libérée",
                           note=f"Commencée à {(e.get('debut_le') or '')[11:16]} — le candidat peut reprendre sur un autre appareil",
                           archive_id=archive_id)
    return {"ok": True}


@router.delete("/sessions/{sid}/theorie/copies/{cid}/passage")
async def supprimer_passage(sid: str, cid: str, user: dict = Depends(get_current_user)):
    """Supprime le passage du candidat (demande d'Anas du 2026-12-23) : la
    copie redevient vierge (mêmes questions), le résultat reporté sur ses
    examens est retiré ; il peut repasser l'épreuve en ligne ou sur papier.
    Impossible si sa carte CACES® est déjà délivrée.

    Anti-fraude (demande du 2026-12-23) : rien n'est réellement effacé. La
    copie telle qu'elle était (réponses, note, temps, appareil) et les
    résultats d'examen d'avant sont archivés dans `caces_suppressions` ; les
    PDF archivés restent dans les documents de la session, marqués
    « SUPPRIMÉ » ; le journal d'activité de l'auteur garde la trace."""
    stage = await ce._stage(sid)
    ce._require_testeur(user, stage)
    copie = await _copie(stage, cid)
    if not copie.get("resultat") and not copie.get("en_ligne"):
        raise HTTPException(status_code=409, detail="Cette copie n'a pas encore été passée")
    lies = []
    if copie.get("student_id"):
        attempts = await db.caces_exam_attempts.find({"student_id": copie["student_id"]}, {"_id": 0}).to_list(50)
        lies = [a for a in attempts if (a.get("theorie") or {}).get("copie_id") == cid]
        if any(compute_attempt_status(a) == "valide" for a in lies):
            raise HTTPException(status_code=409, detail="Carte CACES® déjà délivrée avec cette théorie : suppression impossible")
    documents = []
    if copie.get("student_name"):
        documents = await db.caces_documents.find({"stage_id": sid, "student_name": copie["student_name"],
                                                   "type": {"$in": ["resultat_theorie", "copie_theorie"]}}, {"_id": 0}).to_list(50)
        documents = [d for d in documents if not d.get("supprime")]
    ancien = copie.get("resultat") or {}
    archive_id = await archiver(user, "copie_theorie", {
        "copie": {k: v for k, v in copie.items() if k != "questions"},
        "examens_avant": [{"id": a["id"], "category": a.get("category"), "theorie": a.get("theorie")} for a in lies],
        "documents": [d["id"] for d in documents],
    }, stage, student_name=copie.get("student_name"))
    fait = {"le": now_iso(), "par_id": user.get("id"), "par_name": user.get("name"), "archive_id": archive_id}
    for a in lies:
        await db.caces_exam_attempts.update_one({"id": a["id"]}, {"$set": {"theorie": None, "updated_at": now_iso()}})
    await db.caces_theorie_copies.update_one({"id": cid}, {"$set": {"resultat": None, "en_ligne": None, "derniere_suppression": fait}})
    for d in documents:
        await db.caces_documents.update_one({"id": d["id"]}, {"$set": {
            "supprime": fait, "titre": f"SUPPRIMÉ le {fait['le'][:10]} par {user.get('name')} — {d.get('titre')}"}})
    detail = (f"{'Réussie' if ancien.get('passed') else 'Échouée'} — {ancien.get('pct')} %"
              if ancien.get("pct") is not None else "copie en cours, non soumise")
    await ce.journal_caces(user, "caces_theorie_copie_supprimee", stage, name=copie.get("student_name"),
                           status=f"Copie supprimée (était : {detail})",
                           note=(f"Grille {copie.get('grille')}"
                                 + (f", source {ancien.get('source')}" if ancien.get("source") else "")
                                 + (f", temps {duree_fr(ancien.get('duree_secondes'))}" if ancien.get("duree_secondes") is not None else "")
                                 + f", {len(documents)} PDF marqué(s) supprimé(s) — archive conservée"),
                           archive_id=archive_id)
    return {"ok": True, "archive_id": archive_id}


# ---------------------------------------------------------------------------
# Candidat (lien public)
# ---------------------------------------------------------------------------

@router.get("/theorie-en-ligne/{token}")
async def page_candidat(token: str):
    """Liste des candidats de la session, pour qu'il choisisse son nom."""
    stage = await _stage_par_token(token)
    t = stage["theorie_en_ligne"]
    copies = await ce._copies(stage["id"])
    return {
        **_session_publique(stage), "active": bool(t.get("active")),
        "candidats": sorted(({"copie_id": c["id"], "nom": c.get("student_name") or f"Copie {c.get('numero_copie')}",
                              "statut": _statut(c)} for c in copies), key=lambda c: c["nom"].lower()),
    }


@router.post("/theorie-en-ligne/{token}/commencer")
async def commencer(token: str, payload: CommencerIn, request: Request):
    """Questions de la copie du candidat (énoncé, thème, illustration), sans
    les réponses attendues. Rappeler avec la même `cle` reprend la copie."""
    stage = await _stage_par_token(token)
    t = stage["theorie_en_ligne"]
    copie = await _copie(stage, payload.copie_id)
    if _statut(copie) == "termine":
        raise HTTPException(status_code=409, detail="Vous avez déjà passé cette épreuve : votre copie est enregistrée")
    e = copie.get("en_ligne") or {}
    if e.get("cle"):
        if payload.cle != e["cle"]:
            raise HTTPException(status_code=409, detail="Cette copie est déjà ouverte sur un autre appareil — appelez le testeur")
    else:
        if not t.get("active"):
            raise HTTPException(status_code=403, detail="L'épreuve en ligne n'est pas ouverte — attendez le testeur")
        e = {"cle": secrets.token_urlsafe(16), "debut_le": now_iso(), "soumis_le": None, "duree_secondes": None,
             "appareil": (request.headers.get("user-agent") or "")[:200]}
        await db.caces_theorie_copies.update_one({"id": copie["id"]}, {"$set": {"en_ligne": e}})
    questions = [{
        "key": r489.qkey(q), "numero": i, "theme": THEME_LABELS.get(q.get("theme"), q.get("theme")),
        "rubrique": q.get("sous_rubrique") or q.get("rubrique"), "enonce": q.get("enonce") or "",
        "illustration": (f"/caces/theorie-en-ligne/{token}/illustrations/{q['illustration']}" if q.get("illustration") else None),
    } for i, q in enumerate(copie["questions"], start=1)]
    return {**_session_publique(stage), "copie_id": copie["id"], "nom": copie.get("student_name"), "cle": e["cle"],
            "debut_le": e["debut_le"], "questions": questions}


@router.get("/theorie-en-ligne/{token}/illustrations/{name}")
async def illustration(token: str, name: str):
    stage = await _stage_par_token(token)
    if not re.fullmatch(r"g[1-5]_t[1-4]_q\d{1,2}\.png", name):
        raise HTTPException(status_code=404, detail="Illustration inconnue")
    grilles = {c.get("grille") for c in await ce._copies(stage["id"])}
    path = r489.BASE / "images" / name
    if name.split("_")[0][1:] not in grilles or not path.exists():
        raise HTTPException(status_code=404, detail="Illustration inconnue")
    return Response(content=path.read_bytes(), media_type="image/png", headers={"Cache-Control": "private, max-age=3600"})


async def _notifier_fin(stage: dict, copie: dict, result: dict, verdict: str, duree: Optional[int]) -> None:
    """Copie soumise : notification push aux formateurs / testeurs de la
    session et à l'Admin CACES. Plus d'email (demande d'Anas du 2026-12-23 :
    « ça spam pour rien »)."""
    admins = await db.users.find({"admin_caces": True}, {"_id": 0, "id": 1}).to_list(20)
    ids = list(set(_stage_animateur_ids(stage)) | {u["id"] for u in admins})
    nom = copie.get("student_name") or "Un candidat"
    resume = f"{verdict} ({result['bonnes']}/{result['total']}) en {duree_fr(duree)}"
    await send_push_to_users(ids, "Théorie CACES terminée", f"{nom} : {resume}", "/espace-animateur")


def _duree(debut: Optional[str], fin: str) -> Optional[int]:
    try:
        return max(0, int((datetime.fromisoformat(fin) - datetime.fromisoformat(debut)).total_seconds()))
    except (TypeError, ValueError):
        return None


def duree_fr(secondes: Optional[int]) -> str:
    if secondes is None:
        return "—"
    m, s = divmod(int(secondes), 60)
    return f"{m // 60} h {m % 60:02d} min" if m >= 60 else f"{m} min {s:02d} s"


@router.post("/theorie-en-ligne/{token}/soumettre")
async def soumettre(token: str, payload: SoumettreIn):
    """Correction immédiate de la copie. Le candidat ne voit PAS son résultat
    (demande d'Anas du 2026-12-23) : seulement « copie enregistrée » ; la note
    est pour le testeur et l'Admin CACES."""
    stage = await _stage_par_token(token)
    copie = await _copie(stage, payload.copie_id)
    e = copie.get("en_ligne") or {}
    if _statut(copie) == "termine":
        raise HTTPException(status_code=409, detail="Copie déjà soumise")
    if not e.get("cle") or payload.cle != e["cle"]:
        raise HTTPException(status_code=409, detail="Cette copie est ouverte sur un autre appareil — appelez le testeur")
    questions = copie["questions"]
    cles = {r489.qkey(q) for q in questions}
    reponses = {k: (bool(v) if v is not None else None) for k, v in payload.reponses.items() if k in cles}
    erreurs = [i for i, q in enumerate(questions, start=1)
               if reponses.get(r489.qkey(q)) is None or reponses[r489.qkey(q)] != bool(q.get("reponse"))]
    result = score_theorie(questions, erreurs)
    fin = now_iso()
    duree = _duree(e.get("debut_le"), fin)
    result.update({
        "cles_erreurs": {str(i): r489.qkey(questions[i - 1]) for i in erreurs},
        "reponses": {r489.qkey(q): reponses.get(r489.qkey(q)) for q in questions},
        "date": today_iso(), "testeur_id": copie.get("testeur_id"), "testeur_name": copie.get("testeur_name"),
        "corrige_at": fin, "source": "en_ligne", "duree_secondes": duree,
        "sans_reponse": sum(1 for q in questions if reponses.get(r489.qkey(q)) is None),
    })
    maj = {"resultat": result, "en_ligne": {**e, "soumis_le": fin, "duree_secondes": duree}}
    if payload.signature_data_url:
        maj["signature_candidat"] = {"data_url": ce.signature_valide(payload.signature_data_url), "signe_le": fin, "source": "en_ligne"}
        copie = {**copie, "signature_candidat": maj["signature_candidat"]}
    await db.caces_theorie_copies.update_one({"id": copie["id"]}, {"$set": maj})
    if copie.get("student_id"):
        await ce._apply_result(copie["student_id"], None, "theorie", {
            "passed": result["passed"], "date": result["date"], "testeur_name": copie.get("testeur_name"),
            "source": "en_ligne", "copie_id": copie["id"], "pct": result["pct"], "duree_secondes": duree})
    # Archives de la session, comme une copie corrigée par le testeur.
    testeur = {"id": copie.get("testeur_id"), "name": copie.get("testeur_name") or ""}
    signature = await ce._signature(copie["testeur_id"]) if copie.get("testeur_id") else None
    await ce._archive("resultat_theorie", f"Résultat théorique (en ligne) — {copie.get('student_name')}", stage, testeur,
                      pdfs.resultat_theorie_pdf(copie, result, stage, testeur["name"], signature),
                      student_name=copie.get("student_name"))
    await ce._archive("copie_theorie", f"Copie en ligne (grille {copie['grille']}) — {copie.get('student_name')}", stage, testeur,
                      ce.copie_corrigee_pdf({**copie, "resultat": result}, stage), student_name=copie.get("student_name"))
    verdict = f"{'Réussie' if result['passed'] else 'Échouée'} — {result['pct']} %"
    candidat = {"id": copie.get("student_id") or f"candidat:{copie['id']}", "name": copie.get("student_name") or "Candidat", "role": "etudiant"}
    await ce.journal_caces(candidat, "caces_theorie_en_ligne_soumise", stage, name=copie.get("student_name"),
                           status=verdict, note=f"Grille {copie.get('grille')}, en {duree_fr(duree)}")
    try:
        await _notifier_fin(stage, copie, result, verdict, duree)
    except Exception as e:  # la copie du candidat est enregistrée quoi qu'il arrive
        log.warning(f"théorie en ligne : notification non envoyée pour la copie {copie['id']} — {e}")
    return {"ok": True, "nom": copie.get("student_name")}

import io
import re
import uuid
import secrets
import zipfile
from datetime import datetime, timedelta, timezone
from typing import List, Optional
from pydantic import BaseModel
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response

from core.database import db
from core.phone import telephone_obligatoire
from core.stage_recup_points import cas_stage_valide
from core.security import hash_password, get_current_user, get_optional_user, require_role
from core.utils import now_iso, format_date_long_fr
from core.config import ROLES_DOSSIERS_MGMT, PUBLIC_FRONTEND_URL, effective_assigned_categories
from models.inscription import InscriptionIn, InscriptionUpdate, DossierUpdate, StageAssignIn
from models.caces import CACES_MAX_CANDIDATS
from services.trello import TrelloService
from services.n8n import trigger_n8n
from services.email import send_email
from services.email_template import render_branded_email
from core.notification_rules import is_public_inscription
from services.staff_notify import notify_public_inscription, notify_custom_inscription_recipients, check_dossier_milestone
from services.activity import log_action
from services import reinscription_cma
from services.meta_capi import send_capi_event
from services.password_reset import create_reset_token
from services import identity_extraction
from services.candidate_automation import _hours_since_end, convocation_message, send_convocation_whatsapp

router = APIRouter(tags=["inscriptions"])

_SAFE_NAME_RE = re.compile(r'[\\/:*?"<>|]')


class BulkIdsIn(BaseModel):
    ids: List[str]


class BulkEmailIn(BaseModel):
    ids: List[str]
    subject: str
    message: str


class BulkAttestationIn(BaseModel):
    dossier_ids: List[str]


def _missing_docs(dossier: dict, docs: list) -> list:
    requis = dossier.get("documents_requis") or []
    fournis_types = {d["doc_type"] for d in docs if d.get("verification_status") != "rejected"}
    return [r for r in requis if r not in fournis_types]


def _caces_categories(cats, formation: dict):
    """Catégories CACES choisies (1B, 3, 5), seulement pour une formation CACES."""
    from models.caces import CACES_CATEGORIES_PROPOSEES
    if not cats or formation.get("category") != "CACES":
        return None
    bad = [c for c in cats if c not in CACES_CATEGORIES_PROPOSEES]
    if bad:
        raise HTTPException(status_code=400, detail=f"Catégorie CACES non proposée : {', '.join(bad)}")
    return [c for c in CACES_CATEGORIES_PROPOSEES if c in cats]


def categories_selon_formule(cats, formation: dict, cle: Optional[str]):
    """CACES R489 (2026-12-17) : « Pack 3 catégories » = 1B + 3 + 5 d'office ;
    « 1 catégorie au choix » = une seule, sinon on paierait 790 € pour 3."""
    from models.caces import CACES_CATEGORIES_PROPOSEES
    f = _formule(formation, cle) or {}
    n = f.get("nb_categories") or 0
    if not n or formation.get("category") != "CACES":
        return cats
    if n >= len(CACES_CATEGORIES_PROPOSEES):
        return list(CACES_CATEGORIES_PROPOSEES)
    if cats and len(cats) > n:
        raise HTTPException(status_code=400, detail=(
            f"La formule « {f.get('libelle')} » comprend {n} catégorie{'s' if n > 1 else ''} : "
            f"choisissez-en {n} ou prenez le pack des {len(CACES_CATEGORIES_PROPOSEES)}."))
    return cats


def _date_naissance(raw: Optional[str]) -> Optional[str]:
    """AAAA-MM-JJ plausible (entre 14 et 100 ans), sinon erreur 400."""
    raw = (raw or "").strip()
    if not raw:
        return None
    try:
        d = datetime.strptime(raw[:10], "%Y-%m-%d").date()
    except ValueError:
        raise HTTPException(status_code=400, detail="Date de naissance invalide")
    today = datetime.now(timezone.utc).date()
    if not (today.year - 100 <= d.year <= today.year - 14):
        raise HTTPException(status_code=400, detail="Date de naissance invalide")
    return d.isoformat()


def _jjmmaaaa(iso: str) -> str:
    return f"{iso[8:10]}/{iso[5:7]}/{iso[:4]}"


async def _staff(request: Request) -> Optional[dict]:
    u = await get_optional_user(request)
    return u if u and u.get("role") != "etudiant" else None


def _nom_prenom(payload) -> dict:
    """NOM / prénom séparés quand le formulaire les fournit (2026-12-28)."""
    out = {}
    if (payload.student_nom or "").strip():
        out["student_nom"] = " ".join(payload.student_nom.split()).upper()
    if (payload.student_prenom or "").strip():
        out["student_prenom"] = " ".join(payload.student_prenom.split())
    return out


@router.post("/inscriptions")
async def create_inscription(payload: InscriptionIn, request: Request):
    return await creer_inscription(payload, request)


@router.get("/inscriptions/reinscription-cma/formation")
async def formation_reinscription_cma(user=Depends(get_current_user)):
    """Formation interne des réinscriptions à l'examen CMA (services/reinscription_cma.py),
    ajoutée par la page Inscriptions aux choix de formation."""
    if user.get("role") == "etudiant":
        raise HTTPException(status_code=403, detail="Accès refusé")
    return await reinscription_cma.formation_reinscription()


async def creer_inscription(payload: InscriptionIn, request: Optional[Request], *, naissance_facultative: bool = False,
                            agent: Optional[dict] = None):
    """Création d'une inscription. `naissance_facultative` : demandes des pages
    formations (routers/demandes_pages.py), qui ne demandent pas la date de
    naissance CACES — le dossier la réclame ensuite. `agent` : membre de
    l'équipe à l'origine de l'inscription quand elle est créée hors requête
    (lien de paiement payé, routers/payments.py) — `request` est alors None
    et `agent` obligatoire."""
    async def _staff_actif():
        if agent:
            return agent
        return await _staff(request)
    formation = await db.formations.find_one({"id": payload.formation_id}, {"_id": 0})
    if not formation:
        raise HTTPException(status_code=404, detail="Formation introuvable")

    # Réinscription à l'examen CMA (2026-12-23) : saisie par l'équipe, montant
    # variable obligatoire, examen et épreuve repassés dans le titre.
    reinscription = None
    if formation.get("reinscription_cma"):
        if not await _staff_actif():
            raise HTTPException(status_code=403, detail="Réinscription réservée à l'équipe")
        try:
            reinscription = reinscription_cma.valider(payload.reinscription_examen, payload.reinscription_epreuve)
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e))
        if not (payload.price or 0) > 0:
            raise HTTPException(status_code=400, detail="Indiquez le montant des frais de réinscription")
        formation = {**formation, "title": reinscription_cma.titre(reinscription)}

    # Garde-fou anti-double-soumission : un double-clic sur le bouton
    # "Valider mon inscription" (ou un retry réseau) côté formulaire public
    # envoyait plusieurs requêtes identiques en quelques centaines de ms,
    # créant 2 à 3 inscriptions strictement identiques pour la même
    # personne — observé en prod. Le correctif côté frontend (bouton
    # désactivé pendant l'envoi) ne couvre pas un retry réseau ; on
    # retourne ici l'inscription déjà créée au lieu d'en recréer une.
    dedupe_since = (datetime.now(timezone.utc) - timedelta(seconds=30)).isoformat()
    recent_duplicate = await db.inscriptions.find_one(
        {
            "student_email": payload.student_email.lower(), "formation_id": payload.formation_id,
            "status": "active", "created_at": {"$gte": dedupe_since},
        },
        {"_id": 0}, sort=[("created_at", -1)],
    )
    if recent_duplicate and not (reinscription and recent_duplicate.get("reinscription_cma") != reinscription):
        return recent_duplicate

    # Pour les formations SANS session à choisir à l'inscription (ex:
    # récupération de points — voir StageLandingPage.jsx, `stage_id` y est
    # toujours None, la session n'est qu'un texte libre) : une personne qui
    # resoumet le formulaire public un autre jour (doute, oubli d'avoir déjà
    # rempli, relance...) créait un dossier ENTIÈREMENT NEUF à chaque fois —
    # observé en prod : jusqu'à 9 dossiers dupliqués pour la même personne
    # en 2 mois (demande du 2026-10-23), avec les documents déjà envoyés
    # restant attachés à un vieux dossier devenu invisible parmi les
    # doublons. Le garde-fou des 30 secondes ci-dessus ne couvre que le
    # double-clic immédiat, pas une resoumission à distance.
    #
    # On réutilise donc l'inscription active existante pour (même email +
    # même formation) tant que son dossier n'est pas dans un état terminal
    # (termine/rejete) — sinon une vraie réinscription légitime (ex: stage
    # à refaire l'année suivante) resterait bloquée indéfiniment.
    if not payload.stage_id:
        existing_active = await db.inscriptions.find_one(
            {"student_email": payload.student_email.lower(), "formation_id": payload.formation_id, "status": "active"},
            {"_id": 0}, sort=[("created_at", -1)],
        )
        if existing_active and reinscription and existing_active.get("reinscription_cma") != reinscription:
            existing_active = None
        if existing_active:
            linked_dossier = await db.dossiers.find_one({"inscription_id": existing_active["id"]}, {"_id": 0, "status": 1})
            if not linked_dossier or linked_dossier.get("status") not in ("termine", "rejete"):
                return existing_active

    # Doublon = même personne, même formation ET même session — un
    # réinscription sur une AUTRE session (ex: repassage d'examen VTC sur un
    # nouveau créneau) n'est jamais bloquée, seule l'inscription à une
    # session déjà rejointe l'est (voir aussi PUT /inscriptions/{iid}/stage).
    stage_titre = None
    if payload.stage_id:
        stage = await db.stages.find_one({"id": payload.stage_id}, {"_id": 0})
        if not stage:
            raise HTTPException(status_code=404, detail="Session introuvable")
        if stage["formation_id"] != payload.formation_id:
            raise HTTPException(status_code=400, detail="Cette session ne correspond pas à la formation choisie")
        stage_titre = stage.get("formation_titre")
        duplicate = await db.inscriptions.find_one({
            "student_email": payload.student_email.lower(), "formation_id": payload.formation_id,
            "$or": [{"stage_id": payload.stage_id}, {"stage_choisi_id": payload.stage_id}], "status": "active",
        })
        if duplicate:
            raise HTTPException(status_code=409, detail="Cette personne est déjà inscrite à cette même session — pour une nouvelle tentative (ex: repassage d'examen), assignez-la plutôt à une autre session.")
        # Garde-fou de capacité au moment de l'écriture (pas seulement au
        # filtrage de GET /stages/public/available) — une place peut être
        # vendue en parallèle sur une plateforme externe (ex: Groupon pour
        # les stages de récupération de points), donc on ne fait jamais
        # confiance qu'au filtre affiché : on revérifie ici, juste avant de
        # créer l'inscription, que la session n'est ni verrouillée
        # ("complet") ni déjà à son quota (capacite_max).
        if stage.get("statut") == "complet":
            raise HTTPException(status_code=409, detail="Cette session est complète.")
        # Seuls les inscrits réglés (Payé / CPF validé) prennent une place
        # (2026-12-07, services/session_bilan.py).
        from services.session_bilan import places_prises
        nb_inscrits = await places_prises(payload.stage_id)
        if nb_inscrits + (stage.get("external_reserved") or 0) >= await _capacite(stage):
            raise HTTPException(status_code=409, detail="Cette session est complète.")

    naissance = _date_naissance(payload.date_naissance)
    if formation.get("category") == "CACES" and not naissance and not naissance_facultative and not await _staff_actif():
        raise HTTPException(status_code=400, detail="La date de naissance est obligatoire pour une formation CACES")

    user = await db.users.find_one({"email": payload.student_email.lower()})
    # Téléphone obligatoire (2026-12-09). Un agent qui inscrit un apprenant déjà
    # connu sans le ressaisir reprend celui de sa fiche.
    if not (payload.student_phone or "").strip() and (user or {}).get("phone") and await _staff_actif():
        phone = telephone_obligatoire(user["phone"])
    else:
        phone = telephone_obligatoire(payload.student_phone)
    if not user:
        user_id = str(uuid.uuid4())
        await db.users.insert_one({
            "id": user_id, "email": payload.student_email.lower(),
            "name": payload.student_name, "role": "etudiant",
            "phone": phone,
            # Fiche apprenant : même format que la saisie d'identité (JJ/MM/AAAA).
            **({"date_naissance": _jjmmaaaa(naissance)} if naissance else {}),
            "password_hash": hash_password(secrets.token_urlsafe(12)),
            "created_at": now_iso(), "active": True
        })
    else:
        user_id = user["id"]
        if not user.get("phone"):
            await db.users.update_one({"id": user_id}, {"$set": {"phone": phone}})
        # Jamais par-dessus une date déjà connue (formulaire public sans connexion).
        if naissance and not user.get("date_naissance"):
            await db.users.update_one({"id": user_id}, {"$set": {"date_naissance": _jjmmaaaa(naissance)}})

    # Un agent connecté qui inscrit quelqu'un sur place (depuis la page
    # Inscriptions) envoie son propre token même si la route reste publique
    # pour le formulaire du site — on le détecte pour savoir QUI a fait
    # l'inscription (colonne "Traité par" + bilan d'activité par employé),
    # sans jamais exiger d'authentification pour un visiteur du site public.
    acting_staff = agent or await get_optional_user(request)
    if acting_staff and acting_staff.get("role") == "etudiant":
        acting_staff = None

    insc_id = str(uuid.uuid4())
    inscription = {
        "id": insc_id, "formation_id": payload.formation_id,
        "formation_title": formation["title"], "category": formation["category"],
        "student_id": user_id, "student_name": payload.student_name,
        "student_email": payload.student_email.lower(), "student_phone": phone,
        **_nom_prenom(payload),
        # `price` envoyé par la page (ex: tarif promo Meta 179€) a priorité
        # sur le prix catalogue de la formation — sinon des pages comme
        # StageRecuperationPointsLanding.jsx annonçaient/trackaient 179€ côté
        # Meta Pixel tout en facturant réellement 200€, un vrai écart de prix
        # affiché vs facturé.
        # Formule choisie (formation à plusieurs prix) : son prix l'emporte.
        "price": (_formule(formation, payload.formule) or {}).get("prix")
                 or (payload.price if payload.price is not None else formation.get("price", 0)),
        "payment_status": "pending",
        "status": "active", "contact_status": "en_cours", "notes": payload.notes or "", "created_at": now_iso(),
        # Première note datée et signée (historique, voir add_inscription_note).
        "notes_history": [note_entry(payload.notes.strip(), acting_staff)] if (payload.notes or "").strip() else [],
        "source": payload.source or "", "landing_url": payload.landing_url or "",
        # `fbc` (cookie Meta Click ID) n'existe QUE si le visiteur est arrivé en
        # cliquant sur une pub Meta (voir lib/metaPixel.js synthesizeFbc, reconstruit
        # depuis ?fbclid= si le cookie n'a pas encore été posé) — sa seule présence
        # distingue donc de façon fiable une inscription "vient d'une pub Meta" d'une
        # inscription organique sur la même landing page, contrairement à `source`
        # qui identifie la page mais pas le canal d'arrivée réel.
        "from_meta_ads": bool(payload.fbc),
        "session": payload.session or "", "center": payload.center or "",
        "stage_id": payload.stage_id, "stage_titre": stage_titre,
        "cas_stage": cas_stage_valide(payload.cas_stage),
        "caces_categories": categories_selon_formule(
            _caces_categories(payload.caces_categories, formation), formation, payload.formule),
        **_champs_formule(formation, payload.formule),
        "financing_mode": payload.financing_mode or "",
        "date_naissance": naissance,
        **({"reinscription_cma": reinscription} if reinscription else {}),
        "utm_source": payload.utm_source or "", "utm_medium": payload.utm_medium or "",
        "utm_campaign": payload.utm_campaign or "", "utm_content": payload.utm_content or "",
        "utm_term": payload.utm_term or "",
    }
    if acting_staff:
        # Posé dès la création (pas seulement au premier changement de tag
        # commercial, voir update_inscription) — sinon la colonne "Traité
        # par" restait vide tant que personne n'avait encore touché au tag.
        inscription["created_by"] = acting_staff["id"]
        inscription["created_by_name"] = acting_staff.get("name")
        inscription["processed_by"] = acting_staff["id"]
    # Stage de récupération de points réservé sur le site : pas dans la
    # session tant que le paiement n'est pas reçu (2026-11-27).
    from services.reservations_non_payees import reservation_non_payee
    if inscription.get("stage_id") and reservation_non_payee(inscription):
        inscription["stage_choisi_id"], inscription["stage_choisi_titre"] = inscription["stage_id"], inscription["stage_titre"]
        inscription["stage_id"] = inscription["stage_titre"] = None
    await db.inscriptions.insert_one(inscription)
    # Vraie origine (demande du 2026-11-24) : un prospect Meta déjà connu qui
    # s'inscrit sur place ou par un autre canal reste compté comme venant de Meta.
    from services.meta_rapprochement import rapprocher_inscription
    await rapprocher_inscription(inscription, acting_staff)
    # Demande de rappel de la même personne encore ouverte : close, elle
    # s'est inscrite (2026-11-26, voir services/rappels_inscriptions.py).
    from services.rappels_inscriptions import cloturer_rappels_inscrit
    await cloturer_rappels_inscrit(inscription, acting_staff)
    if acting_staff:
        await log_action(acting_staff, "inscription_creee", "inscription", insc_id, {
            "student_name": payload.student_name, "formation_title": formation["title"],
            "mode": "sur_place" if payload.source == "admin_walkin" else (payload.source or ""),
        })

    dossier_id = str(uuid.uuid4())
    trello_card = await TrelloService.create_card(
        name=f"{payload.student_name} - {formation['title']}",
        desc=f"Formation: {formation['title']}\nCatégorie: {formation['category']}\nEmail: {payload.student_email}\nTéléphone: {phone}",
        list_name="Nouveau"
    )
    dossier = {
        "id": dossier_id, "inscription_id": insc_id, "student_id": user_id,
        "formation_id": payload.formation_id, "formation_title": formation["title"],
        "category": formation["category"], "student_name": payload.student_name,
        **_nom_prenom(payload),
        "student_email": payload.student_email.lower(),
        "cas_stage": cas_stage_valide(payload.cas_stage),
        "status": "nouveau", "notes": "", "assigned_to": None,
        "documents_requis": formation.get("documents_requis", []),
        "trello_card_id": trello_card["id"] if trello_card else None,
        "trello_card_url": trello_card.get("shortUrl") if trello_card else None,
        "documents": [], "created_at": now_iso(), "updated_at": now_iso()
    }
    await db.dossiers.insert_one(dossier)

    await trigger_n8n("inscription", {
        "inscription_id": insc_id, "dossier_id": dossier_id,
        "student_email": payload.student_email, "formation": formation["title"]
    })
    await send_email(
        payload.student_email,
        f"Confirmation d'inscription - {formation['title']}",
        f"<p>Bonjour {payload.student_name},</p><p>Votre inscription à <b>{formation['title']}</b> a bien été enregistrée. Nous vous contactons sous 24h pour la suite.</p><p>TDL Formation</p>"
    )
    # Une inscription faite par l'équipe (sur place, centre d'appel...) ne
    # demande pas d'alerte : le dossier reste dans le récap du matin.
    if is_public_inscription(inscription):
        await notify_public_inscription(inscription)

    # Destinataires choisis par l'admin (Paramètres → Email) : à TOUTE
    # nouvelle inscription, y compris celles saisies par l'équipe elle-même
    # (contrairement à notify_public_inscription ci-dessus) — demande du
    # 2026-12-04.
    await notify_custom_inscription_recipients(inscription)

    # Signal "nouveau prospect" pour Meta (Pixel côté navigateur + CAPI ici,
    # dédupliqués via le même event_id) — avant cet ajout, seul le formulaire
    # secondaire "être rappelé" envoyait un évènement Lead : la quasi-totalité
    # des vraies inscriptions (le signal le plus fort) restait invisible pour
    # l'algorithme de ciblage Meta, faussant les audiences/optimisations.
    try:
        await send_capi_event(
            "Lead",
            event_id=payload.event_id,
            email=payload.student_email, phone=phone,
            custom_data={"content_name": payload.source or "inscription_formation", "value": formation.get("price", 0), "currency": "EUR"},
            event_source_url=payload.landing_url,
            client_ip_address=None if request is None else (
                (request.headers.get("x-forwarded-for") or "").split(",")[0].strip() or (request.client.host if request.client else None)),
            client_user_agent=None if request is None else request.headers.get("user-agent"),
            fbc=payload.fbc, fbp=payload.fbp, external_id=insc_id,
        )
    except Exception:
        # Le tracking marketing ne doit jamais faire échouer une inscription.
        pass

    inscription.pop("_id", None)
    dossier.pop("_id", None)
    # Prospect correspondant → « En cours d'inscription » (services/lead_inscription_sync.py).
    from services.lead_inscription_sync import synchroniser_inscription
    await synchroniser_inscription(insc_id)
    return {"inscription": inscription, "dossier": dossier}


@router.get("/students")
async def list_students(finalized_only: bool = True, user: dict = Depends(require_role(*ROLES_DOSSIERS_MGMT))):
    """Vue d'ensemble des apprenants (users role=etudiant) pour la page
    Apprenants du dashboard — chaque étudiant enrichi de ses inscriptions et
    du statut de son dossier le plus récent, pour éviter d'avoir à croiser
    manuellement /inscriptions et /dossiers."""
    students = await db.users.find({"role": "etudiant"}, {"_id": 0, "password_hash": 0}).sort("created_at", -1).to_list(5000)
    student_ids = [s["id"] for s in students]

    inscriptions = await db.inscriptions.find(
        {"student_id": {"$in": student_ids}}, {"_id": 0}
    ).sort("created_at", -1).to_list(10000)
    dossiers = await db.dossiers.find(
        {"student_id": {"$in": student_ids}}, {"_id": 0}
    ).sort("created_at", -1).to_list(10000)

    inscriptions_by_student = {}
    for i in inscriptions:
        inscriptions_by_student.setdefault(i["student_id"], []).append(i)
    dossiers_by_student = {}
    for d in dossiers:
        dossiers_by_student.setdefault(d["student_id"], []).append(d)

    # Sessions liées aux dernières inscriptions — pour savoir, par apprenant,
    # si sa session est terminée depuis 24h (bouton "Envoyer l'attestation"
    # côté page Apprenants, voir send_attestation_manual ci-dessous).
    stage_ids = {i[0]["stage_id"] for i in inscriptions_by_student.values() if i and i[0].get("stage_id")}
    stages_by_id = {}
    if stage_ids:
        for st in await db.stages.find({"id": {"$in": list(stage_ids)}}, {"_id": 0, "id": 1, "date_debut": 1, "date_fin": 1, "lieu_ville": 1}).to_list(1000):
            stages_by_id[st["id"]] = st

    result = []
    for s in students:
        my_inscriptions = inscriptions_by_student.get(s["id"], [])
        my_dossiers = dossiers_by_student.get(s["id"], [])
        latest_dossier = my_dossiers[0] if my_dossiers else None
        latest_insc = my_inscriptions[0] if my_inscriptions else None
        latest_stage = stages_by_id.get(latest_insc.get("stage_id")) if latest_insc else None
        hours_since_end = _hours_since_end(latest_stage) if latest_stage else None
        # Une inscription "vraiment finalisée" = tag commercial "finalisee"
        # (voir CONTACT_STATUS_LABEL côté frontend) OU dossier administratif
        # déjà "complet" (ou au-delà : soumis_ants/termine) — un dossier
        # complet signifie que toutes les pièces sont réunies et validées,
        # donc l'inscription est bien finalisée même si l'agent n'a pas
        # explicitement posé le tag commercial "finalisee" sur l'inscription.
        is_finalized = bool(
            (latest_insc and latest_insc.get("contact_status") == "finalisee")
            or (latest_dossier and latest_dossier.get("status") in ("complet", "soumis_ants", "termine"))
        )
        if finalized_only and not is_finalized:
            continue
        # Un agent téléphonique ne gère pas le SSIAP (équipe dédiée séparée) —
        # voir effective_assigned_categories. On exclut sur la catégorie de la
        # dernière inscription, celle affichée dans la colonne "Catégorie".
        student_categories = {i.get("category") for i in my_inscriptions if i.get("category")}
        allowed = effective_assigned_categories(user)
        if allowed and not (student_categories & set(allowed)):
            continue
        result.append({
            **s,
            "inscriptions_count": len(my_inscriptions),
            "formations": [i["formation_title"] for i in my_inscriptions],
            "categories": sorted({i["category"] for i in my_inscriptions if i.get("category")}),
            "payment_status": my_inscriptions[0]["payment_status"] if my_inscriptions else None,
            "cma": latest_insc.get("cma") if latest_insc else None,
            "cpf": latest_insc.get("cpf") if latest_insc else None,
            "cpf_titulaire": latest_insc.get("cpf_titulaire") if latest_insc else None,
            "cma_dossier_number": latest_insc.get("cma_dossier_number") if latest_insc else None,
            "contact_status": latest_insc.get("contact_status") if latest_insc else None,
            "category": latest_insc.get("category") if latest_insc else None,
            "session_month": (latest_stage.get("date_debut", "")[:7] if latest_stage and latest_stage.get("date_debut") else None),
            "lieu_ville": ((latest_stage.get("lieu_ville") if latest_stage else None) or (latest_insc.get("center") if latest_insc else None)),
            "inscription_status": my_inscriptions[0]["status"] if my_inscriptions else None,
            "dossier_id": latest_dossier["id"] if latest_dossier else None,
            "dossier_status": latest_dossier["status"] if latest_dossier else None,
            "last_inscription_at": my_inscriptions[0]["created_at"] if my_inscriptions else None,
            "last_inscription_id": latest_insc["id"] if latest_insc else None,
            "last_stage_date_fin": latest_stage.get("date_fin") if latest_stage else None,
            "attestation_already_sent": bool(latest_insc and latest_insc.get("attestation_auto_sent_at")),
            # 24h après la fin de la dernière session (voir incident du
            # 18/09/2026, services/candidate_automation.py) — le bouton
            # d'envoi manuel n'est activable côté écran que si True, et
            # l'API refait la même vérification de toute façon.
            "attestation_sendable": hours_since_end is not None and hours_since_end >= 24,
        })
    return result


@router.post("/students/{sid}/login-link")
async def get_student_login_link(sid: str, user: dict = Depends(require_role(*ROLES_DOSSIERS_MGMT))):
    """Génère un lien de connexion à usage unique (réutilise le mécanisme de
    réinitialisation de mot de passe) — utilisé par la page Apprenants pour
    joindre un accès direct à l'espace apprenant dans l'email de demande de
    documents, sans que l'agent ait à connaître ou transmettre un mot de
    passe."""
    student = await db.users.find_one({"id": sid, "role": "etudiant"}, {"_id": 0, "id": 1})
    if not student:
        raise HTTPException(status_code=404, detail="Apprenant introuvable")
    token = await create_reset_token(sid)
    return {"url": f"{PUBLIC_FRONTEND_URL}/reset-password?token={token}"}


async def _delete_student_cascade(uid: str) -> None:
    """Supprime le compte apprenant et tout ce qui lui est directement
    rattaché (inscriptions, dossiers) — les documents/générés déposés en
    stockage ne sont pas purgés (peu de volume, coût de suppression
    disproportionné face au risque de perte accidentelle)."""
    await db.inscriptions.delete_many({"student_id": uid})
    await db.dossiers.delete_many({"student_id": uid})
    await db.users.delete_one({"id": uid, "role": "etudiant"})


@router.delete("/students/{uid}")
async def delete_student(uid: str, user: dict = Depends(require_role(*ROLES_DOSSIERS_MGMT))):
    existing = await db.users.find_one({"id": uid, "role": "etudiant"}, {"_id": 0, "id": 1})
    if not existing:
        raise HTTPException(status_code=404, detail="Apprenant introuvable")
    await _delete_student_cascade(uid)
    return {"ok": True}


@router.post("/students/bulk-delete")
async def bulk_delete_students(payload: BulkIdsIn, user: dict = Depends(require_role(*ROLES_DOSSIERS_MGMT))):
    deleted = 0
    for uid in payload.ids:
        existing = await db.users.find_one({"id": uid, "role": "etudiant"}, {"_id": 0, "id": 1})
        if existing:
            await _delete_student_cascade(uid)
            deleted += 1
    return {"deleted": deleted}


@router.post("/students/bulk-email")
async def bulk_email_students(payload: BulkEmailIn, user: dict = Depends(require_role(*ROLES_DOSSIERS_MGMT))):
    if not payload.subject.strip() or not payload.message.strip():
        raise HTTPException(status_code=400, detail="Objet et message sont requis")
    students = await db.users.find(
        {"id": {"$in": payload.ids}, "role": "etudiant"}, {"_id": 0, "id": 1, "email": 1, "name": 1}
    ).to_list(500)
    html_body = render_branded_email(payload.message, None, None)
    cc = [e for e in {user.get("email"), "tdlparisformation@gmail.com"} if e]
    sent = 0
    for s in students:
        if not s.get("email"):
            continue
        log = await send_email(s["email"], payload.subject.strip(), html_body, extra={"sent_by": user["id"], "bulk_compose": True}, cc=cc)
        if log["status"] in ("sent", "mocked"):
            sent += 1
    return {"sent": sent, "total": len(students)}


@router.post("/students/bulk-notify-attestation")
async def bulk_notify_attestation(payload: BulkAttestationIn, user: dict = Depends(require_role(*ROLES_DOSSIERS_MGMT))):
    """Déclenche la notification « attestation disponible » (voir
    routers/stage_attestations.py) pour chaque dossier sélectionné, en
    ignorant silencieusement ceux qui ne sont pas éligibles (autre catégorie,
    stage pas encore terminé...) plutôt que de faire échouer tout le lot."""
    from routers.stage_attestations import notify_attestation_available

    notified, skipped = 0, []
    for dossier_id in payload.dossier_ids:
        try:
            await notify_attestation_available(dossier_id, user)
            notified += 1
        except HTTPException as e:
            skipped.append({"dossier_id": dossier_id, "reason": e.detail})
    return {"notified": notified, "skipped": skipped}


@router.post("/students/{inscription_id}/send-attestation")
async def send_attestation_manual(inscription_id: str, user: dict = Depends(require_role(*ROLES_DOSSIERS_MGMT))):
    """Envoi manuel de l'attestation de fin de formation (toutes formations,
    pas seulement "récupération de points" — voir bulk_notify_attestation
    ci-dessus pour ce cas-là, distinct). Bouton disponible depuis la page
    Apprenants — voir services/candidate_automation.send_attestation_manual
    pour la règle des 24h après la fin de session, appliquée ici aussi (le
    bouton désactivé côté écran n'est qu'un confort, jamais la seule
    protection)."""
    from services.candidate_automation import send_attestation_manual as _send

    try:
        return await _send(inscription_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/students/bulk-attestations-zip")
async def bulk_download_attestations(dossier_ids: str, user: dict = Depends(require_role(*ROLES_DOSSIERS_MGMT))):
    """Zip des attestations de stage (signée si déjà signée par l'apprenant,
    sinon générée à blanc pour impression papier ou signature sur place sur
    la plateforme) pour chaque dossier sélectionné — dossier_ids = ids
    séparés par des virgules."""
    from routers.generated_docs import _generate_stage_recup_copy

    ids = [d.strip() for d in dossier_ids.split(",") if d.strip()]
    if not ids:
        raise HTTPException(status_code=400, detail="Aucun dossier sélectionné")

    buf = io.BytesIO()
    included = 0
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for dossier_id in ids:
            dossier = await db.dossiers.find_one({"id": dossier_id}, {"_id": 0})
            if not dossier or dossier.get("category") != "PERMIS":
                continue
            try:
                if dossier.get("attestation_pdf_path"):
                    from core.storage import get_object
                    pdf_bytes, _ = await get_object(dossier["attestation_pdf_path"])
                else:
                    pdf_bytes = await _generate_stage_recup_copy(dossier)
            except Exception:
                continue
            name = _SAFE_NAME_RE.sub("", dossier.get("student_name") or dossier_id)
            zf.writestr(f"Attestation_{name}.pdf", pdf_bytes)
            included += 1

    if included == 0:
        raise HTTPException(status_code=404, detail="Aucune attestation disponible pour ces dossiers")

    return Response(
        content=buf.getvalue(), media_type="application/zip",
        headers={"Content-Disposition": 'attachment; filename="Attestations.zip"'},
    )


def _formule(formation: dict, cle: Optional[str], strict: bool = False) -> Optional[dict]:
    """Formule choisie ; sans choix (ou choix inconnu), la première formule
    — sauf `strict`. None si la formation n'a qu'un prix."""
    formules = formation.get("formules") or []
    if not formules:
        return None
    trouvee = next((f for f in formules if f.get("cle") == cle), None)
    return trouvee if (trouvee or strict) else formules[0]


def _champs_formule(formation: dict, cle: Optional[str]) -> dict:
    f = _formule(formation, cle)
    if not f:
        return {}
    return {"formule": f["cle"], "formule_libelle": f.get("libelle"), "elearning_tier": f.get("elearning_tier")}


@router.get("/inscriptions")
async def list_inscriptions(user: dict = Depends(require_role(*ROLES_DOSSIERS_MGMT))):
    from services.reservations_non_payees import reservation_non_payee
    query = {}
    allowed = effective_assigned_categories(user)
    if allowed:
        query["category"] = {"$in": allowed}
    items = await db.inscriptions.find(query, {"_id": 0}).sort("created_at", -1).to_list(1000)
    dossiers = await db.dossiers.find(
        {"inscription_id": {"$in": [i["id"] for i in items]}},
        {"_id": 0, "id": 1, "inscription_id": 1, "status": 1},
    ).to_list(1000)
    by_inscription = {d["inscription_id"]: d for d in dossiers}
    # Qui a traité chaque inscription (voir `processed_by` posé dans
    # update_inscription ci-dessous) — pour la colonne "Traité par" et le
    # récap du nombre d'inscriptions traitées par agent côté frontend.
    processed_by_ids = {i["processed_by"] for i in items if i.get("processed_by")}
    staff_by_id = {}
    if processed_by_ids:
        staff = await db.users.find({"id": {"$in": list(processed_by_ids)}}, {"_id": 0, "id": 1, "name": 1}).to_list(500)
        staff_by_id = {s["id"]: s.get("name", "") for s in staff}
    # Mois de la session de formation affectée — pour le filtre par mois côté
    # frontend (Inscriptions/Apprenants), distinct du mois de création de
    # l'inscription elle-même.
    stage_ids = {i.get("stage_id") or i.get("stage_choisi_id") for i in items if i.get("stage_id") or i.get("stage_choisi_id")}
    stages_by_id = {}
    if stage_ids:
        stages = await db.stages.find({"id": {"$in": list(stage_ids)}}, {"_id": 0, "id": 1, "date_debut": 1, "lieu_ville": 1}).to_list(len(stage_ids))
        stages_by_id = {s["id"]: s for s in stages}
    for i in items:
        d = by_inscription.get(i["id"])
        i["dossier_id"] = d["id"] if d else None
        i["dossier_status"] = d["status"] if d else None
        i["processed_by_name"] = staff_by_id.get(i.get("processed_by"))
        stage = stages_by_id.get(i.get("stage_id") or i.get("stage_choisi_id"))
        i["session_month"] = (stage["date_debut"][:7] if stage and stage.get("date_debut") else None)
        # Lieu de la formation (Épinay-sur-Seine / Creil...) — repris de la
        # session affectée en priorité (toujours à jour), sinon du champ
        # `center` saisi à la création (ex: import Excel VTC/Taxi) pour les
        # inscriptions pas encore affectées à une session précise.
        i["lieu_ville"] = (stage.get("lieu_ville") if stage else None) or i.get("center")
        # Stage réservé sur le site, pas encore payé : place libérée 24 h
        # avant la session s'il n'est pas réglé (2026-11-27).
        i["reservation_non_payee"] = bool(i.get("stage_choisi_id")) and reservation_non_payee(i)
    return items


@router.get("/inscriptions/{iid}")
async def get_inscription(iid: str, user: dict = Depends(require_role(*ROLES_DOSSIERS_MGMT))):
    """Utilisé par la page de confirmation de paiement (inscription sur place
    par un agent, voir POST /payments/checkout + PaiementConfirmation.jsx)
    pour vérifier l'état du paiement après le retour de Stripe."""
    inscription = await db.inscriptions.find_one({"id": iid}, {"_id": 0})
    if not inscription:
        raise HTTPException(status_code=404, detail="Inscription introuvable")
    return inscription


@router.get("/inscriptions/{iid}/public-status")
async def get_inscription_public_status(iid: str):
    """Équivalent public (sans authentification) de GET /inscriptions/{iid}, réduit au
    strict statut de paiement - utilisé par le tunnel public (PublicInscription.jsx,
    StripeCheckout.jsx) au retour de Stripe pour confirmer le paiement côté serveur
    plutôt que de faire confiance à ?paiement=succes dans l'URL (30/11/2026 - un
    paramètre d'URL seul peut être fabriqué à la main ou rester affiché malgré un
    paiement différé finalement refusé). L'id d'inscription (UUID) n'est connu que du
    candidat qui vient de payer - comme pour success_url, aucune autre donnée que le
    statut n'est exposée ici."""
    inscription = await db.inscriptions.find_one({"id": iid}, {"_id": 0, "payment_status": 1})
    if not inscription:
        raise HTTPException(status_code=404, detail="Inscription introuvable")
    return {"payment_status": inscription.get("payment_status")}


_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[a-z]{2,}$", re.I)


async def _changer_email_eleve(insc: dict, nouvel: str, user: dict) -> None:
    """Nouvel email de l'élève (2026-12-01) : reporté partout où l'ancien
    sert — son compte élève, ses autres inscriptions, ses dossiers et ses
    examens CACES — pour que les emails (résultats, carte, convocations…)
    partent à la bonne adresse."""
    from services.email import is_placeholder_email
    if not _EMAIL_RE.match(nouvel) or is_placeholder_email(nouvel):
        raise HTTPException(status_code=400, detail="Adresse email invalide")
    sid = insc.get("student_id")
    autre = await db.users.find_one({"email": nouvel}, {"_id": 0, "id": 1, "name": 1, "role": 1})
    if autre and autre.get("id") != sid:
        raise HTTPException(status_code=400, detail=(
            f"Cet email est déjà utilisé par le compte de {autre.get('name') or 'quelqu’un d’autre'} "
            f"({autre.get('role')}) : impossible de l'attribuer à cet élève."))
    ancien = insc.get("student_email") or ""
    if sid:
        await db.users.update_one({"id": sid, "role": "etudiant"}, {"$set": {"email": nouvel, "updated_at": now_iso()}})
        filtre = {"student_id": sid}
    else:
        filtre = {"id": insc["id"]}
    await db.inscriptions.update_many(filtre, {"$set": {"student_email": nouvel, "updated_at": now_iso()}})
    if sid:
        await db.dossiers.update_many({"student_id": sid}, {"$set": {"student_email": nouvel}})
        await db.caces_exam_attempts.update_many({"student_id": sid}, {"$set": {"student_email": nouvel}})
    await log_action(user, "inscription_email_modifie", "inscription", insc["id"], {
        "student_name": insc.get("student_name"), "ancien": ancien, "nouveau": nouvel})


@router.put("/inscriptions/{iid}")
async def update_inscription(iid: str, payload: InscriptionUpdate, user: dict = Depends(require_role(*ROLES_DOSSIERS_MGMT))):
    existing = await db.inscriptions.find_one({"id": iid}, {"_id": 0})
    if not existing:
        raise HTTPException(status_code=404, detail="Inscription introuvable")
    update = {k: v for k, v in payload.model_dump().items() if v is not None}
    if not update:
        raise HTTPException(status_code=400, detail="Aucune modification fournie")
    if "student_email" in update:
        nouvel = update["student_email"].strip().lower()
        if nouvel == (existing.get("student_email") or "").lower():
            update.pop("student_email")
        else:
            await _changer_email_eleve(existing, nouvel, user)
            update["student_email"] = nouvel
    if "formule" in update:
        # Changement de formule (2026-11-30) : le prix suit tant que
        # l'inscription n'est pas payée.
        formation = await db.formations.find_one({"id": existing.get("formation_id")}, {"_id": 0, "formules": 1}) or {}
        if not _formule(formation, update["formule"], strict=True):
            raise HTTPException(status_code=400, detail="Formule inconnue pour cette formation")
        update.update(_champs_formule(formation, update["formule"]))
        if existing.get("payment_status") not in ("paid", "cpf_valide") and "price" not in update:
            update["price"] = _formule(formation, update["formule"])["prix"]
    if "cas_stage" in update:
        if not cas_stage_valide(update["cas_stage"]):
            raise HTTPException(status_code=400, detail="Cas de stage inconnu")
        if update["cas_stage"] == existing.get("cas_stage"):
            update.pop("cas_stage")
        else:
            # L'attestation lit le cas sur le dossier : on garde les deux alignés.
            await db.dossiers.update_many({"inscription_id": iid}, {"$set": {"cas_stage": update["cas_stage"]}})
            await log_action(user, "inscription_cas_stage", "inscription", iid, {
                "student_name": existing.get("student_name"), "cas_stage": update["cas_stage"]})
    if "caces_categories" in update:
        update["caces_categories"] = _caces_categories(update["caces_categories"], {"category": "CACES"}) or []
        if update["caces_categories"] != (existing.get("caces_categories") or []):
            await log_action(user, "inscription_caces_categories", "inscription", iid, {
                "student_name": existing.get("student_name"), "categories": update["caces_categories"]})
    # Note modifiée par l'ancien champ texte : ajoutée à l'historique signé.
    if "notes" in update and update["notes"].strip() and update["notes"].strip() != (existing.get("notes") or "").strip():
        update["notes"] = update["notes"].strip()
        update["notes_history"] = _historique_notes(existing) + [note_entry(update["notes"], user)]
        update["notes_updated_at"] = update["notes_history"][-1]["at"]
        update["notes_updated_by_name"] = user.get("name", "")
    elif "notes" in update:
        update.pop("notes")
    update["updated_at"] = now_iso()
    # `contact_status` est le signal qu'un membre de l'équipe vient de traiter
    # cette inscription (relance, tag prospect non qualifié, finalisation...)
    # — tracé pour la page Activité et la récompense des 50 dossiers traités
    # (voir services/staff_notify.py::check_dossier_milestone).
    if "contact_status" in update:
        update["processed_by"] = user["id"]
        await log_action(user, "dossier_traite", "inscription", iid, {
            "contact_status": update.get("contact_status"), "student_name": existing.get("student_name"),
        })
    await db.inscriptions.update_one({"id": iid}, {"$set": update})
    if update.get("payment_status") in ("paid", "cpf_valide") and existing.get("payment_status") not in ("paid", "cpf_valide"):
        from services.reservations_non_payees import placer_apres_paiement
        from services.candidate_automation import convoquer_apres_paiement
        # Déjà dans une session : la convocation retenue part maintenant.
        if not await placer_apres_paiement(iid):
            await convoquer_apres_paiement(iid)
        # Accès Brain (TDL Brain) niveau standard pour les élèves VTC/Taxi
        # présentiel dès que le paiement est reçu ou le CPF validé (30/11/2026,
        # voir services/elearning_access.py) - best-effort, ne bloque jamais la
        # mise à jour du statut de paiement.
        from services.elearning_access import grant_standard_brain_access
        await grant_standard_brain_access({**existing, **update})
    if "contact_status" in update:
        try:
            await check_dossier_milestone(user["id"])
        except Exception:
            pass
        # Quand l'agent marque l'inscription "finalisée" côté commercial, on
        # sort automatiquement le dossier lié du statut "nouveau" (équivalent
        # du clic manuel sur "Traiter") — sinon le dossier reste bloqué sur le
        # bouton "Traiter" dans la colonne Traitement alors que l'inscription
        # est déjà finalisée.
        if update.get("contact_status") == "finalisee":
            dossier = await db.dossiers.find_one({"inscription_id": iid}, {"_id": 0, "id": 1, "status": 1})
            if dossier and dossier.get("status") == "nouveau":
                await db.dossiers.update_one({"id": dossier["id"]}, {"$set": {"status": "en_verification", "updated_at": now_iso()}})
    # Payée / CPF validé → prospect « Inscrit » (et l'inverse).
    if {"payment_status", "contact_status", "student_email", "student_phone"} & set(update):
        from services.lead_inscription_sync import synchroniser_inscription
        await synchroniser_inscription(iid)
    return await db.inscriptions.find_one({"id": iid}, {"_id": 0})


# ---------------------------------------------------------------------------
# Notes de suivi d'une inscription (demande du 2026-11-26) : historique daté
# et signé comme pour les prospects (leads.notes_history). `notes` garde la
# dernière note, affichée dans la liste.
# ---------------------------------------------------------------------------

class InscriptionNoteIn(BaseModel):
    text: str


def _historique_notes(insc: dict) -> List[dict]:
    """Historique des notes ; une ancienne note sans historique (saisie avant
    le 2026-11-26) devient la première entrée, datée de l'inscription."""
    hist = list(insc.get("notes_history") or [])
    if not hist and (insc.get("notes") or "").strip():
        hist.append({"id": "origine", "text": insc["notes"], "at": insc.get("notes_updated_at") or insc.get("created_at"),
                     "by_name": insc.get("created_by_name") or "Inscription en ligne"})
    return hist


def note_entry(text: str, user: Optional[dict]) -> dict:
    return {"id": str(uuid.uuid4()), "text": text, "at": now_iso(),
            "by_id": (user or {}).get("id"), "by_name": (user or {}).get("name") or "Inscription en ligne"}


@router.get("/inscriptions/{iid}/notes")
async def list_inscription_notes(iid: str, user: dict = Depends(require_role(*ROLES_DOSSIERS_MGMT))):
    insc = await db.inscriptions.find_one({"id": iid}, {"_id": 0, "notes": 1, "notes_history": 1, "created_at": 1,
                                                     "created_by_name": 1, "notes_updated_at": 1})
    if not insc:
        raise HTTPException(status_code=404, detail="Inscription introuvable")
    return _historique_notes(insc)


@router.get("/inscriptions/{iid}/notes-liees")
async def inscription_notes_liees(iid: str, user: dict = Depends(require_role(*ROLES_DOSSIERS_MGMT))):
    """Notes de la même personne écrites ailleurs (prospect, rendez-vous,
    rappels, autres inscriptions) — services/notes_liees.py, 2026-12-16."""
    from services.notes_liees import notes_de_l_inscription
    notes = await notes_de_l_inscription(iid)
    if notes is None:
        raise HTTPException(status_code=404, detail="Inscription introuvable")
    return [n for n in notes if not (n["source"] == "inscription" and n.get("ref") == iid)]


@router.post("/inscriptions/{iid}/notes")
async def add_inscription_note(iid: str, payload: InscriptionNoteIn, user: dict = Depends(require_role(*ROLES_DOSSIERS_MGMT))):
    text = payload.text.strip()
    if not text:
        raise HTTPException(status_code=400, detail="La note est vide")
    insc = await db.inscriptions.find_one({"id": iid}, {"_id": 0})
    if not insc:
        raise HTTPException(status_code=404, detail="Inscription introuvable")
    hist = _historique_notes(insc) + [note_entry(text, user)]
    await db.inscriptions.update_one({"id": iid}, {"$set": {
        "notes_history": hist, "notes": text, "notes_updated_at": hist[-1]["at"], "notes_updated_by_name": user.get("name", ""),
        "updated_at": now_iso()}})
    await log_action(user, "inscription_note", "inscription", iid, {"student_name": insc.get("student_name"), "note": text})
    return hist


@router.put("/inscriptions/{iid}/notes/{note_id}")
async def edit_inscription_note(iid: str, note_id: str, payload: InscriptionNoteIn, user: dict = Depends(require_role(*ROLES_DOSSIERS_MGMT))):
    """Corrige une note : le texte change, l'auteur et l'heure d'origine
    restent, la modification est signée (edited_at / edited_by_name)."""
    text = payload.text.strip()
    if not text:
        raise HTTPException(status_code=400, detail="La note est vide")
    insc = await db.inscriptions.find_one({"id": iid}, {"_id": 0})
    if not insc:
        raise HTTPException(status_code=404, detail="Inscription introuvable")
    hist = _historique_notes(insc)
    note = next((n for n in hist if n.get("id") == note_id), None)
    if not note:
        raise HTTPException(status_code=404, detail="Note introuvable")
    if note["text"] != text:
        note.update({"text": text, "edited_at": now_iso(), "edited_by_name": user.get("name", "")})
    upd = {"notes_history": hist, "updated_at": now_iso()}
    if hist[-1] is note:
        upd["notes"] = text
    await db.inscriptions.update_one({"id": iid}, {"$set": upd})
    await log_action(user, "inscription_note_modifiee", "inscription", iid, {"student_name": insc.get("student_name"), "note": text})
    return hist


@router.put("/inscriptions/{iid}/stage")
async def assign_inscription_stage(iid: str, payload: StageAssignIn, user: dict = Depends(require_role(*ROLES_DOSSIERS_MGMT))):
    """Affecte (ou réaffecte, ou retire) la session de stage d'une
    inscription — couvre à la fois « pas encore affecté à une session » et
    « reprogrammer sur une autre session » (ex: repassage d'examen VTC sur un
    nouveau créneau : on ne recrée pas d'inscription, on réaffecte
    celle-ci)."""
    inscription = await db.inscriptions.find_one({"id": iid}, {"_id": 0})
    if not inscription:
        raise HTTPException(status_code=404, detail="Inscription introuvable")

    stage_titre = None
    # Session déjà terminée (2026-12-10) : rattrapage d'un inscrit oublié,
    # venu sur place sans être saisi. Placé directement (pas de quota, pas
    # d'attente de paiement) et sans convocation.
    session_passee = False
    if payload.stage_id:
        stage = await db.stages.find_one({"id": payload.stage_id}, {"_id": 0})
        if not stage:
            raise HTTPException(status_code=404, detail="Session introuvable")
        from core.paris import aujourd_hui_iso
        session_passee = (stage.get("date_fin") or stage.get("date_debut") or "9999")[:10] < aujourd_hui_iso()
        if stage["formation_id"] != inscription["formation_id"]:
            raise HTTPException(status_code=400, detail="Cette session ne correspond pas à la formation de cette inscription")
        stage_titre = stage.get("formation_titre")
        duplicate = await db.inscriptions.find_one({
            "id": {"$ne": iid}, "student_email": inscription["student_email"], "formation_id": inscription["formation_id"],
            "stage_id": payload.stage_id, "status": "active",
        })
        if duplicate:
            raise HTTPException(status_code=409, detail="Cette personne est déjà inscrite à cette session")
        # Même garde-fou de capacité que la création publique — sauf si
        # l'inscription est déjà sur CETTE session (simple ré-enregistrement,
        # ne doit jamais être bloqué par son propre compte).
        # Un inscrit pas encore réglé ne prend pas de place (2026-12-07) : il
        # peut rejoindre une session pleine, en attente, sans la bloquer.
        from services.session_bilan import place_prise, places_prises
        if inscription.get("stage_id") != payload.stage_id and place_prise(inscription) and not session_passee:
            if stage.get("statut") == "complet":
                raise HTTPException(status_code=409, detail="Cette session est complète — déverrouillez-la d'abord si vous voulez vraiment y affecter ce candidat.")
            nb_inscrits = await places_prises(payload.stage_id, sauf_inscription=iid)
            if nb_inscrits + (stage.get("external_reserved") or 0) >= await _capacite(stage):
                raise HTTPException(status_code=409, detail=f"Cette session est à son quota ({await _capacite(stage)} places, dont {stage.get('external_reserved') or 0} réservée(s) ailleurs) — augmentez la capacité ou choisissez une autre session.")

    from services.reservations_non_payees import reservation_non_payee
    if reservation_non_payee(inscription) and payload.stage_id and not session_passee:
        # Pas encore payé : on change seulement la session choisie ; la
        # personne y entrera au passage à « Payé ».
        await db.inscriptions.update_one({"id": iid}, {"$set": {
            "stage_choisi_id": payload.stage_id, "stage_choisi_titre": stage_titre, "stage_id": None, "stage_titre": None,
            "en_attente_placement": False, "updated_at": now_iso()}})
        return await db.inscriptions.find_one({"id": iid}, {"_id": 0})
    upd = {"stage_id": payload.stage_id, "stage_titre": stage_titre, "updated_at": now_iso()}
    if payload.stage_id:
        upd["en_attente_placement"] = False
    else:
        upd.update({"stage_choisi_id": None, "stage_choisi_titre": None})
    await db.inscriptions.update_one({"id": iid}, {"$set": upd})
    if session_passee and inscription.get("stage_id") != payload.stage_id:
        await log_action(user, "inscription_ajout_session_passee", "inscription", iid, {
            "student_name": inscription.get("student_name"), "stage_id": payload.stage_id,
            "stage_titre": stage_titre, "date_debut": stage.get("date_debut"),
        })
        return await db.inscriptions.find_one({"id": iid}, {"_id": 0})

    # Envoyer la convocation immédiatement à l'affectation plutôt que
    # d'attendre la relance automatique J-7 (voir send_convocations dans
    # services/candidate_automation.py) — sans ça, un candidat affecté
    # manuellement à une session par le staff ne reçoit sa convocation que
    # 7 jours avant le stage, ce qui n'a pas de sens quand l'affectation a
    # lieu bien avant. On ne marque `convocation_sent_at` que dans ce cas
    # pour éviter un double envoi par la relance automatique.
    # Pas de convocation sans paiement « Payé » (règle du 2026-11-30) : elle
    # partira automatiquement au passage à « Payé ».
    from services.reservations_non_payees import paiement_recu
    if payload.stage_id and inscription.get("student_email") and not inscription.get("convocation_sent_at") \
            and paiement_recu(inscription):
        try:
            formation = await db.formations.find_one({"id": stage.get("formation_id")}, {"_id": 0, "category": 1}) or {}
            stage["formation_category"] = formation.get("category")
            message = convocation_message(stage, inscription)
            await send_email(inscription["student_email"], f"📋 Convocation — {stage.get('formation_titre', '')}", render_branded_email(message))
            await send_convocation_whatsapp(stage, inscription)
            await db.inscriptions.update_one({"id": iid}, {"$set": {"convocation_sent_at": now_iso()}})
        except Exception:
            # L'affectation reste effective même si l'envoi échoue — l'agent
            # peut toujours renvoyer la convocation manuellement.
            pass

    return await db.inscriptions.find_one({"id": iid}, {"_id": 0})


@router.post("/inscriptions/{iid}/cancel")
async def cancel_inscription(iid: str, user: dict = Depends(require_role(*ROLES_DOSSIERS_MGMT))):
    existing = await db.inscriptions.find_one({"id": iid}, {"_id": 0})
    if not existing:
        raise HTTPException(status_code=404, detail="Inscription introuvable")
    await db.inscriptions.update_one({"id": iid}, {"$set": {"status": "annulee", "updated_at": now_iso()}})
    from services.lead_inscription_sync import synchroniser_inscription
    await synchroniser_inscription(iid)
    return await db.inscriptions.find_one({"id": iid}, {"_id": 0})


@router.delete("/inscriptions/{iid}")
async def delete_inscription(iid: str, user: dict = Depends(require_role(*ROLES_DOSSIERS_MGMT))):
    existing = await db.inscriptions.find_one({"id": iid}, {"_id": 0})
    if not existing:
        raise HTTPException(status_code=404, detail="Inscription introuvable")
    await db.inscriptions.delete_one({"id": iid})
    return {"ok": True}


@router.post("/inscriptions/{iid}/reactivate")
async def reactivate_inscription(iid: str, user: dict = Depends(require_role(*ROLES_DOSSIERS_MGMT))):
    existing = await db.inscriptions.find_one({"id": iid}, {"_id": 0})
    if not existing:
        raise HTTPException(status_code=404, detail="Inscription introuvable")
    await db.inscriptions.update_one({"id": iid}, {"$set": {"status": "active", "updated_at": now_iso()}})
    from services.lead_inscription_sync import synchroniser_inscription
    await synchroniser_inscription(iid)
    return await db.inscriptions.find_one({"id": iid}, {"_id": 0})


async def _capacite(stage: dict) -> int:
    """Capacité réelle d'une session : `capacite_max`, plafonnée à 10 pour
    le CACES (demande du 2026-11-10), y compris pour les sessions créées
    avant ce plafond."""
    cap = stage.get("capacite_max") or 0
    formation = await db.formations.find_one({"id": stage.get("formation_id")}, {"_id": 0, "category": 1})
    if formation and formation.get("category") == "CACES":
        cap = min(cap, CACES_MAX_CANDIDATS)
    return cap


@router.get("/dossiers/me")
async def list_my_dossiers(user: dict = Depends(get_current_user)):
    if user["role"] != "etudiant":
        raise HTTPException(status_code=403, detail="Réservé aux étudiants")
    items = await db.dossiers.find({"student_id": user["id"]}, {"_id": 0}).sort("created_at", -1).to_list(200)
    await _attach_stage_info(items)
    for d in items:
        docs = await db.documents.find({"id": {"$in": d.get("documents", [])}, "is_deleted": False}, {"_id": 0}).to_list(200)
        manquants = _missing_docs(d, docs)
        d["documents_manquants"] = manquants
        d["nb_documents_manquants"] = len(manquants)
        # Photo de la carte CACES pas encore prise : demandée dans l'espace
        # apprenant, comme un document manquant (demande du 2026-11-10).
        d["photo_carte_manquante"] = d.get("category") == "CACES" and not d.get("id_photo_path")
    return items


async def _attach_stage_info(items: list) -> list:
    """Jointure dossier -> inscription -> session (stage) affectée, partagée
    entre la vue admin (GET /dossiers) et la vue apprenant (GET /dossiers/me)
    — sans ça, ni la génération de documents (convocation) ni l'accueil de
    l'espace apprenant n'ont moyen de savoir à quelle session il est inscrit
    ni d'en afficher les dates/lieu. `stage` est None si aucune session n'est
    encore affectée."""
    insc_ids = [d["inscription_id"] for d in items if d.get("inscription_id")]
    inscriptions_by_id = {}
    if insc_ids:
        inscs = await db.inscriptions.find(
            {"id": {"$in": insc_ids}}, {"_id": 0, "id": 1, "stage_id": 1, "price": 1, "payment_status": 1}
        ).to_list(len(insc_ids))
        inscriptions_by_id = {i["id"]: i for i in inscs}
    stage_ids = list({i["stage_id"] for i in inscriptions_by_id.values() if i.get("stage_id")})
    stages_by_id = {}
    if stage_ids:
        stages = await db.stages.find(
            {"id": {"$in": stage_ids}}, {"_id": 0, "id": 1, "date_debut": 1, "date_fin": 1, "lieu_adresse": 1, "lieu_ville": 1}
        ).to_list(len(stage_ids))
        stages_by_id = {s["id"]: s for s in stages}

    for d in items:
        insc = inscriptions_by_id.get(d.get("inscription_id"))
        stage = stages_by_id.get(insc["stage_id"]) if insc and insc.get("stage_id") else None
        d["stage"] = stage
        d["price"] = insc.get("price") if insc else None
        d["payment_status"] = insc.get("payment_status") if insc else None
    return items


@router.get("/dossiers")
async def list_dossiers(user: dict = Depends(require_role(*ROLES_DOSSIERS_MGMT))):
    items = await db.dossiers.find({}, {"_id": 0}).sort("created_at", -1).to_list(1000)
    await _attach_stage_info(items)
    for d in items:
        docs = await db.documents.find({"id": {"$in": d.get("documents", [])}, "is_deleted": False}, {"_id": 0}).to_list(200)
        d["nb_documents_manquants"] = len(_missing_docs(d, docs))
    return items


@router.get("/dossiers/{did}")
async def get_dossier(did: str, user: dict = Depends(get_current_user)):
    d = await db.dossiers.find_one({"id": did}, {"_id": 0})
    if not d:
        raise HTTPException(status_code=404, detail="Dossier introuvable")
    if user["role"] == "etudiant" and d.get("student_id") != user["id"]:
        raise HTTPException(status_code=403, detail="Accès refusé")
    docs = await db.documents.find({"id": {"$in": d.get("documents", [])}, "is_deleted": False}, {"_id": 0}).to_list(200)
    manquants = _missing_docs(d, docs)
    d["documents_manquants"] = manquants
    d["nb_documents_manquants"] = len(manquants)
    # Informations extraites automatiquement par OCR à partir des pièces
    # déposées (permis, CNI, justificatif de domicile — voir
    # services/identity_extraction.py, déclenché à chaque upload) : numéro de
    # permis, état civil, adresse... déjà sur le profil de l'apprenant mais
    # jamais affichées nulle part avant — on les expose ici pour que l'agent
    # les voie directement en ouvrant le dossier, sans ressaisie manuelle.
    identity_fields = await identity_extraction.get_profile_defaults(d["student_id"])
    d["identity_info"] = identity_fields
    return d


@router.get("/dossiers/{did}/full")
async def get_dossier_full(did: str, user: dict = Depends(require_role(*ROLES_DOSSIERS_MGMT))):
    """Vue centralisée du dossier candidat (cahier des charges — section
    « Centralisation dans le dossier candidat ») : réunit en un seul appel
    tout ce qui est aujourd'hui éparpillé entre plusieurs pages/outils —
    session affectée, convocation, tests de positionnement/français,
    émargements, questionnaires de satisfaction, attestation, historique des
    emails envoyés — pour que l'équipe n'ait plus besoin de chercher ailleurs."""
    d = await db.dossiers.find_one({"id": did}, {"_id": 0})
    if not d:
        raise HTTPException(status_code=404, detail="Dossier introuvable")

    inscription = await db.inscriptions.find_one({"id": d.get("inscription_id")}, {"_id": 0}) if d.get("inscription_id") else None
    stage = None
    if inscription and inscription.get("stage_id"):
        stage = await db.stages.find_one({"id": inscription["stage_id"]}, {"_id": 0})

    insc_id = d.get("inscription_id")
    # Le lien via inscription_id n'est renseigné que lorsque le test est créé
    # depuis le sélecteur « apprenant existant » — à défaut, on retrouve aussi
    # les tests créés par simple saisie du nom (cas le plus courant).
    name_query = {"stagiaire_nom": {"$regex": f"^{re.escape(d.get('student_name', ''))}$", "$options": "i"}} if d.get("student_name") else {}
    positioning_tests = await db.positioning_tests.find(
        {"$or": [{"inscription_id": insc_id}, name_query]} if insc_id and name_query else ({"inscription_id": insc_id} if insc_id else name_query),
        {"_id": 0, "answers": 0}
    ).sort("created_at", -1).to_list(10) if (insc_id or name_query) else []
    french_tests = await db.french_tests.find(
        {"$or": [{"inscription_id": insc_id}, name_query]} if insc_id and name_query else ({"inscription_id": insc_id} if insc_id else name_query),
        {"_id": 0, "reponses": 0}
    ).sort("created_at", -1).to_list(10) if (insc_id or name_query) else []
    emargements = await db.emargements.find(
        {"inscription_id": insc_id}, {"_id": 0}
    ).sort("session_date", 1).to_list(100) if insc_id else []
    satisfaction = await db.satisfaction_responses.find(
        {"inscription_id": insc_id}, {"_id": 0}
    ).to_list(10) if insc_id else []
    emails = await db.email_logs.find(
        {"to": d.get("student_email")}, {"_id": 0, "body": 0}
    ).sort("created_at", -1).to_list(30) if d.get("student_email") else []
    # Champs d'identité (numéro de permis, dates d'état civil...) déjà connus
    # sur le profil de l'apprenant — remplis par OCR au dépôt d'une pièce ou
    # par une saisie humaine (voir services/identity_extraction.py). Exposés
    # ici pour TOUT dossier, pas seulement ceux de l'attestation "récupération
    # de points" (routers/stage_attestations.py, plus restrictif par nature).
    identity = await identity_extraction.get_profile_defaults(d["student_id"]) if d.get("student_id") else {}

    return {
        "dossier": d,
        "inscription": inscription,
        "stage": stage,
        "positioning_tests": positioning_tests,
        "french_tests": french_tests,
        "emargements": emargements,
        "satisfaction": satisfaction,
        "emails": emails,
        "identity": identity,
    }


@router.put("/dossiers/{did}")
async def update_dossier(did: str, payload: DossierUpdate, user: dict = Depends(require_role(*ROLES_DOSSIERS_MGMT))):
    d = await db.dossiers.find_one({"id": did}, {"_id": 0})
    if not d:
        raise HTTPException(status_code=404, detail="Dossier introuvable")
    update = {k: v for k, v in payload.model_dump().items() if v is not None}
    update["updated_at"] = now_iso()
    new_status = update.get("status")
    if new_status and d.get("trello_card_id"):
        mapping = {
            "nouveau": "Nouveau", "en_verification": "En vérification",
            "complet": "Complet", "soumis_ants": "Soumis ANTS",
            "termine": "Terminé", "rejete": "En vérification"
        }
        await TrelloService.move_card(d["trello_card_id"], mapping.get(new_status, "Nouveau"))
    await db.dossiers.update_one({"id": did}, {"$set": update})
    await trigger_n8n("dossier", {"dossier_id": did, **update})

    if new_status and new_status != d.get("status"):
        note_html = ""
        if new_status == "rejete" and update.get("notes"):
            note_html = f"<p><i>Note : {update.get('notes')}</i></p>"
        STATUS_EMAIL = {
            "complet": (
                f"Dossier complet — {d.get('formation_title', '')}",
                f"<p>Bonjour {d.get('student_name', '')},</p><p>Votre dossier pour la formation <b>{d.get('formation_title', '')}</b> a été vérifié et est désormais <b>complet</b>.</p><p>TDL Formation</p>"
            ),
            "soumis_ants": (
                f"Dossier soumis — {d.get('formation_title', '')}",
                f"<p>Bonjour {d.get('student_name', '')},</p><p>Votre dossier pour la formation <b>{d.get('formation_title', '')}</b> a été soumis aux autorités compétentes (ANTS).</p><p>TDL Formation</p>"
            ),
            "termine": (
                f"Dossier finalisé — {d.get('formation_title', '')}",
                f"<p>Bonjour {d.get('student_name', '')},</p><p>Votre dossier pour la formation <b>{d.get('formation_title', '')}</b> est désormais <b>terminé</b>. Félicitations !</p><p>TDL Formation</p>"
            ),
            "rejete": (
                f"Dossier à corriger — {d.get('formation_title', '')}",
                f"<p>Bonjour {d.get('student_name', '')},</p><p>Votre dossier pour la formation <b>{d.get('formation_title', '')}</b> nécessite des corrections.</p>{note_html}<p>TDL Formation</p>"
            ),
        }
        if new_status in STATUS_EMAIL and d.get("student_email"):
            subject, body = STATUS_EMAIL[new_status]
            try:
                await send_email(d["student_email"], subject, body)
            except Exception:
                pass

    return await db.dossiers.find_one({"id": did}, {"_id": 0})


@router.delete("/dossiers/{did}")
async def delete_dossier(did: str, user: dict = Depends(require_role(*ROLES_DOSSIERS_MGMT))):
    existing = await db.dossiers.find_one({"id": did}, {"_id": 0})
    if not existing:
        raise HTTPException(status_code=404, detail="Dossier introuvable")
    await db.dossiers.delete_one({"id": did})
    return {"ok": True}

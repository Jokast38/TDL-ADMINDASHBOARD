import re
import time
import uuid
from typing import Dict, List, Optional, Any
from fastapi import APIRouter, Depends, HTTPException, UploadFile, File

from core.database import db
from core.security import require_role
from core.utils import now_iso
from core.config import ROLES_LEADS, canonicalize_lead_origin, ORIGIN_LABELS, effective_assigned_categories
from models.lead import LeadIn, LeadUpdate, LeadImportJsonIn, LeadRelanceIn, LeadRelanceSingleIn, LeadBroadcastIn, DocumentRequestIn
from services.email import send_email
from services.activity import log_action
from services.lead_followup import send_no_response_followup, NO_RESPONSE_QUALIFICATION
from services.push import send_push_to_users
from services.sms import send_sms
from services.lead_migration import map_legacy_status, statut_to_qualification

router = APIRouter(prefix="/leads", tags=["leads"])

# Cache mémoire très simple pour GET /leads : la liste (3500+ leads) est lue
# bien plus souvent qu'elle n'est modifiée, et une requête Mongo + sérialisation
# de milliers de documents a un coût non négligeable. TTL court (le temps
# qu'un même écran se recharge plusieurs fois d'affilée), invalidé sur toute
# écriture (create/update/delete/import) pour ne jamais servir de données périmées.
_LEADS_CACHE: Dict[tuple, tuple] = {}
_LEADS_CACHE_TTL = 20  # secondes


def _leads_cache_get(key: tuple):
    entry = _LEADS_CACHE.get(key)
    if entry and (time.time() - entry[0]) < _LEADS_CACHE_TTL:
        return entry[1]
    return None


def _leads_cache_set(key: tuple, value) -> None:
    _LEADS_CACHE[key] = (time.time(), value)


def _leads_cache_clear() -> None:
    _LEADS_CACHE.clear()


# ---- Helpers normalisation ----

def _strip_accents(s: str) -> str:
    import unicodedata
    return "".join(c for c in unicodedata.normalize("NFKD", s) if not unicodedata.combining(c))


def _clean_header(h) -> str:
    if not h:
        return ""
    return _strip_accents(str(h).strip()).lower()


def _clean_phone(raw) -> Optional[str]:
    if raw is None:
        return None
    s = str(raw).strip()
    if s.endswith(".0"):
        s = s[:-2]
    s = s.replace(" ", "").replace("-", "").replace(".", "")
    if not s or not any(c.isdigit() for c in s):
        return None
    digits = "".join(c for c in s if c.isdigit())
    if len(digits) == 9:
        s = "0" + digits
    elif len(digits) == 10:
        s = digits
    return s if len(s) >= 8 else None


def _find_field(raw: dict, keywords: list, exclude_keywords: Optional[list] = None) -> str:
    for k, v in raw.items():
        if not k or v in (None, ""):
            continue
        kk = _clean_header(k)
        if exclude_keywords and any(ex in kk for ex in exclude_keywords):
            continue
        if any(kw in kk for kw in keywords):
            return str(v).strip()
    return ""


def _normalize_interest(raw: str) -> str:
    if not raw:
        return ""
    sl = _strip_accents(raw.strip()).lower()
    has = lambda kw: kw in sl
    if has("passerelle") and has("vtc"):
        return "Passerelle VTC"
    if has("passerelle") and has("taxi"):
        return "Passerelle Taxi"
    if has("passerelle"):
        return "Passerelle"
    if has("mobilit") and has("taxi"):
        return "Mobilité Taxi"
    if has("mobilit"):
        return "Mobilité"
    if has("vtc"):
        return "VTC"
    if has("taxi"):
        return "Taxi"
    if has("caces"):
        return "CACES"
    if has("ssiap"):
        return "SSIAP"
    if has("permis b"):
        return "Permis B"
    if has("crm"):
        return "CRM"
    if has("stage"):
        return "Stage"
    return raw.strip()


# Catégorie de formation (alignée sur Formation.category : CACES, PERMIS,
# AUTO_ECOLE, SSIAP, VTC_TAXI, ECSR, VENTE) déduite de l'intérêt normalisé —
# sert à router les leads vers le bon commercial/chargé d'admission assigné
# (voir assigned_categories sur le profil employé) sans devoir refaire cette
# déduction fuzzy à chaque requête de liste.
_LABEL_TO_CATEGORY = {
    "Passerelle VTC": "VTC_TAXI", "Passerelle Taxi": "VTC_TAXI", "Passerelle": "VTC_TAXI",
    "Mobilité Taxi": "VTC_TAXI", "Mobilité": "VTC_TAXI", "VTC": "VTC_TAXI", "Taxi": "VTC_TAXI",
    "CACES": "CACES", "SSIAP": "SSIAP", "Permis B": "AUTO_ECOLE",
}


def _category_for_interest(interest: Optional[str]) -> Optional[str]:
    if not interest:
        return None
    if interest in _LABEL_TO_CATEGORY:
        return _LABEL_TO_CATEGORY[interest]
    s = _strip_accents(interest).lower()
    if "ecsr" in s or "enseignant" in s:
        return "ECSR"
    if "conseiller de vente" in s or "vente" in s:
        return "VENTE"
    if "recuperation" in s or "points" in s:
        return "PERMIS"
    if "caces" in s:
        return "CACES"
    if "ssiap" in s:
        return "SSIAP"
    if "vtc" in s or "taxi" in s or "passerelle" in s or "mobilit" in s:
        return "VTC_TAXI"
    if "permis" in s:
        return "AUTO_ECOLE"
    return None


def _detect_tdl_planning_columns(headers: list) -> Optional[dict]:
    clean = [_clean_header(h) for h in headers]
    has_responsable = any("responsable" in c or "inscription" in c or "provenance" in c for c in clean)
    has_metier = any("metier" in c or "formation" in c or "colonne" in c for c in clean[:2])
    if not (has_responsable and has_metier):
        return None

    def find(*kws) -> Optional[int]:
        for i, c in enumerate(clean):
            if any(kw in c for kw in kws):
                return i
        return None

    interet_idx = find("interet", "formation", "metier", "colonne")
    if interet_idx is None:
        interet_idx = 0

    prenom_idx = find("prenom", "firstname", "first name")
    nom_idx = find("nom", "lastname", "last name")
    if prenom_idx is None and nom_idx is None:
        prenom_idx, nom_idx = 3, 4
    elif prenom_idx is None:
        prenom_idx = 3 if nom_idx != 3 else 4
    elif nom_idx is None:
        nom_idx = 4 if prenom_idx != 4 else 3

    email_idx = find("mail", "email", "courriel", "@")
    if email_idx is None:
        email_idx = 5

    phone_idx = find("tel", "phone", "portable", "mobile", "gsm", "numero")
    if phone_idx is None:
        phone_idx = 6

    comment_idx = find("commentaire", "comment", "note")
    if comment_idx is None:
        comment_idx = min(10, len(clean) - 1) if clean else 10

    return {
        "interet": interet_idx,
        "responsable": find("responsable", "inscription", "provenance") or 1,
        "centre": find("ville", "centre") or 2,
        "prenom": prenom_idx, "nom": nom_idx,
        "email": email_idx, "phone": phone_idx, "commentaire": comment_idx,
    }


# Normalisation de la ville de centre — mêmes valeurs/orthographe que
# CENTRE_VILLE dans routers/vtc_import.py, pour filtrer de façon cohérente
# sur toute l'app peu importe la source d'import.
_CENTRE_VILLE = {
    "EPINAY-SUR-SEINE": "Épinay-sur-Seine", "EPINAY": "Épinay-sur-Seine",
    "CREIL": "Creil",
}


def _normalize_centre_ville(raw: str) -> Optional[str]:
    if not raw:
        return None
    key = raw.strip().upper()
    for k, v in _CENTRE_VILLE.items():
        if k in key:
            return v
    return raw.strip() or None


def _normalize_lead_tdl(row: tuple, col_map: dict, source: str) -> Optional[dict]:
    def get(idx) -> str:
        if idx >= len(row) or row[idx] is None:
            return ""
        return str(row[idx]).strip()

    prenom = get(col_map["prenom"])
    nom = get(col_map["nom"])
    name = (prenom + " " + nom).strip()
    email_raw = get(col_map["email"])
    email = email_raw.split("/")[0].split(",")[0].strip().lower() or None
    phone = _clean_phone(row[col_map["phone"]] if col_map["phone"] < len(row) else None)
    interest = _normalize_interest(get(col_map["interet"]))
    notes = get(col_map["commentaire"])
    ville = _normalize_centre_ville(get(col_map["centre"]))
    if not name and not email and not phone:
        return None
    tags = ["a_appeler"] if phone and not email else []
    return {
        "id": str(uuid.uuid4()), "name": name or email or phone or "Lead sans nom",
        "email": email, "phone": phone, "interest": interest, "notes": notes, "ville": ville,
        "tags": tags, "contacted": False, "status": "nouveau",
        "source": source, "created_at": now_iso(), "updated_at": now_iso(),
    }


def _normalize_lead(raw: dict) -> Optional[dict]:
    prenom = _find_field(raw, ["prenom", "first name", "firstname"])
    nom = _find_field(raw, ["nom", "name", "lastname", "last name"], exclude_keywords=["prenom", "mail"])
    full_name = (prenom + " " + nom).strip()
    email = ""
    for k, v in raw.items():
        if v in (None, ""):
            continue
        kk = _clean_header(str(k))
        if kk in ("@", "mail", "email", "courriel") or "mail" in kk or kk == "@":
            email = str(v).strip().split("/")[0].split(",")[0].strip().lower()
            break
    email = email or None
    phone = _clean_phone(_find_field(raw, ["tel", "phone", "portable", "mobile", "gsm", "numero"])) or None
    if not email and not phone:
        return None
    interest = _normalize_interest(_find_field(raw, ["interet", "formation", "metier"]))
    name = full_name or email or phone
    tags = ["a_appeler"] if phone and not email else []
    return {
        "id": str(uuid.uuid4()), "name": name, "email": email, "phone": phone,
        "interest": interest, "notes": "", "tags": tags, "contacted": False,
        "status": "nouveau", "source": raw.get("_source", "import"),
        "created_at": now_iso(), "updated_at": now_iso(),
    }


def _looks_like_header(row: tuple) -> bool:
    """True si la ligne ressemble à des intitulés de colonnes plutôt qu'à des données réelles."""
    for cell in row:
        if cell is None:
            continue
        s = str(cell).strip()
        if not s:
            continue
        if '@' in s and '.' in s.split('@')[-1]:
            return False
        if len(re.sub(r'\D', '', s)) >= 8:
            return False
    return True


_INTEREST_KEYWORDS_SET = frozenset((
    "vtc", "taxi", "passerelle", "mobilit", "caces", "ssiap",
    "permis", "crm", "stage", "formation",
))


def _col_looks_like_interest(data_rows: list, col_idx: int) -> bool:
    """Vérifie si une colonne contient des mots-clés de formation (VTC, Taxi…)
    et non des prénoms d'agents (Anaïs, vanessa…)."""
    for row in data_rows[:20]:
        v = row[col_idx] if col_idx < len(row) else None
        if not v:
            continue
        sl = _strip_accents(str(v).strip()).lower()
        if any(kw in sl for kw in _INTEREST_KEYWORDS_SET):
            return True
    return False


def _infer_columns_by_content(data_rows: list) -> dict:
    """Déduit les positions de colonnes à partir du contenu.

    Stratégie : une fois l'email trouvé (colonne avec @), les deux colonnes
    qui le précèdent sont NOM et PRÉNOM. La colonne 0 n'est traitée comme
    intérêt que si elle contient des mots-clés de formation — sinon c'est
    probablement le prénom de l'agent responsable (ex. Anaïs, vanessa…).
    """
    n_cols = max((len(r) for r in data_rows), default=0)
    email_col = phone_col = None

    for col_idx in range(n_cols):
        email_hits = phone_hits = 0
        for row in data_rows[:30]:
            v = row[col_idx] if col_idx < len(row) else None
            if v is None:
                continue
            s = str(v).strip()
            if '@' in s:
                email_hits += 1
            elif len(re.sub(r'\D', '', s)) >= 8:
                phone_hits += 1
        if email_hits > 0 and email_col is None:
            email_col = col_idx
        if phone_hits > 0 and phone_col is None:
            phone_col = col_idx

    # Ancre : colonne email (ou téléphone si aucun email)
    anchor = email_col if email_col is not None else phone_col

    # Les deux colonnes immédiatement avant l'ancre → nom, prénom
    nom_col = (anchor - 1) if anchor is not None and anchor >= 1 else None
    prenom_col = (anchor - 2) if anchor is not None and anchor >= 2 else None

    # Colonne 0 = intérêt uniquement si elle contient des mots-clés de formation
    # (si c'est "Anaïs" ou "vanessa" → pas un intérêt, on laisse None)
    interet_col = None
    if prenom_col != 0 and nom_col != 0 and _col_looks_like_interest(data_rows, 0):
        interet_col = 0

    # Commentaire : dernière colonne peuplée après le téléphone
    comment_col = None
    if phone_col is not None:
        for c in range(n_cols - 1, phone_col, -1):
            if any(c < len(r) and r[c] not in (None, "") for r in data_rows[:20]):
                comment_col = c
                break

    return {
        "interet": interet_col,
        "prenom": prenom_col,
        "name": nom_col,
        "email": email_col,
        "phone": phone_col,
        "commentaire": comment_col,
    }


def _normalize_lead_from_colmap(row: tuple, col_map: dict, source: str) -> Optional[dict]:
    """Normalise un lead depuis un fichier sans en-têtes via les colonnes détectées par contenu."""
    def get(idx) -> str:
        if idx is None or idx >= len(row) or row[idx] is None:
            return ""
        return str(row[idx]).strip()

    email_raw = get(col_map.get("email"))
    email = (email_raw.split("/")[0].split(",")[0].strip().lower() or None) if email_raw else None
    phone = _clean_phone(
        row[col_map["phone"]] if col_map.get("phone") is not None and col_map["phone"] < len(row) else None
    )
    if not email and not phone:
        return None
    prenom = get(col_map.get("prenom"))
    nom = get(col_map.get("name"))
    name = (prenom + " " + nom).strip()
    interest = _normalize_interest(get(col_map.get("interet")))
    notes = get(col_map.get("commentaire"))
    tags = ["a_appeler"] if phone and not email else []
    return {
        "id": str(uuid.uuid4()),
        "name": name or email or phone,
        "email": email, "phone": phone,
        "interest": interest, "notes": notes,
        "tags": tags, "contacted": False,
        "status": "nouveau", "source": source,
        "created_at": now_iso(), "updated_at": now_iso(),
    }


# Demandes de rappel qui ne viennent pas du site (créées par l'équipe ou par
# les réponses SMS) : pas comptées dans l'onglet « Site web » des Leads.
_RAPPELS_HORS_SITE = ("crm_rappel", "sms_qualification")


async def leads_avec_demande_site() -> List[str]:
    """Leads qui ont fait une demande de rappel/contact sur le site, même
    si le lead existait déjà avant (import, Meta…) : la demande est alors
    rattachée au lead existant, qui garde sa source d'origine."""
    demandes = await db.callback_requests.find(
        {}, {"_id": 0, "lead_id": 1, "source": 1}).to_list(20000)
    return list({d["lead_id"] for d in demandes if d.get("lead_id") and d.get("source") not in _RAPPELS_HORS_SITE})


async def create_lead_from_contact(
    name: str, email: Optional[str], phone: Optional[str],
    interest: str = "", notes: str = "", source: str = "contact",
    from_meta_ads: bool = False, demande_site: bool = False,
) -> Optional[dict]:
    """Crée (ou retrouve, dédoublonné par email/téléphone) un lead à partir
    d'un formulaire de contact public — appelé par tous les points d'entrée
    du site (callback-requests, chatbot...) pour que chaque visiteur qui
    laisse ses coordonnées apparaisse à la fois dans les Leads et dans les
    Demandes de rappel, sans décalage entre les deux pages."""
    if not email and not phone:
        return None
    existing = None
    if email:
        existing = await db.leads.find_one({"email": email}, {"_id": 0})
    if not existing and phone:
        existing = await db.leads.find_one({"phone": phone}, {"_id": 0})
    if existing:
        if demande_site:
            # Lead déjà connu qui refait une demande sur le site : on le
            # signale sur sa fiche (date + message) au lieu de ne rien faire.
            maj = {"updated_at": now_iso(), "derniere_demande_site_at": now_iso()}
            message = (notes or "").strip()
            if message and message not in (existing.get("notes") or ""):
                maj["notes"] = ((existing.get("notes") or "").rstrip() +
                                f"\n[Demande du site {now_iso()[:10]}] {message}").strip()
            await db.leads.update_one({"id": existing["id"]}, {"$set": maj})
            _leads_cache_clear()
        return existing
    lead = {
        "id": str(uuid.uuid4()), "name": name or email or phone or "Lead sans nom",
        "email": email, "phone": phone, "interest": interest, "notes": notes,
        "tags": ["a_appeler"] if phone and not email else [],
        "contacted": False, "status": "nouveau", "source": source,
        "category": _category_for_interest(interest),
        "from_meta_ads": from_meta_ads,
        "created_at": now_iso(), "updated_at": now_iso(),
    }
    await db.leads.insert_one(lead)
    _leads_cache_clear()
    lead.pop("_id", None)
    # Non stocké : permet à l'appelant de ne notifier que les vrais nouveaux.
    lead["is_new"] = True
    return lead


async def _insert_leads_dedup(leads: list) -> dict:
    inserted, skipped = 0, 0
    # Légère liste des leads effectivement créés (id/nom/intérêt/notes) — pas
    # le document complet, juste de quoi permettre à un appelant (ex :
    # routers/cosmosia_import.py) de créer un créneau d'agenda d'appel pour
    # chaque nouveau lead sans refaire une requête. Les autres appelants de
    # cette fonction (import JSON/Excel/inscriptions dans ce même fichier)
    # ignorent simplement cette clé en plus dans leur réponse.
    inserted_leads = []
    for lead in leads:
        existing = None
        if lead.get("email"):
            existing = await db.leads.find_one({"email": lead["email"]})
        if not existing and lead.get("phone"):
            existing = await db.leads.find_one({"phone": lead["phone"]})
        if existing:
            skipped += 1
            continue
        lead.setdefault("category", _category_for_interest(lead.get("interest")))
        await db.leads.insert_one(lead)
        inserted += 1
        inserted_leads.append({
            "id": lead["id"], "name": lead.get("name"), "phone": lead.get("phone"),
            "email": lead.get("email"), "interest": lead.get("interest"),
            "notes": lead.get("notes"), "cosmosia_created_at": lead.get("cosmosia_created_at"),
        })
    if inserted:
        _leads_cache_clear()
    return {"inserted": inserted, "skipped_duplicates": skipped, "inserted_leads": inserted_leads}


# ---- Routes ----

@router.get("")
async def list_leads(
    tag: Optional[str] = None,
    status: Optional[str] = None,
    contacted: Optional[bool] = None,
    has_email: Optional[bool] = None,
    has_phone: Optional[bool] = None,
    q: Optional[str] = None,
    interest_in: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    # « demande » : période sur la date de la demande Cosmosia
    # (cosmosia_created_at) au lieu de la date d'import — 2026-12-07.
    date_champ: Optional[str] = None,
    source: Optional[str] = None,
    campaign: Optional[str] = None,
    ville: Optional[str] = None,
    qualification: Optional[str] = None,
    statut: Optional[str] = None,
    pipeline_status: Optional[str] = None,
    assigned_to: Optional[str] = None,
    origin: Optional[str] = None,
    category: Optional[str] = None,
    sms_qualif: Optional[str] = None,
    # Dernière personne qui a traité le prospect (colonne « Traité par »),
    # ou « aucun » = jamais traité — 2026-12-16.
    traite_par: Optional[str] = None,
    sort: Optional[str] = None,
    page: int = 1,
    page_size: int = 50,
    user: dict = Depends(require_role(*ROLES_LEADS))
):
    page = max(page, 1)
    page_size = min(max(page_size, 1), 200)

    query: Dict[str, Any] = {}
    if tag: query["tags"] = tag
    if status: query["status"] = status
    if source: query["source"] = source
    if campaign: query["campaign"] = campaign
    # Recherche partielle (pas une égalité stricte) : tolère les variantes
    # d'orthographe du champ ville importé par Excel (ex: "Épinay",
    # "Épinay-sur-Seine", "ÉPINAY SUR SEINE (93)" matchent tous "epinay"),
    # utile pour le filtre Centre (Centre d'appel) qui ne connaît que les
    # deux mots-clés "Epinay"/"Creil" plutôt que la valeur exacte stockée.
    if ville: query["ville"] = {"$regex": re.escape(ville), "$options": "i"}
    if qualification:
        # Qualification AFFICHÉE (menu « Qualification » des pages Prospects
        # et Cosmosia), traduite en conditions sur le statut unifié — l'ancien
        # champ `qualification` n'est plus tenu à jour (2026-12-17).
        from services.lead_migration import filtre_qualification
        cond = filtre_qualification(qualification)
        query["$and"] = query.get("$and", []) + [cond if cond is not None else {"qualification": qualification}]
    if statut:
        # Filtre sur le champ unifié (voir services.lead_migration) —
        # distinct du legacy `status`/`qualification` : les cartes KPI
        # (vue "Vue rapide" au-dessus du tableau) utilisent ce vocabulaire,
        # pas l'ancien, pour fonctionner aussi sur les leads créés après la
        # migration qui n'ont jamais eu de `status` legacy renseigné.
        # "paye" a sa propre carte KPI distincte depuis le 2026-11-02 (voir
        # _STATS_BUCKETS) — ne plus le confondre avec "inscrit" ici, sinon
        # cliquer la carte "Inscrits" (ou "Payé") remontait les deux
        # mélangés au lieu de filtrer précisément l'un ou l'autre.
        query["statut"] = statut
    if pipeline_status: query["pipeline_status"] = pipeline_status
    if assigned_to: query["assigned_to"] = assigned_to
    # Filtre par formation côté Centre d'appel (CentreAppel.jsx) — `category`
    # est déjà déduite côté serveur de `interest` à la création/mise à jour
    # du lead (voir _category_for_interest), donc fiable pour filtrer "ne me
    # montrer que les prospects VTC/Taxi", etc. sans dépendre d'un champ
    # formation_id qui n'existe pas sur les leads.
    if category: query["category"] = category
    # Réponse au scénario SMS (services/sms_qualification.py) : qualifie,
    # a_rappeler, pas_interesse, ou « repondu » pour tous ceux qui ont répondu.
    if sms_qualif == "repondu":
        query["sms_qualification.status"] = {"$in": ["qualifie", "a_rappeler", "pas_interesse"]}
    elif sms_qualif:
        query["sms_qualification.status"] = sms_qualif
    if origin:
        # `origin` regroupe plusieurs valeurs brutes de `source` (voir
        # core.config.canonicalize_lead_origin) — on résout dynamiquement
        # quelles valeurs brutes appartiennent à ce groupe plutôt que de
        # maintenir une liste statique qui se périmerait à chaque nouvel
        # import (chaque onglet Excel crée une nouvelle valeur de source).
        all_sources = await db.leads.distinct("source")
        matching = [s for s in all_sources if canonicalize_lead_origin(s) == origin]
        if origin == "site_web":
            # + les leads déjà connus qui ont fait une demande sur le site.
            query["$and"] = query.get("$and", []) + [{"$or": [
                {"source": {"$in": matching}}, {"id": {"$in": await leads_avec_demande_site()}}]}]
        else:
            query["source"] = {"$in": matching}
    if traite_par:
        from services.suivi_prospects import filtre_traite_par
        query["$and"] = query.get("$and", []) + [await filtre_traite_par(traite_par)]
    if contacted is not None: query["contacted"] = contacted
    if has_email is not None:
        query["email"] = {"$ne": None} if has_email else None
    if has_phone is not None:
        query["phone"] = {"$ne": None} if has_phone else None
    if q:
        query["$or"] = [
            {"name": {"$regex": q, "$options": "i"}},
            {"email": {"$regex": q, "$options": "i"}},
            {"phone": {"$regex": q, "$options": "i"}},
        ]
    if interest_in:
        # Le regroupement par mots-clés (VTC, Taxi, Passerelle...) est calculé
        # côté frontend (voir canonicalizeInterest) à partir de /leads/interests ;
        # ici on ne fait qu'un filtre exact sur les valeurs brutes qui appartiennent
        # au groupe choisi, pour que le filtre porte sur TOUTE la base et pas
        # seulement la page déjà chargée.
        values = [v for v in interest_in.split("|") if v]
        if values:
            query["interest"] = {"$in": values}
    if date_from or date_to:
        # created_at est stocké en ISO 8601 (now_iso()) — la comparaison
        # lexicographique de chaînes ISO suit bien l'ordre chronologique.
        date_range = {}
        if date_from:
            date_range["$gte"] = date_from
        if date_to:
            date_range["$lte"] = f"{date_to}T23:59:59.999999"
        query["cosmosia_created_at" if date_champ == "demande" else "created_at"] = date_range

    # Un commercial/responsable commercial avec des catégories assignées ne voit
    # que ses leads (+ ceux sans catégorie déduite, pour ne jamais en perdre) —
    # les autres rôles (admin, admission...) voient tout, comportement inchangé.
    # Un agent téléphonique (Centre d'appel) suit la même règle que le
    # commercial : au départ AUCUN lead n'a de `assigned_to` renseigné (champ
    # réservé au suivi manuel "qui s'en occupe", pas au contrôle d'accès) —
    # scoper strictement dessus laissait le Centre d'appel vide pour tout
    # agent tant que personne n'avait fait d'affectation manuelle. L'agent a
    # donc accès au pool de prospects de ses catégories assignées, comme un
    # commercial, et peut ensuite se les répartir avec `assigned_to`.
    assigned = effective_assigned_categories(user)
    scoped = user["role"] in ("commercial", "responsable_commercial", "agent_telephonique") and assigned
    if scoped:
        query["$and"] = query.get("$and", []) + [
            {"$or": [{"category": {"$in": assigned}}, {"category": None}, {"category": {"$exists": False}}]}
        ]

    cache_key = ("list", tag, status, contacted, has_email, has_phone, q, interest_in, date_from, date_to, date_champ, source, campaign, ville, qualification,
                 statut, pipeline_status, assigned_to, origin, category, page, page_size,
                 tuple(sorted(assigned)) if scoped else None, sort, sms_qualif, traite_par)
    cached = _leads_cache_get(cache_key)
    if cached is not None:
        await _avec_suivi(cached["items"])
        return cached

    total = await db.leads.count_documents(query)
    # Tri : date d'import (défaut) ou date de la demande côté Cosmosia
    # (`sort=demande`, colonne « Créé le » de l'export — demande du 2026-11-10).
    sort_field = "cosmosia_created_at" if sort == "demande" else "created_at"
    items = await db.leads.find(query, {"_id": 0}) \
        .sort(sort_field, -1) \
        .skip((page - 1) * page_size) \
        .limit(page_size) \
        .to_list(page_size)

    # Nombre de fois où le lead a réellement été relancé — deux sources
    # distinctes et cumulées : les appels formellement loggés (POST /calls,
    # un document par appel dans db.commercial_calls) + le compteur stocké
    # `relance_count` (incrémenté sur chaque nouvelle note ou changement de
    # qualification/contact, voir update_lead — une nouvelle note est aussi
    # une tentative de contact réelle, pas seulement un appel).
    lead_ids = [i["id"] for i in items]
    counts_by_id = {}
    if lead_ids:
        counts = await db.commercial_calls.aggregate([
            {"$match": {"lead_id": {"$in": lead_ids}}},
            {"$group": {"_id": "$lead_id", "count": {"$sum": 1}}},
        ]).to_list(len(lead_ids))
        counts_by_id = {c["_id"]: c["count"] for c in counts}
    for i in items:
        count = counts_by_id.get(i["id"], 0) + (i.get("relance_count") or 0)
        # Un lead déjà qualifié/contacté avant la mise en place de ce suivi
        # (ou par un canal sans appel/note loggé) a forcément été touché au
        # moins une fois — n'afficher "0 relance" que pour un lead vraiment
        # jamais traité ("à contacter", encore intact).
        already_handled = bool(i.get("contacted")) or i.get("status") not in (None, "nouveau") or \
            i.get("qualification") not in (None, "", "a_contacter")
        if count == 0 and already_handled:
            count = 1
        i["relance_count"] = count
        # Qualification affichée/éditable — calculée depuis le champ unifié
        # `statut` (services.lead_migration.statut_to_qualification), la
        # SEULE source de vérité partagée avec l'onglet Cosmosia et l'onglet
        # Meta (voir demande du 2026-10-21 : qualifier un prospect sur une
        # page ne se reflétait pas sur les deux autres car chacune lisait/
        # écrivait un champ différent). Écrase l'ancien champ `qualification`
        # legacy éventuellement encore présent sur le doc, qui ne doit plus
        # être lu nulle part côté affichage.
        i["qualification"] = statut_to_qualification(i)

    result = {"items": items, "total": total, "page": page, "page_size": page_size, "pages": max((total + page_size - 1) // page_size, 1)}
    _leads_cache_set(cache_key, result)
    await _avec_suivi(items)
    return result


async def _avec_suivi(items: list) -> None:
    """Colonne « Traité par » (demande du 2026-11-24) : dernière personne
    qui a traité le prospect, quand, nombre de contacts et de traitements —
    calculé à chaque affichage depuis le journal d'activité (hors cache).
    Et la session de l'inscription sous « Inscrit » / « Payé » (2026-12-08)."""
    from services.suivi_prospects import suivi_resume
    from services.session_inscrit import ajouter_sessions
    from services.notes_liees import anciens_ids_meta
    alias = {old: i["id"] for i in items for old in anciens_ids_meta(i)}
    resume = await suivi_resume([i["id"] for i in items], alias)
    for i in items:
        i["suivi"] = resume.get(i["id"])
    await ajouter_sessions(items)
    await _avec_rdv(items, alias)


async def _avec_rdv(items: list, alias: dict) -> None:
    """Aperçu du rendez-vous sous les notes quand la qualification est
    « RDV pris » (demande du 2026-12-28) : le prochain RDV planifié, sinon le
    dernier (fait, absent…) ; les RDV annulés sont ignorés."""
    from core.utils import now_iso
    cibles = {i["id"] for i in items if i.get("qualification") == "rdv_pris" or i.get("statut") == "rendez_vous"}
    if not cibles:
        return
    ids = list(cibles) + [old for old, new in alias.items() if new in cibles]
    rdvs = await db.call_appointments.find(
        {"lead_id": {"$in": ids}, "status": {"$ne": "annule"}},
        {"_id": 0, "lead_id": 1, "scheduled_at": 1, "commercial_name": 1, "kind": 1, "location": 1, "status": 1, "formation_titre": 1},
    ).to_list(2000)
    maintenant = now_iso()
    par_lead: dict = {}
    for r in rdvs:
        par_lead.setdefault(alias.get(r["lead_id"], r["lead_id"]), []).append(r)
    for i in items:
        liste = par_lead.get(i["id"])
        if i["id"] not in cibles or not liste:
            continue
        a_venir = sorted((r for r in liste if r.get("status") == "planifie" and (r.get("scheduled_at") or "") >= maintenant[:16]),
                         key=lambda r: r.get("scheduled_at") or "")
        i["rdv"] = a_venir[0] if a_venir else max(liste, key=lambda r: r.get("scheduled_at") or "")


# Suivi précis et classement de l'équipe (demande du 2026-11-24), onglet
# réservé aux responsables sur la page Prospects.
ROLES_SUIVI_EQUIPE = ("admin", "responsable_commercial", "responsable_admission")


@router.get("/suivi-equipe")
async def suivi_equipe(date_from: Optional[str] = None, date_to: Optional[str] = None,
                       user: dict = Depends(require_role(*ROLES_SUIVI_EQUIPE))):
    """Classement des employés par prospects traités (par jour et sur la
    période), avec notes, qualifications, RDV placés et rappels."""
    from datetime import date as _date
    from services.suivi_prospects import classement
    today = _date.today().isoformat()
    date_from, date_to = date_from or today, date_to or date_from or today
    try:
        _date.fromisoformat(date_from), _date.fromisoformat(date_to)
    except ValueError:
        raise HTTPException(status_code=400, detail="Dates invalides")
    if date_from > date_to:
        date_from, date_to = date_to, date_from
    return await classement(date_from, date_to)


@router.get("/rapprochement-meta")
async def rapprochement_meta(user: dict = Depends(require_role(*ROLES_SUIVI_EQUIPE))):
    """Inscriptions (sur place ou autre canal) qui correspondent à un
    prospect Meta arrivé avant : simulation, rien n'est écrit."""
    from services.meta_rapprochement import analyser
    return await analyser()


@router.post("/rapprochement-meta")
async def appliquer_rapprochement_meta(user: dict = Depends(require_role(*ROLES_SUIVI_EQUIPE))):
    """Corrige l'origine de ces inscriptions (Meta) et passe les prospects
    Meta correspondants en « Inscrit »."""
    from services.meta_rapprochement import appliquer
    return await appliquer(user)


@router.get("/traitants")
async def lead_traitants(user: dict = Depends(require_role(*ROLES_LEADS))):
    """Options du filtre « Traité par » : personnes qui sont le dernier
    traitant d'au moins un prospect, avec le nombre de prospects."""
    from services.suivi_prospects import liste_traitants
    return await liste_traitants()


@router.get("/{lid}/notes-liees")
async def lead_notes_liees(lid: str, user: dict = Depends(require_role(*ROLES_LEADS))):
    """Toutes les notes de la personne : prospect (anciennes comprises),
    rendez-vous, inscriptions, rappels — services/notes_liees.py."""
    from services.notes_liees import notes_du_prospect
    notes = await notes_du_prospect(lid)
    if notes is None:
        raise HTTPException(status_code=404, detail="Prospect introuvable")
    return notes


@router.get("/{lid}/suivi")
async def lead_suivi(lid: str, user: dict = Depends(require_role(*ROLES_LEADS))):
    """Contacts numérotés de ce prospect (1er contact, 2e contact...) :
    qui, quel jour, et ce qui a été fait (notes, qualification, RDV, rappel)."""
    from services.suivi_prospects import suivi_detail
    return await suivi_detail(lid)


@router.get("/origins")
async def list_lead_origins(user: dict = Depends(require_role(*ROLES_LEADS))):
    """Origines regroupées (voir core.config.canonicalize_lead_origin) avec
    décompte — alimente les onglets d'origine du Centre d'appel
    (CentreAppel.jsx), sur TOUTE la base (pas seulement la page chargée)."""
    assigned = effective_assigned_categories(user)
    scoped = user["role"] in ("commercial", "responsable_commercial", "agent_telephonique") and assigned
    query: Dict[str, Any] = {}
    if scoped:
        query["$or"] = [{"category": {"$in": assigned}}, {"category": None}, {"category": {"$exists": False}}]
    sources = await db.leads.find(query, {"_id": 0, "source": 1, "id": 1}).to_list(100000)
    counts: Dict[str, int] = {}
    demandes_site = set(await leads_avec_demande_site())
    for s in sources:
        origin = canonicalize_lead_origin(s.get("source"))
        counts[origin] = counts.get(origin, 0) + 1
        if origin != "site_web" and s.get("id") in demandes_site:
            counts["site_web"] = counts.get("site_web", 0) + 1  # aussi dans l'onglet Site web
    return [{"key": k, "label": ORIGIN_LABELS.get(k, k), "count": v} for k, v in sorted(counts.items(), key=lambda x: -x[1])]


@router.get("/interests")
async def list_distinct_interests(user: dict = Depends(require_role(*ROLES_LEADS))):
    """Valeurs d'intérêt distinctes sur TOUTE la base (indépendamment de la
    pagination), pour alimenter le filtre sans devoir charger tous les leads."""
    cache_key = ("interests",)
    cached = _leads_cache_get(cache_key)
    if cached is not None:
        return cached
    values = await db.leads.distinct("interest", {"interest": {"$nin": [None, ""]}})
    _leads_cache_set(cache_key, values)
    return values


@router.get("/villes")
async def list_distinct_villes(user: dict = Depends(require_role(*ROLES_LEADS))):
    """Villes de centre distinctes (Épinay-sur-Seine, Creil...) — pour le
    filtre par localisation de campagne. Seuls les leads importés après la
    mise en place de ce champ en ont un ; les plus anciens n'apparaissent
    donc pas tant qu'ils n'ont pas été réimportés."""
    cache_key = ("villes",)
    cached = _leads_cache_get(cache_key)
    if cached is not None:
        return cached
    values = await db.leads.distinct("ville", {"ville": {"$nin": [None, ""]}})
    _leads_cache_set(cache_key, values)
    return values


_STATS_BUCKETS = [
    ("a_contacter", "À contacter"),
    ("a_relancer", "À relancer"),
    ("rendez_vous", "Rendez-vous"),
    # 2026-12-14 : inscription commencée, pas encore payée.
    ("en_cours_inscription", "En cours d'inscription"),
    # « Inscrit » = inscription payée ou CPF validé (automatique).
    ("inscrit", "Inscrits"),
    # Carte distincte depuis le 2026-11-02 (demande équipe) — le CA réellement
    # encaissé (montant_encaisse) ne doit pas se mélanger avec le CA des
    # simples inscrits pas encore payés.
    ("paye", "Payé"),
]


@router.get("/stats")
async def leads_stats(ville: Optional[str] = None, source: Optional[str] = None, user: dict = Depends(require_role(*ROLES_LEADS))):
    """Cartes KPI + CA potentiel du tableau de bord Prospects (maquette
    fournie par l'équipe) : nombre de prospects et valeur potentielle par
    statut, et un total de CA potentiel sur les leads pas encore inscrits.

    Portée volontairement limitée pour la valeur monétaire : seule la
    catégorie PERMIS (Récupération de points) a une grille de prix fiable et
    sans ambiguïté par ville (db.prix_formation_ville, Creil 220€ /
    Épinay-sur-Seine 179€ — voir services.lead_migration.compute_prix_effectif).
    Les autres catégories (VTC_TAXI, CACES, SSIAP...) ont plusieurs formations
    à des prix très différents sous la même catégorie en base : on ne peut
    pas deviner laquelle s'applique à un lead donné sans lien explicite
    formation_id sur le lead, donc leur valeur n'est comptée que si
    `prix_personnalise` a été saisi à la main sur la fiche."""
    from services.lead_migration import compute_prix_effectif

    query: Dict[str, Any] = {"is_test": {"$ne": True}}
    if ville:
        query["ville"] = ville
    if source:
        query["source"] = source
    leads = await db.leads.find(
        query, {"_id": 0, "statut": 1, "chaleur": 1, "category": 1, "ville": 1, "prix_personnalise": 1, "montant_encaisse": 1}
    ).to_list(20000)

    permis_formation_id = "e22bcca0-6656-4335-b6a6-8a06235a2770"
    permis_catalogue = 200.0
    grille_rows = await db.prix_formation_ville.find({"formation_id": permis_formation_id}, {"_id": 0}).to_list(100)
    grille = {row["ville"]: row["prix"] for row in grille_rows}

    def _montant(lead: dict) -> float:
        # Pour un lead payé, le CA réellement encaissé (synchronisé par le
        # webhook Stripe, voir services.lead_payment_sync) est connu avec
        # certitude — préféré à l'estimation catalogue utilisée pour les
        # qualifications encore "potentielles".
        if lead.get("statut") in ("paye", "inscrit") and lead.get("montant_encaisse"):
            return lead["montant_encaisse"]
        if lead.get("category") == "PERMIS":
            return compute_prix_effectif(lead.get("prix_personnalise"), grille.get(lead.get("ville")), permis_catalogue)
        if lead.get("prix_personnalise") is not None:
            return lead["prix_personnalise"]
        return 0.0

    buckets = {key: {"count": 0, "montant": 0.0} for key, _ in _STATS_BUCKETS}
    for lead in leads:
        statut = lead.get("statut") or "a_contacter"
        key = statut
        if key not in buckets:
            continue
        buckets[key]["count"] += 1
        buckets[key]["montant"] += _montant(lead)

    ca_potentiel = sum(buckets[k]["montant"] for k in ("a_contacter", "a_relancer", "rendez_vous"))

    return {
        "buckets": [
            {"statut": key, "label": label, "count": buckets[key]["count"], "montant": round(buckets[key]["montant"])}
            for key, label in _STATS_BUCKETS
        ],
        "ca_potentiel": round(ca_potentiel),
        "grille_permis": [{"ville": v, "prix": p} for v, p in grille.items()],
    }


@router.get("/campaigns")
async def list_distinct_campaigns(source: Optional[str] = None, user: dict = Depends(require_role(*ROLES_LEADS))):
    """Valeurs de campagne distinctes (champ `campaign`, renseigné pour les
    leads Cosmosia) — alimente le filtre par campagne du tableau Prospects
    Cosmosia, optionnellement restreint à une source donnée."""
    query: Dict[str, Any] = {"campaign": {"$nin": [None, ""]}}
    if source:
        query["source"] = source
    return await db.leads.distinct("campaign", query)


@router.get("/broadcast-targets")
async def broadcast_targets(interest_in: Optional[str] = None, user: dict = Depends(require_role(*ROLES_LEADS))):
    """Liste minimale (id/name/email) de TOUS les leads correspondant au filtre,
    sans le plafond de pagination de GET /leads (200) — utilisée par le bouton
    Campagne pour boucler côté client avec une vraie barre de progression,
    au lieu d'un seul gros appel serveur invisible depuis le navigateur."""
    query: Dict[str, Any] = {}
    if interest_in:
        values = [v for v in interest_in.split("|") if v]
        if values:
            query["interest"] = {"$in": values}
    return await db.leads.find(query, {"_id": 0, "id": 1, "name": 1, "email": 1}).to_list(20000)


@router.post("")
async def create_lead(payload: LeadIn, user: dict = Depends(require_role(*ROLES_LEADS))):
    lead = payload.model_dump()
    lead["id"] = str(uuid.uuid4())
    if lead.get("phone") and not lead.get("email") and "a_appeler" not in lead["tags"]:
        lead["tags"].append("a_appeler")
    lead["contacted"] = False
    lead["status"] = "nouveau"
    lead["source"] = "manuel"
    lead["category"] = _category_for_interest(lead.get("interest"))
    lead["created_at"] = now_iso()
    lead["updated_at"] = now_iso()
    await db.leads.insert_one(lead)
    lead.pop("_id", None)
    _leads_cache_clear()
    return lead


@router.put("/{lid}")
async def update_lead(lid: str, payload: LeadUpdate, user: dict = Depends(require_role(*ROLES_LEADS))):
    existing = await db.leads.find_one({"id": lid}, {"_id": 0})
    if not existing:
        raise HTTPException(status_code=404, detail="Lead introuvable")
    update = {k: v for k, v in payload.model_dump().items() if v is not None}
    if "interest" in update:
        update["category"] = _category_for_interest(update["interest"])
    # Horodatage de la note — pour un bon suivi commercial, savoir QUAND une
    # note a été écrite (et par qui) compte autant que son contenu. Tracé
    # aussi dans le journal d'activité pour apparaître dans le bilan détaillé
    # de l'employé (voir EmployeeAudit.jsx côté frontend).
    notes_changed = "notes" in update and update["notes"] != (existing.get("notes") or "")
    if notes_changed:
        update["notes_updated_at"] = now_iso()
        update["notes_updated_by"] = user["id"]
        update["notes_updated_by_name"] = user.get("name", "")
    # Qui a traité ce lead en dernier — colonne "Traité par" côté dashboard
    # (Marketing.jsx, onglet Cosmosia) + traçage dans le journal d'activité.
    #
    # La "qualification" envoyée ici (vocabulaire historique : a_contacter/
    # interesse/a_relancer/a_relancer_1_an/inscrit/...) n'est PLUS stockée
    # telle quelle — elle est traduite vers les champs unifiés statut/
    # chaleur/motif_cloture (services.lead_migration.map_legacy_status),
    # la SEULE source de vérité partagée avec l'onglet Cosmosia et l'onglet
    # Meta (voir demande du 2026-10-21 : qualifier un prospect sur une page
    # ne se reflétait pas sur les deux autres car chacune lisait/écrivait un
    # champ différent — `status` ici, `qualification` legacy côté Cosmosia,
    # `statut` côté Meta).
    new_qualification = update.get("qualification")
    qualification_changed = new_qualification is not None and new_qualification != statut_to_qualification(existing)
    if qualification_changed and new_qualification == "inscrit":
        # Automatique uniquement (services/lead_inscription_sync.py, 2026-12-14).
        from routers.meta_lead_import import QUALIF_INSCRIT_AUTO
        raise HTTPException(status_code=400, detail=QUALIF_INSCRIT_AUTO)
    if "qualification" in update:
        mapped = map_legacy_status(update.pop("qualification"))
        update["statut"] = mapped["statut"]
        update["chaleur"] = mapped["chaleur"]
        update["motif_cloture"] = mapped["motif_cloture"]
    if qualification_changed:
        update["qualified_by"] = user["id"]
        update["qualified_by_name"] = user.get("name", "")
        update["qualified_at"] = now_iso()
        # Qualifier un lead Cosmosia est un contact réel (l'agent vient de
        # l'évaluer) — sans ça, GET /employees/activity (colonne "Leads
        # contactés") ne comptait jamais ces leads, puisque seul le flux de
        # Prospects classique ("status"/"contacted") y était pris en compte.
        update.setdefault("contacted", True)
        update.setdefault("last_contacted_by", user["id"])
        update.setdefault("last_contacted_at", now_iso())
    # Suivi rigoureux du Centre d'appel : un déplacement de carte (colonne du
    # kanban) ou une réattribution à un autre agent sont des actions tout
    # aussi réelles qu'une note ou une qualification — tracées de la même
    # façon pour qu'un responsable puisse reconstituer qui a fait quoi, quand
    # (voir GET /leads/{lid}/activity, consommé par CentreAppel.jsx, et le
    # journal global de la page Activité).
    pipeline_status_changed = "pipeline_status" in update and update["pipeline_status"] != existing.get("pipeline_status")
    assigned_to_changed = "assigned_to" in update and update["assigned_to"] != existing.get("assigned_to")

    contact_event = bool(update.get("contacted")) or update.get("status") in ("contacte", "interesse", "pas_interesse")
    if contact_event:
        update["last_contacted_by"] = user["id"]
        update.setdefault("last_contacted_at", now_iso())
        await log_action(user, "lead_contacte", "lead", lid, {"status": update.get("status"), "name": existing.get("name")})
    update["updated_at"] = now_iso()
    mongo_update = {"$set": update}
    # Une nouvelle note = une nouvelle tentative de contact (le staff vient
    # de parler/écrire au prospect et le consigne) — compte comme une
    # relance au même titre qu'un appel loggé (call_center.py) ou un
    # changement de qualification, pour que "Suivi" reflète toute action
    # réelle sur ce lead, pas seulement les appels formellement loggés.
    if notes_changed or qualification_changed or contact_event:
        mongo_update["$inc"] = {"relance_count": 1}
    if notes_changed and update["notes"]:
        # Historique des notes — permet d'ajouter une NOUVELLE note sans
        # perdre les précédentes (contrairement à `notes`, simple champ texte
        # écrasé à chaque sauvegarde). $slice garde les 20 plus récentes.
        mongo_update["$push"] = {"notes_history": {
            "$each": [{"text": update["notes"], "at": update["notes_updated_at"], "by_id": user["id"], "by_name": user.get("name", "")}],
            "$slice": -20,
        }}
    await db.leads.update_one({"id": lid}, mongo_update)
    _leads_cache_clear()
    if notes_changed:
        await log_action(user, "lead_note", "lead", lid, {"name": existing.get("name"), "note": update["notes"]})
    if new_qualification == NO_RESPONSE_QUALIFICATION and statut_to_qualification(existing) != NO_RESPONSE_QUALIFICATION:
        await send_no_response_followup(existing.get("name"), existing.get("email"))
    if qualification_changed:
        await log_action(user, "lead_qualifie", "lead", lid, {
            "name": existing.get("name"), "qualification": new_qualification,
        })
        if new_qualification == "inscrit":
            await send_push_to_users(
                [user["id"]], "🎉 Lead converti !",
                f"{existing.get('name') or 'Un prospect'} vient d'être marqué Inscrit — bravo !", "/admin/marketing",
            )
    if pipeline_status_changed:
        await log_action(user, "lead_pipeline_status", "lead", lid, {
            "name": existing.get("name"), "pipeline_status": update["pipeline_status"],
        })
    if assigned_to_changed:
        assignee = await db.users.find_one({"id": update["assigned_to"]}, {"_id": 0, "name": 1}) if update.get("assigned_to") else None
        await log_action(user, "lead_assigne", "lead", lid, {
            "name": existing.get("name"), "assigned_to_name": assignee.get("name") if assignee else None,
        })
    result = await db.leads.find_one({"id": lid}, {"_id": 0})
    if result:
        result["qualification"] = statut_to_qualification(result)
    return result


@router.delete("/{lid}")
async def delete_lead(lid: str, user: dict = Depends(require_role(*ROLES_LEADS))):
    await db.leads.delete_one({"id": lid})
    _leads_cache_clear()
    return {"ok": True}


@router.post("/bulk-delete")
async def bulk_delete_leads(payload: Dict[str, List[str]], user: dict = Depends(require_role(*ROLES_LEADS))):
    ids = payload.get("lead_ids", [])
    if not ids:
        raise HTTPException(status_code=400, detail="Aucun lead sélectionné")
    result = await db.leads.delete_many({"id": {"$in": ids}})
    _leads_cache_clear()
    return {"deleted": result.deleted_count}


@router.post("/import/json")
async def import_leads_json(payload: LeadImportJsonIn, user: dict = Depends(require_role(*ROLES_LEADS))):
    leads = [l for raw in payload.leads if (l := _normalize_lead({**raw, "_source": "import_json"}))]
    return await _insert_leads_dedup(leads)


@router.post("/import/xlsx")
async def import_leads_xlsx(file: UploadFile = File(...), user: dict = Depends(require_role(*ROLES_LEADS))):
    try:
        import openpyxl
    except ImportError:
        raise HTTPException(status_code=500, detail="openpyxl n'est pas installé (pip install openpyxl)")
    data = await file.read()
    try:
        wb = openpyxl.load_workbook(__import__("io").BytesIO(data), data_only=True)
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Fichier Excel illisible: {e}")

    all_leads = []
    for sheet_name in wb.sheetnames:
        ws = wb[sheet_name]
        rows = list(ws.iter_rows(values_only=True))

        # Première ligne non-vide (au moins 2 cellules remplies)
        first_idx = next(
            (i for i, row in enumerate(rows) if sum(1 for c in row if c is not None) >= 2),
            None
        )
        if first_idx is None:
            continue

        candidate = rows[first_idx]
        source = f"import_xlsx_{sheet_name}"

        # 1. Format TDL planning ?
        col_map = _detect_tdl_planning_columns(list(candidate))
        if col_map:
            for row in rows[first_idx + 1:]:
                if not any(row):
                    continue
                lead = _normalize_lead_tdl(row, col_map, f"import_xlsx_tdl_{sheet_name}")
                if lead:
                    all_leads.append(lead)
            continue

        # 2. La première ligne ressemble-t-elle à des en-têtes ?
        if _looks_like_header(candidate):
            clean_headers = [_clean_header(h) for h in candidate]
            if clean_headers and not clean_headers[0]:
                clean_headers[0] = "prenom"
            for row in rows[first_idx + 1:]:
                if not any(row):
                    continue
                raw = {clean_headers[i]: row[i] for i in range(min(len(clean_headers), len(row))) if clean_headers[i]}
                raw["_source"] = source
                lead = _normalize_lead(raw)
                if lead:
                    all_leads.append(lead)
        else:
            # 3. Pas d'en-têtes : détecter les colonnes par le contenu
            data_rows = [r for r in rows[first_idx:] if any(r)]
            col_map_content = _infer_columns_by_content(data_rows)
            for row in data_rows:
                lead = _normalize_lead_from_colmap(row, col_map_content, source)
                if lead:
                    all_leads.append(lead)

    if not all_leads:
        raise HTTPException(status_code=400, detail="Aucune donnée exploitable trouvée dans le fichier")
    return await _insert_leads_dedup(all_leads)


@router.post("/import/from-inscriptions")
async def import_leads_from_inscriptions(user: dict = Depends(require_role(*ROLES_LEADS))):
    inscriptions = await db.inscriptions.find({}, {"_id": 0}).to_list(5000)
    leads = [
        l for ins in inscriptions
        if (l := _normalize_lead({
            "name": ins.get("student_name"), "email": ins.get("student_email"),
            "phone": ins.get("student_phone"), "interest": ins.get("formation_title", ""),
            "_source": "inscription",
        }))
    ]
    return await _insert_leads_dedup(leads)


@router.get("/{lid}/emails")
async def list_lead_emails(lid: str, user: dict = Depends(require_role(*ROLES_LEADS))):
    return await db.email_logs.find(
        {"lead_id": lid}, {"_id": 0, "body": 0}
    ).sort("created_at", -1).to_list(200)


@router.get("/{lid}/activity")
async def lead_activity(lid: str, user: dict = Depends(require_role(*ROLES_LEADS))):
    """Historique complet de ce prospect (qui a fait quoi, quand) — notes,
    qualifications, déplacements de colonne du Centre d'appel, attributions,
    demandes de documents... voir services/activity.log_action, appelé à
    chaque modification notable dans update_lead et request_documents."""
    return await db.activity_log.find(
        {"target_type": "lead", "target_id": lid}, {"_id": 0}
    ).sort("at", -1).to_list(200)


@router.post("/{lid}/request-documents")
async def request_documents(lid: str, payload: DocumentRequestIn, user: dict = Depends(require_role(*ROLES_LEADS))):
    """Envoie au prospect un email listant les pièces à fournir (ex: pièce
    d'identité, permis, justificatif de domicile) — préparation du dossier
    par les agents du Centre d'appel, avant la finalisation de l'inscription."""
    lead = await db.leads.find_one({"id": lid}, {"_id": 0})
    if not lead:
        raise HTTPException(status_code=404, detail="Lead introuvable")
    if not lead.get("email"):
        raise HTTPException(status_code=400, detail="Ce prospect n'a pas d'adresse email")
    if not payload.documents:
        raise HTTPException(status_code=400, detail="Sélectionnez au moins un document à demander")

    items = "".join(f"<li>{d}</li>" for d in payload.documents)
    body = (
        f"Bonjour {lead.get('name', '')},<br><br>"
        "Afin de finaliser votre dossier, merci de nous transmettre les documents suivants "
        f"par réponse à cet email :<ul>{items}</ul>"
        + (f"<p>{payload.message}</p>" if payload.message else "")
        + "<br>Cordialement,<br>L'équipe TDL Formation"
    )
    log = await send_email(lead["email"], "Documents à nous transmettre — TDL Formation", body, extra={"lead_id": lid})
    if log["status"] not in ("sent", "mocked"):
        raise HTTPException(status_code=502, detail="Échec de l'envoi de l'email")

    if lead.get("phone"):
        docs_line = ", ".join(payload.documents)
        await send_sms(
            lead["phone"],
            f"TDL Formation : merci de nous transmettre ces documents pour finaliser votre dossier : {docs_line}.",
            extra={"lead_id": lid}, category="documents",
        )

    await db.leads.update_one({"id": lid}, {"$set": {
        "documents_requested": payload.documents,
        "documents_requested_at": now_iso(),
        "documents_requested_by": user["id"],
        "updated_at": now_iso(),
    }})
    _leads_cache_clear()
    await log_action(user, "lead_demande_documents", "lead", lid, {"name": lead.get("name"), "documents": payload.documents})
    return {"sent": True, "documents": payload.documents}


@router.post("/relance/single")
async def send_relance_single(payload: LeadRelanceSingleIn, user: dict = Depends(require_role(*ROLES_LEADS))):
    lead = await db.leads.find_one({"id": payload.lead_id}, {"_id": 0})
    if not lead:
        raise HTTPException(status_code=404, detail="Lead introuvable")
    if not lead.get("email"):
        return {"sent": False, "reason": "no_email"}
    body = payload.body.replace("{{name}}", lead.get("name", ""))
    log = await send_email(lead["email"], payload.subject, body, extra={"lead_id": payload.lead_id, "relance_manuelle": True})
    if log["status"] not in ("sent", "mocked"):
        return {"sent": False, "reason": log["status"]}
    update = {"updated_at": now_iso()}
    if payload.mark_contacted:
        update["contacted"] = True
        update["last_contacted_at"] = now_iso()
        update["last_contacted_by"] = user["id"]
        update["status"] = "contacte"
    await db.leads.update_one({"id": payload.lead_id}, {"$set": update})
    if payload.add_tag:
        await db.leads.update_one({"id": payload.lead_id}, {"$addToSet": {"tags": payload.add_tag}})
    _leads_cache_clear()
    return {"sent": True}


@router.post("/relance")
async def send_relance(payload: LeadRelanceIn, user: dict = Depends(require_role(*ROLES_LEADS))):
    if not payload.lead_ids:
        raise HTTPException(status_code=400, detail="Aucun lead sélectionné")
    leads = await db.leads.find({"id": {"$in": payload.lead_ids}}, {"_id": 0}).to_list(len(payload.lead_ids))
    sent, no_email = 0, 0
    for lead in leads:
        if not lead.get("email"):
            no_email += 1
            continue
        body = payload.body.replace("{{name}}", lead.get("name", ""))
        log = await send_email(lead["email"], payload.subject, body, extra={"lead_id": lead["id"], "relance_manuelle": True})
        if log["status"] not in ("sent", "mocked"):
            continue
        sent += 1
        update = {"updated_at": now_iso()}
        if payload.mark_contacted:
            update["contacted"] = True
            update["last_contacted_at"] = now_iso()
            update["last_contacted_by"] = user["id"]
            update["status"] = "contacte"
        await db.leads.update_one({"id": lead["id"]}, {"$set": update})
        if payload.add_tag:
            await db.leads.update_one({"id": lead["id"]}, {"$addToSet": {"tags": payload.add_tag}})
    if sent:
        _leads_cache_clear()
    return {"sent": sent, "skipped_no_email": no_email}


@router.post("/broadcast")
async def send_broadcast(payload: LeadBroadcastIn, user: dict = Depends(require_role(*ROLES_LEADS))):
    """Lance une campagne email sur TOUS les leads correspondant au(x) intérêt(s)
    choisi(s) (toute la base, pas seulement la page affichée) — même mécanique
    d'envoi que /leads/relance, mais le filtre remplace la sélection manuelle."""
    query: Dict[str, Any] = {}
    if payload.interest_in:
        values = [v for v in payload.interest_in.split("|") if v]
        if values:
            query["interest"] = {"$in": values}

    leads = await db.leads.find(query, {"_id": 0, "id": 1, "email": 1}).to_list(100000)
    ids = [l["id"] for l in leads if l.get("email")]
    # Mise en file (services/email_campaigns.py) : envoi en tâche de fond,
    # étalé dans le plafond horaire du marketing, sans dépendre de l'onglet
    # du navigateur (demande du 2026-11-12).
    from services.email_campaigns import create_campaign
    campaign = await create_campaign("broadcast", payload.subject, payload.body, ids, user,
                                     mark_contacted=payload.mark_contacted, add_tag=payload.add_tag)
    return {"queued": True, "campaign": campaign, "skipped_no_email": len(leads) - len(ids), "total_matched": len(leads)}

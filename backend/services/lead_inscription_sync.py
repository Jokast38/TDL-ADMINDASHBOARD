"""Qualification des prospects tirée des inscriptions (demande du 2026-12-14).

L'équipe confondait « Inscrit » et « a payé ». Désormais :
- « Inscrit » se pose automatiquement, et seulement quand une inscription
  du prospect est payée ou CPF validé (payment_status « paid » /
  « cpf_valide ») — le paiement seul suffit, la finalisation par un agent
  n'est pas exigée (décision du 2026-12-14) ;
- « En cours d'inscription » : une inscription existe (non annulée) mais
  n'est pas encore payée ;
- un prospect resté « Inscrit » sans inscription payée est ramené à
  « En cours d'inscription ».

Le prospect est relié à ses inscriptions par `inscription_id`, l'email ou
le téléphone. La synchro tourne après chaque création / modification /
annulation d'inscription et chaque paiement, et toutes les 15 minutes
(server.py, _payment_sync_loop) en filet de sécurité.

Depuis le 2026-12-16 (« une réelle synchro entre les inscriptions et tous les
leads ») : une inscription non annulée sans aucun prospect correspondant
(inscription sur place, en ligne, import Excel...) crée son prospect, déjà
qualifié « Inscrit » ou « En cours d'inscription », relié par
`inscription_id`. Une même personne inscrite plusieurs fois = un seul
prospect. Aucun message n'est envoyé à la création.
"""
import uuid
import logging
from typing import Dict, Iterable, List, Optional

from core.database import db
from core.utils import now_iso

log = logging.getLogger(__name__)

PAYES = ("paid", "cpf_valide")
ANNULEES = ("annulee", "cancelled", "annule")
# Statuts que la synchro peut faire passer à « En cours d'inscription » :
# jamais un prospect clos (non intéressé) ni un « Payé » par lien de paiement.
_VERS_EN_COURS = (None, "", "a_contacter", "a_relancer", "rendez_vous", "injoignable", "inscrit")
_CHAMPS_INSC = {"_id": 0, "id": 1, "student_email": 1, "student_phone": 1, "status": 1,
                "payment_status": 1, "contact_status": 1, "student_name": 1, "formation_title": 1,
                "category": 1, "source": 1, "created_at": 1}


def inscription_validee(insc: dict) -> bool:
    return insc.get("status") not in ANNULEES and insc.get("payment_status") in PAYES


def etat_inscriptions(inscriptions: Iterable[dict]) -> Optional[str]:
    """« inscrit », « en_cours_inscription » ou None (aucune inscription)."""
    actives = [i for i in inscriptions if i.get("status") not in ANNULEES]
    if any(inscription_validee(i) for i in actives):
        return "inscrit"
    return "en_cours_inscription" if actives else None


def statut_cible(statut: Optional[str], etat: Optional[str]) -> Optional[str]:
    """Nouveau statut du prospect, ou None s'il ne change pas."""
    if etat == "inscrit":
        return None if statut == "inscrit" else "inscrit"
    # Pas d'inscription validée : « Inscrit » redescend, les autres statuts
    # ouverts passent « En cours » s'il existe une inscription.
    if statut == "inscrit" or (etat == "en_cours_inscription" and statut in _VERS_EN_COURS):
        return "en_cours_inscription"
    return None


def _cle_tel(v) -> str:
    digits = "".join(c for c in str(v or "") if c.isdigit())
    return digits[-9:] if len(digits) >= 9 else ""


class _Index:
    def __init__(self, inscriptions: List[dict]):
        self.par_id, self.par_email, self.par_tel = {}, {}, {}
        for i in inscriptions:
            self.par_id[i["id"]] = i
            if i.get("student_email"):
                self.par_email.setdefault(i["student_email"].strip().lower(), []).append(i)
            if _cle_tel(i.get("student_phone")):
                self.par_tel.setdefault(_cle_tel(i.get("student_phone")), []).append(i)

    def du_prospect(self, p: dict) -> List[dict]:
        trouvees: Dict[str, dict] = {}
        if p.get("inscription_id") in self.par_id:
            trouvees[p["inscription_id"]] = self.par_id[p["inscription_id"]]
        for i in self.par_email.get((p.get("email") or "").strip().lower(), []):
            trouvees[i["id"]] = i
        for i in self.par_tel.get(_cle_tel(p.get("phone")), []):
            trouvees[i["id"]] = i
        return list(trouvees.values())


async def _appliquer(prospects: List[dict], index: _Index, dry_run: bool = False) -> List[dict]:
    changes = []
    for p in prospects:
        legacy = p["_coll"] == "meta_lead_imports"
        actuel = p.get("qualification") if legacy else p.get("statut")
        nouveau = statut_cible(actuel, etat_inscriptions(index.du_prospect(p)))
        if not nouveau:
            continue
        changes.append({"id": p["id"], "collection": p["_coll"], "name": p.get("name"), "avant": actuel, "apres": nouveau})
        if dry_run:
            continue
        champs = {"qualification": nouveau} if legacy else {"statut": nouveau, "chaleur": None, "motif_cloture": None}
        await getattr(db, p["_coll"]).update_one({"id": p["id"]}, {"$set": {
            **champs, "qualification_auto_le": now_iso(), "updated_at": now_iso()}})
    if changes and not dry_run:
        try:
            from routers.leads import _leads_cache_clear
            _leads_cache_clear()
        except Exception:  # noqa: BLE001
            pass
    return changes


_CHAMPS_PROSPECT = {"_id": 0, "id": 1, "name": 1, "email": 1, "phone": 1, "inscription_id": 1, "statut": 1, "qualification": 1}


async def _prospects(query: dict) -> List[dict]:
    out = [{**p, "_coll": "leads"} for p in await db.leads.find(query, _CHAMPS_PROSPECT).to_list(50000)]
    # Anciens imports Meta pas encore repris dans db.leads (champ `qualification`).
    repris = set(await db.leads.distinct("legacy_ids.meta_lead_imports"))
    out += [{**p, "_coll": "meta_lead_imports"} for p in await db.meta_lead_imports.find(query, _CHAMPS_PROSPECT).to_list(50000)
            if p["id"] not in repris]
    return out


async def synchroniser_tout(dry_run: bool = False) -> List[dict]:
    inscriptions = await db.inscriptions.find({}, _CHAMPS_INSC).to_list(100000)
    prospects = await _prospects({})
    crees = await creer_prospects_manquants(inscriptions, prospects, dry_run)
    changes = [{"id": l["id"], "collection": "leads", "name": l["name"], "avant": None, "apres": l["statut"], "cree": True}
               for l in crees]
    return changes + await _appliquer(prospects, _Index(inscriptions), dry_run)


async def synchroniser_inscription(insc_id: str) -> List[dict]:
    """Après création / modification / paiement d'une inscription : met à
    jour les prospects qui y correspondent. Ne lève jamais d'exception."""
    try:
        insc = await db.inscriptions.find_one({"id": insc_id}, _CHAMPS_INSC)
        if not insc:
            return []
        ou = [{"inscription_id": insc_id}]
        if insc.get("student_email"):
            ou.append({"email": {"$regex": f"^{_re_escape(insc['student_email'].strip())}$", "$options": "i"}})
        tel = _cle_tel(insc.get("student_phone"))
        if tel:
            ou.append({"phone": {"$regex": f"{tel}$"}})
        prospects = await _prospects({"$or": ou})
        if not prospects:
            # Aucun prospect pour cette personne : on le crée (2026-12-16).
            ou_insc = [{"id": insc_id}]
            if insc.get("student_email"):
                ou_insc.append({"student_email": {"$regex": f"^{_re_escape(insc['student_email'].strip())}$", "$options": "i"}})
            if tel:
                ou_insc.append({"student_phone": {"$regex": f"{tel}$"}})
            siennes = await db.inscriptions.find({"$or": ou_insc}, _CHAMPS_INSC).to_list(100)
            crees = await creer_prospects_manquants(siennes, [])
            return [{"id": l["id"], "collection": "leads", "name": l["name"], "avant": None, "apres": l["statut"], "cree": True}
                    for l in crees]
        # Toutes les inscriptions de ces prospects (une autre peut être validée).
        emails = list({(p.get("email") or "").strip() for p in prospects if p.get("email")})
        q = [{"id": {"$in": [p["inscription_id"] for p in prospects if p.get("inscription_id")] + [insc_id]}}]
        q += [{"student_email": {"$regex": f"^{_re_escape(e)}$", "$options": "i"}} for e in emails]
        tels = {_cle_tel(p.get("phone")) for p in prospects} - {""}
        q += [{"student_phone": {"$regex": f"{t}$"}} for t in tels]
        inscriptions = await db.inscriptions.find({"$or": q}, _CHAMPS_INSC).to_list(500)
        return await _appliquer(prospects, _Index(inscriptions))
    except Exception as e:  # noqa: BLE001
        log.warning(f"Synchro prospect ← inscription {insc_id} : {e}")
        return []


# --- Création du prospect d'une inscription (2026-12-16) --------------------

def source_prospect(source_inscription: Optional[str]) -> str:
    """Origine du prospect créé, rangée dans le bon onglet d'origine
    (core.config.canonicalize_lead_origin)."""
    s = (source_inscription or "").lower()
    if s == "admin_walkin":
        return "inscription_sur_place"
    if s == "inscription_publique":
        return "inscription_site"
    if "vtc_taxi" in s:
        return "inscription_vtc_taxi_excel"
    return "inscription"


def prospect_depuis_inscriptions(inscriptions: List[dict]) -> dict:
    """Prospect d'une personne à partir de ses inscriptions (la plus ancienne
    donne l'origine et la date, la plus récente la formation)."""
    tri = sorted(inscriptions, key=lambda i: i.get("created_at") or "")
    premiere, derniere = tri[0], tri[-1]
    def champ(k):
        return next((i.get(k) for i in reversed(tri) if i.get(k)), None)
    email = (champ("student_email") or "").strip().lower() or None
    phone = champ("student_phone")
    statut = etat_inscriptions(tri) or "en_cours_inscription"
    maintenant = now_iso()
    return {
        "id": str(uuid.uuid4()), "name": champ("student_name") or email or phone or "Inscrit sans nom",
        "email": email, "phone": phone, "interest": derniere.get("formation_title") or "",
        "category": derniere.get("category"), "notes": "", "tags": [], "contacted": True,
        "status": "nouveau", "statut": statut, "chaleur": None, "motif_cloture": None,
        "source": source_prospect(premiere.get("source")), "inscription_id": derniere["id"],
        "cree_depuis_inscription": True, "qualification_auto_le": maintenant,
        "created_at": premiere.get("created_at") or maintenant, "updated_at": maintenant,
    }


def personnes_sans_prospect(inscriptions: List[dict], prospects: List[dict]) -> List[List[dict]]:
    """Inscriptions non annulées qu'aucun prospect ne couvre, regroupées par
    personne (même email ou même téléphone)."""
    lies, emails, tels = set(), set(), set()
    for p in prospects:
        if p.get("inscription_id"):
            lies.add(p["inscription_id"])
        if (p.get("email") or "").strip():
            emails.add(p["email"].strip().lower())
        if _cle_tel(p.get("phone")):
            tels.add(_cle_tel(p.get("phone")))
    groupes: List[List[dict]] = []
    par_cle: Dict[str, int] = {}
    for i in sorted(inscriptions, key=lambda x: x.get("created_at") or ""):
        if i.get("status") in ANNULEES:
            continue
        email = (i.get("student_email") or "").strip().lower()
        tel = _cle_tel(i.get("student_phone"))
        if not email and not tel:
            continue
        if i["id"] in lies or (email and email in emails) or (tel and tel in tels):
            continue
        cles = [k for k in (f"e:{email}" if email else "", f"t:{tel}" if tel else "") if k]
        n = next((par_cle[k] for k in cles if k in par_cle), None)
        if n is None:
            n = len(groupes)
            groupes.append([])
        groupes[n].append(i)
        for k in cles:
            par_cle[k] = n
    return groupes


async def creer_prospects_manquants(inscriptions: List[dict], prospects: List[dict], dry_run: bool = False) -> List[dict]:
    crees = []
    for groupe in personnes_sans_prospect(inscriptions, prospects):
        lead = prospect_depuis_inscriptions(groupe)
        crees.append(lead)
        if not dry_run:
            await db.leads.insert_one(dict(lead))
    if crees and not dry_run:
        log.info(f"Synchro inscriptions → prospects : {len(crees)} prospect(s) créé(s)")
        try:
            from routers.leads import _leads_cache_clear
            _leads_cache_clear()
        except Exception:  # noqa: BLE001
            pass
    return crees


def _re_escape(s: str) -> str:
    import re
    return re.escape(s)

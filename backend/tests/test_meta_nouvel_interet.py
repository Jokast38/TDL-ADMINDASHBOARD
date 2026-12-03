"""Leads Meta (2026-12-03) : une personne déjà connue qui revient par une
autre campagne = nouveau lead à appeler ; même campagne = fiche mise à jour
avec les nouvelles réponses."""
import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "test")
os.environ.setdefault("JWT_SECRET", "test")

import pytest  # noqa: E402

from services import meta_lead_upsert as up  # noqa: E402


def _get(doc, key):
    cur = [doc]
    for part in key.split("."):
        nxt = []
        for c in cur:
            v = c.get(part) if isinstance(c, dict) else None
            nxt.extend(v if isinstance(v, list) else [v])
        cur = nxt
    return cur


def _matches(doc, q):
    for k, cond in q.items():
        if k == "$or":
            if not any(_matches(doc, x) for x in cond):
                return False
            continue
        vals = _get(doc, k)
        if isinstance(cond, dict) and "$in" in cond:
            if not any(v in cond["$in"] for v in vals):
                return False
        elif cond not in vals:
            return False
    return True


class _Cursor:
    def __init__(self, docs):
        self.docs = docs

    def sort(self, field, direction=1):
        self.docs.sort(key=lambda d: d.get(field) or "", reverse=direction < 0)
        return self

    async def to_list(self, _n):
        return [dict(d) for d in self.docs]


class _Coll:
    def __init__(self):
        self.docs = []

    def find(self, q=None, _p=None):
        return _Cursor([d for d in self.docs if _matches(d, q or {})])

    async def find_one(self, q, _p=None):
        return next((dict(d) for d in self.docs if _matches(d, q)), None)

    async def insert_one(self, doc):
        self.docs.append(dict(doc))

    async def update_one(self, q, u):
        for d in self.docs:
            if _matches(d, q):
                d.update(u["$set"])
                return


class _Db:
    def __init__(self):
        self.leads, self.inscriptions = _Coll(), _Coll()


@pytest.fixture
def db(monkeypatch):
    fake = _Db()
    monkeypatch.setattr(up, "db", fake)
    import routers.leads as rl
    monkeypatch.setattr(rl, "_leads_cache_clear", lambda: None)
    fake.leads.docs.append({
        "id": "ancien", "name": "Karim B", "email": "k@x.fr", "phone": "0611223344", "category": "PERMIS",
        "campaign_name": "Récup points Épinay", "statut": "perdu", "created_at": "2026-10-01T10:00:00",
        "meta_details": {"meta_lead_id": "l:1", "form_name": "Stage points", "answers": {"ville": "Épinay"}},
    })
    return fake


def _arrivee(meta_id, campagne, form, category="PERMIS", answers=None, **kw):
    return up.enregistrer_lead_meta(
        name="Karim B", email=kw.get("email", "k@x.fr"), phone=kw.get("phone", "0611223344"),
        meta_details={"meta_lead_id": meta_id, "form_name": form, "answers": answers or {}},
        campaign_name=campagne, form_name=form, ville=None, category=category,
    )


def test_autre_campagne_nouveau_lead_a_appeler(db):
    res, lead = asyncio.run(_arrivee("l:2", "Formation VTC", "VTC", category="VTC_TAXI", answers={"permis_depuis": "5 ans"}))
    assert res == up.NOUVEL_INTERET and lead["statut"] == "a_contacter" and lead["nouvel_interet"]
    assert lead["lead_precedent_id"] == "ancien" and "Récup points Épinay" in lead["notes"]
    assert lead["meta_details"]["answers"] == {"permis_depuis": "5 ans"} and lead["category"] == "VTC_TAXI"
    assert len(db.leads.docs) == 2 and db.leads.docs[0]["statut"] == "perdu"  # l'ancienne fiche ne bouge pas
    # Le même lead Meta relu (synchro suivante, import CSV) n'est pas recréé.
    assert asyncio.run(_arrivee("2", "Formation VTC", "VTC", category="VTC_TAXI"))[0] == up.DEJA_IMPORTE


def test_meme_campagne_fiche_mise_a_jour_avec_les_nouvelles_reponses(db):
    res, lead = asyncio.run(_arrivee("l:3", "Récup points Épinay", "Stage points", answers={"ville": "Creil"}))
    assert res == up.MIS_A_JOUR and lead is None and len(db.leads.docs) == 1
    fiche = db.leads.docs[0]
    assert fiche["meta_details"]["answers"] == {"ville": "Creil"}
    assert fiche["meta_historique"][0]["answers"] == {"ville": "Épinay"}


def test_inscrit_a_une_autre_formation_reste_un_nouvel_interet(db):
    db.inscriptions.docs.append({"student_email": "k@x.fr", "status": "active", "category": "PERMIS"})
    assert asyncio.run(_arrivee("l:4", "Récup points Creil", "Stage Creil"))[0] == up.DEJA_INSCRIT
    assert asyncio.run(_arrivee("l:5", "Formation VTC", "VTC", category="VTC_TAXI"))[0] == up.NOUVEL_INTERET


def test_personne_inconnue(db):
    res, lead = asyncio.run(_arrivee("l:6", "Récup points Épinay", "Stage points", email="z@x.fr", phone="0700000000"))
    assert res == up.NOUVEAU and not lead.get("nouvel_interet")


def test_comparaison_sans_nom_de_campagne():
    lead = {"meta_details": {"form_name": "Stage points"}, "category": "PERMIS"}
    assert up.meme_interet(lead, None, "stage  points", "PERMIS")
    assert not up.meme_interet(lead, None, "VTC", "VTC_TAXI")
    assert up.meme_interet({}, None, None, None)  # rien à comparer : pas de doublon

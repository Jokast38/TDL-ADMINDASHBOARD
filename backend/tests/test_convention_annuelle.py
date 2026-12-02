"""Conventions annuelles des formateurs (2026-12-02) et confirmation de
session aux formateurs à J-8."""
import asyncio
import io
import os
import sys
from datetime import date, timedelta

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "test")
os.environ.setdefault("JWT_SECRET", "test")

import pytest  # noqa: E402
from pypdf import PdfReader  # noqa: E402

from services import convention_annuelle as ca  # noqa: E402
from services import staff_notify  # noqa: E402

ANNEE = date.today().year


def _get(doc, key):
    return doc.get(key)


def _ok(value, cond):
    if isinstance(cond, dict):
        for op, v in cond.items():
            if op == "$in" and value not in v:
                return False
            if op == "$ne" and value == v:
                return False
            if op == "$gte" and not (value is not None and value >= v):
                return False
            if op == "$gt" and not (value is not None and value > v):
                return False
            if op == "$lte" and not (value is not None and value <= v):
                return False
        return True
    if isinstance(value, list):
        return cond in value
    return value == cond


def _matches(doc, q):
    for k, cond in q.items():
        if k == "$or":
            if not any(_matches(doc, x) for x in cond):
                return False
        elif not _ok(_get(doc, k), cond):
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

    async def update_one(self, q, u, upsert=False):
        for d in self.docs:
            if _matches(d, q):
                d.update(u.get("$set", {}))
                return
        if upsert:
            self.docs.append({**q, **u.get("$set", {})})


class _Db:
    def __init__(self):
        self._c = {}

    def __getattr__(self, name):
        if name.startswith("_"):
            raise AttributeError(name)
        return self._c.setdefault(name, _Coll())


@pytest.fixture
def env(monkeypatch):
    db = _Db()
    store = {}
    monkeypatch.setattr(ca, "db", db)

    async def put(path, data, _ct):
        store[path] = data
        return {"path": path}

    async def get(path):
        return store[path], "image/png"
    monkeypatch.setattr(ca, "put_object", put)
    monkeypatch.setattr(ca, "get_object", get)
    db.formations.docs.append({"id": "recup", "category": "PERMIS"})
    db.settings.docs.append({"id": "global", "attestation_directeur_nom": "TAFIAL RODDY", "attestation_agrement_numero": "R2309300020"})
    u = {"id": "f1", "name": "Rémy BRUTEL-VUILMET", "nom": "BRUTEL-VUILMET", "prenom": "Rémy", "titre": "Formateur BAFM",
         "agrement_bafm_numero": "B2106000010", "role": "animateur", "assigned_categories": ["PERMIS"]}
    db.users.docs.append(u)
    db.stages.docs.append({"id": "s1", "formation_id": "recup", "date_debut": f"{ANNEE}-12-09", "date_fin": f"{ANNEE}-12-10",
                           "lieu_adresse": "27 Pl. Saint-Médard, 60100 Creil, France", "lieu_ville": "Creil", "animateur_ids": ["f1"]})
    return db, store, u


def _png():
    from PIL import Image
    buf = io.BytesIO()
    Image.new("RGB", (40, 20), "white").save(buf, "PNG")
    return buf.getvalue()


def _texte(pdf):
    return "".join(p.extract_text() or "" for p in PdfReader(io.BytesIO(pdf)).pages)


def test_validation_impossible_sans_infos(env):
    _, _, u = env
    with pytest.raises(ValueError) as e:
        asyncio.run(ca.valider(u, ANNEE, _png()))
    assert "Adresse" in str(e.value) and "Civilité" in str(e.value) and "Tarif convenu" in str(e.value)


def test_convention_validee_puis_mise_a_jour_quand_une_date_est_ajoutee(env):
    db, store, u = env
    u["convention_infos"] = {"civilite": "M.", "adresse": "7 Bis Rue du Bout de la Ville", "code_postal": "60440",
                             "ville": "Péroy-les-Gombries"}
    u["convention_tarif_ht"] = 900.0  # somme convenue avec Roddy, saisie par le formateur
    db.users.docs[0].update(u)
    doc = asyncio.run(ca.valider(u, ANNEE, _png()))
    txt = _texte(doc["pdf_bytes"])
    assert f"Convention de prestation de services {ANNEE}" in txt and "Mr BRUTEL-VUILMET Rémy" in txt
    assert f"09-12-{ANNEE} au 10-12-{ANNEE}" in txt and "27 Place Saint-Médard, 60100 Creil" in txt
    assert "8H30-12H30 et 13H30-16H30" in txt and "900€ ht pour le stage de 2 jours" in txt
    assert "TAFIAL Roddy" in txt and "R2309300020" in txt and "B2106000010" in txt

    # Nouvelle date la même année -> l'annexe est refaite avec la même signature.
    db.stages.docs.append({"id": "s2", "formation_id": "recup", "date_debut": f"{ANNEE}-12-21", "date_fin": f"{ANNEE}-12-22",
                           "lieu_adresse": "59 avenue Joffre", "lieu_ville": "Épinay-sur-Seine (93)", "animateur_ids": ["f1"]})
    db.users.docs[0]["convention_tarif_ht"] = 1000.0  # corrigé après signature : la convention signée garde 900
    assert asyncio.run(ca.regenerer("f1")) == 1
    txt = _texte(store[doc["pdf_path"]])
    assert "900€ ht" in txt
    assert f"21-12-{ANNEE} au 22-12-{ANNEE}" in txt and "59 avenue Joffre, 93800 Épinay-sur-Seine" in txt
    etat = asyncio.run(ca.etat(db.users.docs[0] | {"convention_infos": u["convention_infos"]}))
    assert etat["annees"][0]["validee_le"] and etat["a_valider"] == []


def test_confirmation_formateurs_a_j8(monkeypatch):
    db = _Db()
    monkeypatch.setattr(staff_notify, "db", db)
    envoyes, push = [], []

    async def mail(cle, to, subject, html, **_k):
        envoyes.append((to, subject))

    async def push_(ids, *_a, **_k):
        push.extend(ids)
    monkeypatch.setattr(staff_notify, "mail_equipe", mail)
    monkeypatch.setattr(staff_notify, "send_push_to_users", push_)
    j = lambda n: (date.today() + timedelta(days=n)).isoformat()  # noqa: E731
    db.users.docs += [{"id": "a", "name": "Malik", "email": "a@x.fr"}, {"id": "b", "name": "Nadia", "email": "b@x.fr"}]
    db.stages.docs += [
        {"id": "j8", "date_debut": j(8), "animateur_ids": ["a", "b"], "formation_titre": "Récup"},
        {"id": "j9", "date_debut": j(9), "animateur_ids": ["a"]},  # trop tôt
        {"id": "ancien", "date_debut": j(2), "animateur_ids": ["a"], "reminder_sent_at": "x"},  # déjà rappelé à J-3
        {"id": "annule", "date_debut": j(5), "animateur_ids": ["a"], "statut": "annule"},
    ]
    assert asyncio.run(staff_notify.send_formateur_session_confirmations()) == 2
    assert sorted(t for t, _ in envoyes) == ["a@x.fr", "b@x.fr"] and "Confirmation" in envoyes[0][1]
    # Pas de doublon ; un remplaçant ajouté ensuite est prévenu.
    assert asyncio.run(staff_notify.send_formateur_session_confirmations()) == 0
    db.users.docs.append({"id": "c", "name": "Faouzi", "email": "c@x.fr"})
    db.stages.docs[0]["animateur_ids"].append("c")
    assert asyncio.run(staff_notify.send_formateur_session_confirmations()) == 1 and envoyes[-1][0] == "c@x.fr"


def test_horaires_par_lieu_d_apres_les_sessions():
    assert ca.horaires_de_session({"heure_debut": "08:00", "heure_fin": "16:00"}) == "8H00-12H00 et 13H00-16H00"
    assert ca.horaires_de_session({"heure_debut": "08:30", "heure_fin": "16:30"}) == "8H30-12H30 et 13H30-16H30"
    epinay = {"lieu_ville": "Épinay-sur-Seine (93)", "heure_debut": "08:00", "heure_fin": "16:00"}
    creil = {"lieu_ville": "Creil", "heure_debut": "08:30", "heure_fin": "16:30"}
    h = ca.horaires_formateur({"convention_horaires": {"creil": "9H-12H"}}, ["epinay", "creil"], [epinay, creil])
    assert h == {"epinay": "8H00-12H00 et 13H00-16H00", "creil": "9H-12H"}

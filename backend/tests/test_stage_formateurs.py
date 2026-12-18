"""Correction des formateurs d'une session par l'équipe (2026-11-12) : on peut
retirer le premier formateur placé (bug de l'ancien champ animateur_id) et le
remplacer, avec les places BAFM / PSY indiquées."""
import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "test")
os.environ.setdefault("JWT_SECRET", "test")

from routers import stages  # noqa: E402
from models.stage import StageFormateursIn, StageUpdate  # noqa: E402


def _match(d, q):
    for k, v in q.items():
        if isinstance(v, dict):
            val = d.get(k)
            if "$in" in v:
                if isinstance(val, list):
                    if not set(val) & set(v["$in"]):
                        return False
                elif val not in v["$in"]:
                    return False
            if "$ne" in v and val == v["$ne"]:
                return False
            if "$lte" in v and not (val is not None and val <= v["$lte"]):
                return False
            if "$gte" in v and not (val is not None and val >= v["$gte"]):
                return False
        elif d.get(k) != v:
            return False
    return True


class _Cursor:
    def __init__(self, docs):
        self.docs = docs

    def sort(self, *_a):
        return self

    async def to_list(self, _n):
        return [dict(d) for d in self.docs]


class _Coll:
    def __init__(self, docs):
        self.docs = docs

    def find(self, q, _p=None):
        return _Cursor([d for d in self.docs if _match(d, q)])

    async def find_one(self, q, _p=None):
        return next((dict(d) for d in self.docs if _match(d, q)), None)

    async def update_one(self, q, u):
        for d in self.docs:
            if _match(d, q):
                d.update(u["$set"])


NASSERA = {"id": "n", "name": "Nassera", "role": "animateur", "titre": "Formateur BAFM", "assigned_categories": ["PERMIS"]}
NADIA = {"id": "d", "name": "Nadia", "role": "animateur", "titre": "Psychologue", "assigned_categories": ["PERMIS"]}
MALIK = {"id": "m", "name": "Malik", "role": "animateur", "titre": "Formateur BAFM", "assigned_categories": ["PERMIS"]}


def _setup(monkeypatch):
    class Db:
        stages = _Coll([
            {"id": "s1", "formation_id": "f", "formation_titre": "Récup", "date_debut": "2027-05-19", "date_fin": "2027-05-20",
             "statut": "planifie", "animateur_ids": ["n", "d"], "animateur_id": "n"},
            {"id": "s2", "formation_id": "f", "formation_titre": "Récup", "date_debut": "2027-05-20", "date_fin": "2027-05-21",
             "statut": "planifie", "animateur_ids": ["m"], "animateur_id": "m"},
        ])
        users = _Coll([NASSERA, NADIA, MALIK])
        formations = _Coll([{"id": "f", "category": "PERMIS"}])

    calls = {"push": [], "conv": []}

    async def noop(*_a, **_k):
        return None

    async def push(ids, title, *_a, **_k):
        calls["push"].append((tuple(ids), title))

    async def conv(fid):
        calls["conv"].append(fid)
    monkeypatch.setattr(stages, "db", Db)
    monkeypatch.setattr(stages, "log_action", noop)
    monkeypatch.setattr(stages, "send_push_to_users", push)
    monkeypatch.setattr(stages, "regenerate_convention_pdf", conv)
    return Db, calls


def test_remplacer_le_premier_formateur(monkeypatch):
    Db, calls = _setup(monkeypatch)
    user = {"id": "e1", "name": "Employé", "role": "employe"}
    opts = asyncio.run(stages.get_stage_formateurs("s1", user))
    by = {f["id"]: f for f in opts["formateurs"]}
    assert opts["places"] == ["BAFM", "PSY"] and by["d"]["place"] == "PSY" and by["m"]["place"] == "BAFM"
    assert "Récup" in by["m"]["deja_place"]  # Malik est sur une session qui chevauche

    out = asyncio.run(stages.set_stage_formateurs("s1", StageFormateursIn(animateur_ids=["d", "m"]), user))
    s1 = Db.stages.docs[0]
    assert s1["animateur_ids"] == ["d", "m"] and s1["animateur_id"] == "d"
    assert out["animateur_ids"] == ["d", "m"]
    assert (("m",), "Nouvelle session assignée") in calls["push"]
    assert (("n",), "Session retirée de votre planning") in calls["push"]
    assert set(calls["conv"]) == {"n", "m"}


def test_modification_complete_ne_remet_plus_l_ancien_formateur(monkeypatch):
    Db, _ = _setup(monkeypatch)
    admin = {"id": "a", "name": "Admin", "role": "admin"}
    asyncio.run(stages.update_stage("s1", StageUpdate(animateur_ids=["d"]), admin))
    assert Db.stages.docs[0]["animateur_ids"] == ["d"] and Db.stages.docs[0]["animateur_id"] == "d"


def test_alerte_session_complete_sans_formateurs():
    """« Session complète » : agents et admins seulement (demande du 2026-11-16)."""
    from routers.stages import ROLES_SESSION_COMPLETE_NOTIF
    assert "animateur" not in ROLES_SESSION_COMPLETE_NOTIF
    assert {"admin", "agent_admin", "agent_telephonique", "responsable_admission"} <= set(ROLES_SESSION_COMPLETE_NOTIF)


def test_alerte_sous_effectif_sans_formateurs(monkeypatch):
    """« Sous-effectif » (session incomplète à 10 jours) : pas aux formateurs (2026-11-22)."""
    from datetime import datetime, timedelta, timezone
    from services import staff_notify as sn

    day = (datetime.now(timezone.utc) + timedelta(days=sn.UNDERSTAFFED_ALERT_DAYS_BEFORE)).date().isoformat()
    team = [{"id": "f1", "email": "formateur@x.fr", "role": "animateur", "active": True},
             {"id": "a1", "email": "agent@x.fr", "role": "agent_admin", "active": True}]

    class _Coll:
        def __init__(self, docs): self.docs = docs
        def find(self, q, _p=None): return _Cursor([d for d in self.docs if _match(d, q)])
        async def update_one(self, *_a, **_k): return None
        async def count_documents(self, _q): return 2

    class _Db:
        stages = _Coll([{"id": "s1", "date_debut": day, "formation_titre": "Stage"}])
        users = _Coll(team)
        inscriptions = _Coll([])

    mails, pushes = [], []

    async def _mail(to, *_a, **_k): mails.append(to)
    async def _push(ids, *_a, **_k): pushes.extend(ids)

    import services.session_bilan as sb
    fake = _Db()
    monkeypatch.setattr(sn, "db", fake)
    monkeypatch.setattr(sb, "db", fake)
    monkeypatch.setattr(sn, "send_email", _mail)
    monkeypatch.setattr(sn, "send_push_to_users", _push)
    asyncio.run(sn.send_understaffed_session_alerts())
    assert mails == ["agent@x.fr"] and pushes == ["a1"]


def test_compte_supprime_dans_l_equipe_ne_bloque_plus(monkeypatch):
    """15/12/2026 : formateur supprimé puis recréé (mauvais email) - son ancien id
    restait sur la session et renvoyait « Formateur introuvable »."""
    Db, _ = _setup(monkeypatch)
    Db.stages.docs[0]["animateur_ids"] = ["n", "ancien"]
    user = {"id": "e1", "name": "Employé", "role": "employe"}
    asyncio.run(stages.set_stage_formateurs("s1", StageFormateursIn(animateur_ids=["n", "ancien", "m"]), user))
    assert Db.stages.docs[0]["animateur_ids"] == ["n", "m"]


def test_compte_non_formateur_toujours_refuse(monkeypatch):
    import pytest
    from fastapi import HTTPException
    Db, _ = _setup(monkeypatch)
    Db.users.docs.append({"id": "eleve", "name": "Élève", "role": "etudiant"})
    with pytest.raises(HTTPException):
        asyncio.run(stages.set_stage_formateurs("s1", StageFormateursIn(animateur_ids=["n", "eleve"]), {"id": "e1", "role": "employe"}))


def test_suppression_retire_le_formateur_des_sessions_a_venir(monkeypatch):
    from routers import employees

    def ok(d, q):
        for k, v in q.items():
            if k == "$or":
                if not any(ok(d, x) for x in v):
                    return False
            elif isinstance(v, dict):
                if "$gte" in v and not (d.get(k) or "") >= v["$gte"]:
                    return False
            elif isinstance(d.get(k), list):
                if v not in d[k]:
                    return False
            elif d.get(k) != v:
                return False
        return True

    class Coll:
        def __init__(self, docs): self.docs = docs
        def find(self, q, _p=None): return _Cursor([d for d in self.docs if ok(d, q)])
        async def update_one(self, q, u):
            for d in self.docs:
                if ok(d, q):
                    d.update(u["$set"])

    class Db:
        stages = Coll([
            {"id": "futur", "date_fin": "2099-01-02", "animateur_ids": ["a", "x"], "animateur_id": "a", "formateurs_confirmes": ["x"]},
            {"id": "passe", "date_fin": "2000-01-02", "animateur_ids": ["x"], "animateur_id": "x"},
        ])

    monkeypatch.setattr(employees, "db", Db)
    assert asyncio.run(employees._retirer_des_sessions("x")) == 1
    futur, passe = Db.stages.docs
    assert futur["animateur_ids"] == ["a"] and futur["animateur_id"] == "a" and futur["formateurs_confirmes"] == []
    assert passe["animateur_ids"] == ["x"]

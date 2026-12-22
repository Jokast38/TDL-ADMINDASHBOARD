"""Réouverture d'un émargement après l'horaire, à la demande du formateur et
accordée par l'Admin CACES (demande du 2026-12-22)."""
import os
import sys
from datetime import datetime

import pytest
from fastapi import HTTPException

sys.path.insert(0, os.path.join(os.path.dirname(__file__)))
from test_caces_session_flow import _Coll, _Db, run  # noqa: E402

import core.caces_access as caces_access  # noqa: E402
import core.session_access as session_access  # noqa: E402
import routers.emargement_reouvertures as reouv  # noqa: E402
import routers.stages as stages_router  # noqa: E402
from core.session_access import PARIS, access_status  # noqa: E402

FORMATEUR = {"id": "f1", "name": "Rémy", "role": "animateur"}
AUTRE_FORMATEUR = {"id": "f2", "name": "Autre", "role": "animateur"}
ANAS = {"id": "anas", "name": "Anas CUCHE", "role": "animateur", "titre": "Testeur CACES", "admin_caces": True}


def _set_dotted(doc, key, value):
    parts = key.split(".")
    for p in parts[:-1]:
        doc = doc.setdefault(p, {})
    doc[parts[-1]] = value


class _CollDotted(_Coll):
    """Comme la vraie base : `$set` sur « a.b.c » écrit dans le sous-document."""
    async def update_one(self, query, update, upsert=False):
        for d in self.docs:
            if all(d.get(k) == v for k, v in query.items()):
                for k, v in update.get("$set", {}).items():
                    _set_dotted(d, k, v)
                return


class _DbDotted(_Db):
    def __getattr__(self, name):
        if name.startswith("_"):
            raise AttributeError(name)
        return self._c.setdefault(name, _CollDotted())


@pytest.fixture
def env(monkeypatch):
    db = _DbDotted()
    for mod in (reouv, caces_access, stages_router):
        monkeypatch.setattr(mod, "db", db)
    now = {"value": datetime(2026, 12, 22, 18, 0, tzinfo=PARIS)}  # après 16h45
    monkeypatch.setattr(session_access, "paris_now", lambda: now["value"])
    monkeypatch.setattr(reouv, "paris_now", lambda: now["value"])
    monkeypatch.setattr(reouv, "access_status", lambda s: access_status(s, now["value"]))
    pushes, mails, journal = [], [], []

    async def push(ids, title, body, url="/admin"):
        pushes.append({"ids": list(ids), "title": title, "body": body})
        return len(ids)

    async def mail(cle, to, subject, html, **kw):
        mails.append({"cle": cle, "to": to, "subject": subject})
        return {"status": "sent"}

    async def log(user, action, target_type=None, target_id=None, meta=None):
        journal.append({"user": user["id"], "action": action, "meta": meta or {}})
    monkeypatch.setattr(reouv, "send_push_to_users", push)
    monkeypatch.setattr(reouv, "mail_equipe", mail)
    monkeypatch.setattr(reouv, "log_action", log)

    db.formations.docs.append({"id": "fc", "category": "CACES"})
    db.stages.docs.append({"id": "s1", "formation_id": "fc", "formation_titre": "CACES R489", "date_debut": "2026-12-21",
                           "date_fin": "2026-12-23", "lieu_ville": "Creil", "animateur_ids": ["f1"]})
    db.users.docs.append({**ANAS, "email": "anas@x.fr", "active": True})
    db.users.docs.append({"id": "boss", "name": "Responsable", "role": "admin", "email": "boss@x.fr", "active": True})
    return db, now, pushes, mails, journal


def _stage(db):
    return next(s for s in db.stages.docs if s["id"] == "s1")


def test_demande_puis_accord_rouvre_le_jour_demande(env):
    db, now, pushes, mails, journal = env
    assert access_status(_stage(db), now["value"])["raison"] == "fermee_auto"

    d = run(reouv.demander_reouverture("s1", reouv.DemandeReouvertureIn(session_date="2026-12-21", motif="Tablette en panne"), FORMATEUR))
    assert d["statut"] == "en_attente" and d["demande_par"] == "Rémy"
    # Session CACES : la demande va à l'Admin CACES (push + email), pas au reste de l'équipe.
    assert pushes[-1]["ids"] == ["anas"] and [m["to"] for m in mails] == ["anas@x.fr"]
    assert mails[0]["cle"] == "reouverture_emargement"
    assert journal[-1]["action"] == "emargement_reouverture_demandee" and journal[-1]["meta"]["note"] == "Tablette en panne"
    # Pas de doublon si le formateur clique deux fois.
    assert run(reouv.demander_reouverture("s1", reouv.DemandeReouvertureIn(session_date="2026-12-21"), FORMATEUR))["id"] == d["id"]
    assert len(db.emargement_reouvertures.docs) == 1

    listees = run(reouv.lister_reouvertures("en_attente", None, ANAS))
    assert [x["id"] for x in listees] == [d["id"]] and listees[0]["peut_decider"] is True

    r = run(reouv.decider_reouverture(d["id"], reouv.DecisionReouvertureIn(accepter=True, duree_heures=2), ANAS))
    assert r["statut"] == "acceptee" and r["traite_par"] == "Anas CUCHE"
    st = access_status(_stage(db), now["value"])
    assert st["ouvert"] is True and st["raison"] == "reouverte" and st["jour"] == "2026-12-21"
    assert "20:00" in st["message"]
    # Le formateur émarge ce jour-là comme le jour même.
    stages_router.require_formateur_access(FORMATEUR, _stage(db), "2026-12-21")
    with pytest.raises(HTTPException):
        stages_router.require_formateur_access(FORMATEUR, _stage(db), "2026-12-22")
    assert journal[-1]["action"] == "emargement_reouverture_accordee" and journal[-1]["meta"]["admin_caces"] is True
    assert pushes[-1]["ids"] == ["f1"] and "refaites les signatures" in pushes[-1]["body"]

    # Passé le délai, la session se referme toute seule.
    now["value"] = datetime(2026, 12, 22, 20, 1, tzinfo=PARIS)
    assert access_status(_stage(db), now["value"])["ouvert"] is False
    # Une demande déjà traitée ne se redécide pas.
    with pytest.raises(HTTPException) as e:
        run(reouv.decider_reouverture(d["id"], reouv.DecisionReouvertureIn(accepter=False), ANAS))
    assert e.value.status_code == 409


def test_refus_et_droits(env):
    db, now, pushes, _mails, journal = env
    with pytest.raises(HTTPException) as e:
        run(reouv.demander_reouverture("s1", reouv.DemandeReouvertureIn(session_date="2026-12-21"), AUTRE_FORMATEUR))
    assert e.value.status_code == 403
    with pytest.raises(HTTPException) as e:  # jour pas encore commencé
        run(reouv.demander_reouverture("s1", reouv.DemandeReouvertureIn(session_date="2026-12-23"), FORMATEUR))
    assert e.value.status_code == 400

    d = run(reouv.demander_reouverture("s1", reouv.DemandeReouvertureIn(session_date="2026-12-22"), FORMATEUR))
    with pytest.raises(HTTPException) as e:  # un formateur ne s'accorde pas sa propre demande
        run(reouv.decider_reouverture(d["id"], reouv.DecisionReouvertureIn(accepter=True), FORMATEUR))
    assert e.value.status_code == 403
    assert run(reouv.lister_reouvertures("en_attente", None, FORMATEUR))[0]["peut_decider"] is False

    r = run(reouv.decider_reouverture(d["id"], reouv.DecisionReouvertureIn(accepter=False, reponse="Feuille papier déjà signée"),
                                      {"id": "boss", "name": "Responsable", "role": "admin"}))
    assert r["statut"] == "refusee" and access_status(_stage(db), now["value"])["ouvert"] is False
    assert journal[-1]["action"] == "emargement_reouverture_refusee" and "admin_caces" not in journal[-1]["meta"]
    assert "Feuille papier déjà signée" in pushes[-1]["body"]

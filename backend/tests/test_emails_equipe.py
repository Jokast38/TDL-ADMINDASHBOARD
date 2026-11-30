"""Emails automatiques à l'équipe désactivables dans Paramètres
(core/emails_equipe.py, demande du 2026-11-30) — base simulée."""
import asyncio
import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "test")
os.environ.setdefault("JWT_SECRET", "test")

from test_caces_session_flow import _Db  # noqa: E402
from core import emails_equipe as ee  # noqa: E402
from services import staff_notify as sn  # noqa: E402


def run(c):
    return asyncio.run(c)


@pytest.fixture
def db(monkeypatch):
    d = _Db()
    monkeypatch.setattr(ee, "db", d)
    monkeypatch.setattr(sn, "db", d)
    d.envoyes, d.pushs = [], []

    async def mail(to, subject, html, **_k):
        d.envoyes.append(subject)
        return {"status": "sent"}

    async def push(ids, *_a, **_k):
        d.pushs.append(ids)
    monkeypatch.setattr(sn, "send_email", mail)
    monkeypatch.setattr(sn, "send_push_to_users", push)
    import services.email as email_mod
    monkeypatch.setattr(email_mod, "send_email", mail)

    async def staff(*_a, **_k):
        return [{"id": "u1", "email": "agent@x.fr", "role": "admin"}]
    monkeypatch.setattr(sn, "_assigned_staff", staff)
    d.settings.docs.append({"id": "global", "emails_equipe_off": ["nouveau_lead", "recap_dossiers"]})
    return d


def test_catalogue_cles_uniques():
    cles = [t["cle"] for g in ee.catalogue() for t in g["types"]]
    assert len(cles) == len(set(cles)) and "recap_dossiers" in cles


def test_type_coupe_push_seulement(db):
    run(sn.notify_new_lead({"name": "Awa", "email": "a@x.fr"}))
    assert db.envoyes == [] and db.pushs == [["u1"]]
    run(sn.notify_public_inscription({"student_name": "Paul", "formation_title": "VTC", "payment_status": "pending"}))
    assert len(db.envoyes) == 1  # inscription_site reste actif
    assert run(ee.mail_equipe("recap_dossiers", "x@x.fr", "s", "b")) == {"status": "desactive"}
    assert run(ee.mail_equipe("rapport_hebdo", "x@x.fr", "s", "b"))["status"] == "sent"


def test_emargement_en_attente_coupe(db, monkeypatch):
    """Relance d'émargement coupée : ni email ni notification au formateur,
    le jour est noté comme traité (pas de rafale à la réactivation)."""
    from datetime import datetime, timedelta, timezone
    hier = (datetime.now(timezone.utc) - timedelta(days=1)).date().isoformat()
    db.settings.docs[0]["emails_equipe_off"] = ["emargement_attente"]
    db.stages.docs.append({"id": "s1", "statut": "planifie", "date_debut": hier, "date_fin": hier,
                           "animateur_ids": ["f1"], "formation_titre": "Stage"})
    db.inscriptions.docs.append({"id": "i1", "stage_id": "s1", "status": "active"})
    db.users.docs.append({"id": "f1", "email": "formateur@x.fr", "name": "F"})
    assert run(sn.send_emargement_reminders()) == 0
    assert db.envoyes == [] and db.pushs == []
    assert hier in db.stages.docs[0]["emargement_reminder_sent_dates"]

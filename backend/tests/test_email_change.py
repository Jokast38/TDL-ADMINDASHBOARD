"""Changement d'email par l'utilisateur, avec confirmation (2026-12-14) —
services/email_change.py."""
import asyncio
import os
import sys
from datetime import datetime, timedelta, timezone

import pytest
from fastapi import HTTPException

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "test")
os.environ.setdefault("JWT_SECRET", "test")

from test_caces_session_flow import _Db  # noqa: E402
from services import email_change as ec  # noqa: E402


@pytest.fixture
def env(monkeypatch):
    db = _Db()
    monkeypatch.setattr(ec, "db", db)
    mails = []

    async def send(to, subject, body, **_k):
        mails.append((to, subject, body))
        return {"status": "sent"}
    monkeypatch.setattr(ec, "send_email", send)

    async def log(*_a, **_k):
        return None
    import services.activity
    monkeypatch.setattr(services.activity, "log_action", log)
    db.users.docs.extend([
        {"id": "u1", "name": "Jean", "email": "jean@old.fr", "role": "etudiant"},
        {"id": "u2", "name": "Autre", "email": "pris@x.fr", "role": "employe"},
    ])
    db.inscriptions.docs.append({"id": "i1", "student_id": "u1", "student_email": "jean@old.fr"})
    db.inscriptions.docs.append({"id": "i2", "student_id": "zz", "student_email": "zz@x.fr"})
    return db, mails


def test_lien_a_la_nouvelle_adresse_puis_confirmation(env):
    db, mails = env
    user = db.users.docs[0]
    asyncio.run(ec.demander(user, " Jean@New.fr "))
    assert db.users.docs[0]["email"] == "jean@old.fr"  # rien ne change avant le clic
    assert [m[0] for m in mails] == ["jean@new.fr", "jean@old.fr"]
    token = db.email_change_tokens.docs[0]["token"]
    assert f"/confirmer-email?token={token}" in mails[0][2] and token not in mails[1][2]
    res = asyncio.run(ec.confirmer(token))
    assert res["email"] == "jean@new.fr" and db.users.docs[0]["email"] == "jean@new.fr"
    assert db.inscriptions.docs[0]["student_email"] == "jean@new.fr"
    assert db.inscriptions.docs[1]["student_email"] == "zz@x.fr"
    with pytest.raises(HTTPException):  # usage unique
        asyncio.run(ec.confirmer(token))


def test_adresse_deja_prise_meme_adresse_et_lien_expire(env):
    db, _ = env
    user = db.users.docs[0]
    with pytest.raises(HTTPException) as e:
        asyncio.run(ec.demander(user, "pris@x.fr"))
    assert e.value.status_code == 409
    with pytest.raises(HTTPException):
        asyncio.run(ec.demander(user, "jean@old.fr"))
    asyncio.run(ec.demander(user, "jean@new.fr"))
    db.email_change_tokens.docs[0]["expires_at"] = (datetime.now(timezone.utc) - timedelta(minutes=1)).isoformat()
    with pytest.raises(HTTPException) as e:
        asyncio.run(ec.confirmer(db.email_change_tokens.docs[0]["token"]))
    assert "expiré" in e.value.detail and db.users.docs[0]["email"] == "jean@old.fr"

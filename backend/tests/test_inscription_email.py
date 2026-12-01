"""Email modifiable depuis la page Inscriptions (2026-12-01)."""
import asyncio
import os
import sys

import pytest
from fastapi import HTTPException

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "test")
os.environ.setdefault("JWT_SECRET", "test")

from test_caces_session_flow import _Db  # noqa: E402
from routers import inscriptions  # noqa: E402

ANCIEN = "didier@sans-email.invalid"
STAFF = {"id": "s1", "name": "Anaïs", "role": "admin"}


@pytest.fixture
def db(monkeypatch):
    d = _Db()
    monkeypatch.setattr(inscriptions, "db", d)

    async def log(*_a, **_k):
        return None
    monkeypatch.setattr(inscriptions, "log_action", log)
    d.users.docs.append({"id": "u1", "email": ANCIEN, "role": "etudiant", "name": "Didier"})
    d.users.docs.append({"id": "u2", "email": "pris@x.fr", "role": "etudiant", "name": "Autre"})
    d.inscriptions.docs.extend([{"id": "i1", "student_id": "u1", "student_email": ANCIEN},
                                {"id": "i2", "student_id": "u1", "student_email": ANCIEN}])
    d.dossiers.docs.append({"id": "d1", "student_id": "u1", "student_email": ANCIEN})
    d.caces_exam_attempts.docs.append({"id": "a1", "student_id": "u1", "student_email": ANCIEN})
    return d


def test_email_reporte_partout(db):
    asyncio.run(inscriptions._changer_email_eleve(db.inscriptions.docs[0], "didier.meloute@gmail.com", STAFF))
    assert db.users.docs[0]["email"] == "didier.meloute@gmail.com"
    for coll in (db.inscriptions, db.dossiers, db.caces_exam_attempts):
        assert all(x["student_email"] == "didier.meloute@gmail.com" for x in coll.docs)


def test_email_deja_pris_ou_invalide(db):
    for mauvais in ("pris@x.fr", "pas-un-email", "x@sans-email.invalid"):
        with pytest.raises(HTTPException) as e:
            asyncio.run(inscriptions._changer_email_eleve(db.inscriptions.docs[0], mauvais, STAFF))
        assert e.value.status_code == 400
    assert db.users.docs[0]["email"] == ANCIEN

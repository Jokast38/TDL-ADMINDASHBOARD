"""Lien de paiement envoyé à la création d'une inscription (2026-12-08)."""
import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "test")
os.environ.setdefault("JWT_SECRET", "test")

import pytest
from fastapi import HTTPException

import routers.payments as pay


class _Res:
    def __init__(self, n):
        self.matched_count = n


class _Coll:
    def __init__(self, docs=None):
        self.docs = docs or []

    async def find_one(self, query, _p=None):
        return next((dict(d) for d in self.docs if all(d.get(k) == v for k, v in query.items())), None)

    async def update_one(self, query, update):
        for d in self.docs:
            if all(d.get(k) == v for k, v in query.items()):
                d.update(update.get("$set", {}))
                return _Res(1)
        return _Res(0)


class _Db:
    def __init__(self, insc, formation):
        self.inscriptions = _Coll([insc])
        self.formations = _Coll([formation])
        self.settings = _Coll([{"id": "global", "payments_enabled": True}])


@pytest.fixture
def env(monkeypatch):
    insc = {"id": "i1", "formation_id": "f1", "formation_title": "Formation VTC", "student_name": "Jean Test",
            "student_email": "jean@example.com", "student_phone": "0600000000", "price": 1200, "payment_status": "pending",
            "source": "admin_walkin"}
    db = _Db(insc, {"id": "f1", "cpf_eligible": True})
    monkeypatch.setattr(pay, "db", db)

    async def configured():
        return True
    monkeypatch.setattr(pay.stripe_service, "is_configured", configured)
    envois = {"email": [], "sms": []}

    async def fake_email(to, subject, html, **_k):
        envois["email"].append((to, subject, html))
        return {"status": "sent"}

    async def fake_sms(phone, text, extra=None, category=None):
        envois["sms"].append((phone, text, category))
        return {"status": "sent"}
    monkeypatch.setattr(pay, "send_email", fake_email)
    monkeypatch.setattr(pay, "send_sms", fake_sms)

    import services.activity as act

    async def fake_log(*_a, **_k):
        return None
    monkeypatch.setattr(act, "log_action", fake_log)
    return db, envois


USER = {"id": "u1", "name": "Agent", "role": "admin"}


def test_envoie_email_et_sms_au_prix_propose(env):
    db, envois = env
    res = asyncio.run(pay.envoyer_lien_paiement("i1", pay.EnvoyerLienIn(price=990, email=True, sms=True), USER))
    insc = db.inscriptions.docs[0]
    assert insc["price"] == 990
    assert insc["financing_mode"] == "auto"  # formation CPF payée par la personne
    assert insc["lien_paiement_envoye_at"]
    assert res["lien"].endswith("/api/payments/reprendre/i1")
    assert len(envois["email"]) == 1 and "990,00 €" in envois["email"][0][2]
    assert len(envois["sms"]) == 1 and "990,00 €" in envois["sms"][0][1] and envois["sms"][0][2] == "lien_paiement"


def test_email_seul(env):
    _db, envois = env
    asyncio.run(pay.envoyer_lien_paiement("i1", pay.EnvoyerLienIn(price=500, email=True, sms=False), USER))
    assert len(envois["email"]) == 1 and not envois["sms"]


def test_refus(env):
    db, envois = env
    with pytest.raises(HTTPException):
        asyncio.run(pay.envoyer_lien_paiement("i1", pay.EnvoyerLienIn(price=0), USER))
    with pytest.raises(HTTPException):
        asyncio.run(pay.envoyer_lien_paiement("i1", pay.EnvoyerLienIn(price=100, email=False, sms=False), USER))
    db.inscriptions.docs[0]["student_phone"] = None
    with pytest.raises(HTTPException):
        asyncio.run(pay.envoyer_lien_paiement("i1", pay.EnvoyerLienIn(price=100, sms=True), USER))
    db.inscriptions.docs[0]["payment_status"] = "paid"
    with pytest.raises(HTTPException):
        asyncio.run(pay.envoyer_lien_paiement("i1", pay.EnvoyerLienIn(price=100, sms=False), USER))
    assert not envois["email"] and not envois["sms"]

"""Lien de paiement personnalisé copié par l'agent et relié à une inscription
(2026-12-22) : payé, il passe l'inscription en « Payé »."""
import asyncio
import os
import sys
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from test_caces_session_flow import _Coll, _Db  # noqa: E402
from models.custom_payment import CustomPaymentIn  # noqa: E402
from routers import custom_payments as cpr  # noqa: E402
from routers import payments as pay  # noqa: E402

AGENT = {"id": "a1", "name": "Agent", "role": "admin"}


def run(c):
    return asyncio.run(c)


class _CollCount(_Coll):
    async def update_one(self, query, update, upsert=False):
        avant = [dict(d) for d in self.docs]
        await super().update_one(query, update, upsert)
        return SimpleNamespace(modified_count=int(avant != self.docs), matched_count=1)


class _DbCount(_Db):
    def __getattr__(self, name):
        if name.startswith("_"):
            raise AttributeError(name)
        return self._c.setdefault(name, _CollCount())


@pytest.fixture
def env(monkeypatch):
    db = _DbCount()
    for mod in (cpr, pay):
        monkeypatch.setattr(mod, "db", db)
    envois, payees, stripe_calls = [], [], []

    async def checkout(title, cents, email, pid, ok, ko):
        stripe_calls.append({"email": email, "pid": pid})
        return SimpleNamespace(id="cs_1", url="https://checkout.stripe.com/c/pay/cs_1")

    async def mail(*a, **k):
        envois.append("email")
        return {"status": "sent"}

    async def wa(*a, **k):
        envois.append("whatsapp")
        return {"status": "sent"}

    async def log(*a, **k):
        return None

    async def mark(iid, amount, pi):
        payees.append((iid, amount))
        await db.inscriptions.update_one({"id": iid}, {"$set": {"payment_status": "paid", "amount_paid": amount}})

    async def no_sync(**_k):
        return None
    monkeypatch.setattr(cpr.stripe_service, "create_custom_checkout_session", checkout)
    monkeypatch.setattr(cpr, "send_email", mail)
    monkeypatch.setattr(cpr, "send_whatsapp_or_sms", wa)
    monkeypatch.setattr(cpr, "log_action", log)
    monkeypatch.setattr(pay, "_mark_paid_and_notify", mark)
    monkeypatch.setattr(pay, "sync_lead_payment", no_sync)
    db.inscriptions.docs.append({"id": "i1", "student_name": "Jean Dupont", "student_email": "jean@x.fr", "student_phone": "06 12 34 56 78",
                                 "formation_title": "VTC", "payment_status": "pending", "status": "active", "created_at": "2026-12-20"})
    db.inscriptions.docs.append({"id": "i2", "student_name": "Jean Dupont", "student_email": "jean@x.fr",
                                 "formation_title": "Taxi", "payment_status": "paid", "status": "active", "created_at": "2026-12-01"})
    return db, envois, payees, stripe_calls


def test_lien_copie_relie_a_l_inscription(env):
    db, envois, payees, stripe_calls = env
    # Lien à copier : pas d'email exigé, rien n'est envoyé par la plateforme.
    doc = run(cpr.create_custom_payment(CustomPaymentIn(title="VTC", price=1650, envoyer=False, inscription_id="i1",
                                                        recipient_name="Jean Dupont"), AGENT))
    assert doc["stripe_url"].startswith("https://checkout.stripe.com") and doc["envoi"] == "manuel"
    assert envois == [] and stripe_calls[0]["email"] is None
    assert doc["inscription_label"] == "Jean Dupont — VTC"
    assert db.inscriptions.docs[0]["custom_payment_id"] == doc["id"]

    # Paiement confirmé par Stripe → l'inscription passe en payé (une seule fois).
    assert run(pay.mark_custom_payment_paid(doc["id"], 165000, "pi_9")) is True
    assert payees == [("i1", 1650.0)]
    assert db.inscriptions.docs[0]["payment_status"] == "paid"
    assert run(pay.mark_custom_payment_paid(doc["id"], 165000, "pi_9")) is False
    assert payees == [("i1", 1650.0)]


def test_regles(env):
    db, envois, _payees, _stripe = env
    with pytest.raises(HTTPException) as e:  # envoi par la plateforme sans email
        run(cpr.create_custom_payment(CustomPaymentIn(title="VTC", price=10), AGENT))
    assert e.value.status_code == 400
    with pytest.raises(HTTPException) as e:  # inscription déjà payée
        run(cpr.create_custom_payment(CustomPaymentIn(title="Taxi", price=10, envoyer=False, inscription_id="i2"), AGENT))
    assert e.value.status_code == 400
    # Envoi par la plateforme : email + WhatsApp comme avant.
    run(cpr.create_custom_payment(CustomPaymentIn(title="VTC", price=10, recipient_email="jean@x.fr", recipient_phone="0612345678"), AGENT))
    assert envois == ["email", "whatsapp"]
    # Recherche des inscriptions à payer : seulement les non payées.
    found = run(cpr.inscriptions_a_payer(None, "JEAN@x.fr", None, AGENT))
    assert [i["id"] for i in found] == ["i1"]


def test_lien_paye_sans_inscription_cree_ou_relie_l_inscription(env, monkeypatch):
    """2026-12-29 (Kaoutar MOURADI) : un lien payé sans inscription reliée ne
    laissait personne dans Inscriptions. Maintenant : inscription non payée
    de la même formation reliée, sinon créée au nom de l'agent."""
    from routers import inscriptions as ins
    db, _envois, payees, _stripe = env
    db.formations.docs.append({"id": "f-recup", "title": "Récupération points de permis", "category": "PERMIS"})
    db.users.docs.append(dict(AGENT))
    creees = []

    async def fake_creer(payload, request, *, naissance_facultative=False, agent=None):
        assert request is None and naissance_facultative and agent["id"] == AGENT["id"]
        iid = f"new{len(creees)}"
        creees.append(payload)
        db.inscriptions.docs.append({"id": iid, "student_email": payload.student_email, "formation_id": payload.formation_id,
                                     "payment_status": "pending", "status": "active", "created_at": "2026-12-29"})
        return {"inscription": {"id": iid}}
    monkeypatch.setattr(ins, "creer_inscription", fake_creer)

    # 1. Personne inconnue : l'inscription est créée (formation + session du lien) puis payée.
    doc = run(cpr.create_custom_payment(CustomPaymentIn(
        title="Récupération points de permis", price=160, recipient_name="MOURADI Kaoutar", recipient_email="k@x.fr",
        recipient_phone="0763642156", formation_id="f-recup", stage_id="s1"), AGENT))
    assert run(pay.mark_custom_payment_paid(doc["id"], 16000, "pi_1")) is True
    assert len(creees) == 1 and creees[0].stage_id == "s1" and creees[0].source == "lien_paiement" and creees[0].price == 160
    assert payees[-1] == ("new0", 160.0)
    cp = next(c for c in db.custom_payments.docs if c["id"] == doc["id"])
    assert cp["inscription_id"] == "new0" and cp["inscription_creee_auto"] is True

    # 2. Inscription non payée de la même formation : reliée, pas de doublon.
    db.inscriptions.docs.append({"id": "i-ex", "student_email": "paul@x.fr", "formation_id": "f-recup",
                                 "payment_status": "pending", "status": "active", "created_at": "2026-12-28"})
    doc2 = run(cpr.create_custom_payment(CustomPaymentIn(
        title="Récupération points de permis", price=160, recipient_email="paul@x.fr", envoyer=False), AGENT))
    run(pay.mark_custom_payment_paid(doc2["id"], 16000, "pi_2"))
    assert len(creees) == 1 and payees[-1] == ("i-ex", 160.0)

    # 3. « Aucune (paiement hors inscription) » choisi exprès : rien n'est créé.
    doc3 = run(cpr.create_custom_payment(CustomPaymentIn(
        title="Récupération points de permis", price=20, recipient_email="z@x.fr", envoyer=False, hors_inscription=True), AGENT))
    run(pay.mark_custom_payment_paid(doc3["id"], 2000, "pi_3"))
    assert len(creees) == 1 and payees[-1] == ("i-ex", 160.0)

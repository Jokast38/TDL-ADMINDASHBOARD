"""Retour de paiement Stripe (routers/payments.py) sur base et Stripe simulés :
webhook (checkout.session.completed / async_payment_succeeded / async_payment_failed /
expired), filet de sécurité /sync et /payments/sync-pending, et l'activation Brain
standard pour les élèves VTC_TAXI déclenchée par _mark_paid_and_notify
(services/elearning_access.py, 30/11/2026). Base et appels sortants (Stripe, CAPI,
email, SMS, reçu PDF, notification équipe, placement/convocation, TDL Brain) sont tous
simulés - aucun appel réseau réel."""
import asyncio
import os
import sys

import pytest
from fastapi import HTTPException

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "test")
os.environ.setdefault("JWT_SECRET", "test")

from routers import payments as pay  # noqa: E402
import services.elearning_access as ea  # noqa: E402
import services.reservations_non_payees as rnp  # noqa: E402
import services.candidate_automation as ca  # noqa: E402


def run(c):
    return asyncio.run(c)


class _UpdateResult:
    def __init__(self, matched_count):
        self.matched_count = matched_count
        self.modified_count = matched_count


class _Coll:
    def __init__(self):
        self.docs = {}

    async def find_one(self, query, _proj=None):
        doc = self.docs.get(query.get("id"))
        return dict(doc) if doc else None

    async def update_one(self, query, update):
        doc = self.docs.get(query.get("id"))
        matched = 1 if doc else 0
        if doc:
            doc.update(update.get("$set", {}))
        return _UpdateResult(matched)

    async def insert_one(self, doc):
        self.docs[doc["id"]] = dict(doc)

    def find(self, query=None, _proj=None):
        query = query or {}
        out = []
        for d in self.docs.values():
            ok = True
            for k, cond in query.items():
                v = d.get(k)
                if isinstance(cond, dict):
                    if "$in" in cond and v not in cond["$in"]:
                        ok = False
                    if "$ne" in cond and v == cond["$ne"]:
                        ok = False
                    if "$exists" in cond and (k in d and d[k] is not None) != cond["$exists"]:
                        ok = False
                elif v != cond:
                    ok = False
            if ok:
                out.append(d)
        return _Cursor(out)


class _Cursor:
    def __init__(self, docs):
        self.docs = docs

    async def to_list(self, _n):
        return [dict(d) for d in self.docs]


class _Db:
    def __init__(self):
        self.inscriptions = _Coll()
        self.custom_payments = _Coll()


def _inscription(**over):
    base = {
        "id": "insc1", "category": "VTC_TAXI", "student_email": "eleve@example.fr",
        "student_name": "Jean Dupont", "student_phone": None, "formation_title": "Formation VTC",
        "payment_status": "processing", "stripe_session_id": "cs_1", "source": "", "landing_url": "",
        "checkout_client_ip": None, "checkout_user_agent": None, "checkout_fbc": None, "checkout_fbp": None,
    }
    base.update(over)
    return base


class _FakeRequest:
    def __init__(self, body: bytes, sig: str = "sig"):
        self._body = body
        self.headers = {"stripe-signature": sig}

    async def body(self):
        return self._body


@pytest.fixture
def env(monkeypatch):
    d = _Db()
    monkeypatch.setattr(pay, "db", d)
    # Dépendances best-effort de _mark_paid_and_notify, réduites à des no-op traçables.
    calls = {"capi": [], "email": [], "sms": [], "notify": [], "sync_lead": [], "placement": [], "brain": []}

    async def fake_capi(*a, **k):
        calls["capi"].append((a, k))

    async def fake_receipt(*a, **k):
        return b"PDF"

    async def fake_send_email(*a, **k):
        calls["email"].append((a, k))

    async def fake_send_sms(*a, **k):
        calls["sms"].append((a, k))

    async def fake_notify(insc):
        calls["notify"].append(insc["id"])

    async def fake_sync_lead(**k):
        calls["sync_lead"].append(k)

    async def fake_placer(iid):
        calls["placement"].append(("placer", iid))
        return False  # jamais dans une session réservée -> tente la convocation

    async def fake_convoquer(iid):
        calls["placement"].append(("convoquer", iid))

    async def fake_create_or_match(email, first_name=None, last_name=None, elearning_tier=None):
        calls["brain"].append(("create_or_match", email))
        return {"matched": False, "apprenant": {"id": "appr1", "elearningTier": None}}

    async def fake_update_apprenant(apprenant_id, elearning_tier=None, only_if_pending=None, active=None):
        calls["brain"].append(("update", apprenant_id, elearning_tier, only_if_pending))
        return {}

    monkeypatch.setattr(pay, "send_capi_event", fake_capi)
    monkeypatch.setattr(pay, "generate_payment_receipt_pdf", lambda *a, **k: b"PDF")
    monkeypatch.setattr(pay, "send_email", fake_send_email)
    monkeypatch.setattr(pay, "send_sms", fake_send_sms)
    monkeypatch.setattr(pay, "notify_inscription_paid", fake_notify)
    monkeypatch.setattr(pay, "sync_lead_payment", fake_sync_lead)
    monkeypatch.setattr(rnp, "placer_apres_paiement", fake_placer)
    monkeypatch.setattr(ca, "convoquer_apres_paiement", fake_convoquer)
    monkeypatch.setattr(ea, "create_or_match_apprenant", fake_create_or_match)
    monkeypatch.setattr(ea, "update_apprenant", fake_update_apprenant)

    async def _settings():
        return {}

    monkeypatch.setattr(pay, "_settings", _settings)
    d.calls = calls
    return d


# --------------------------------------------------------------------------
# _mark_paid_and_notify : coeur du retour de paiement (webhook ET filets de
# sécurité partagent cette fonction, voir routers/payments.py:47).
# --------------------------------------------------------------------------

def test_mark_paid_marque_et_notifie(env):
    env.inscriptions.docs["insc1"] = _inscription()
    run(pay._mark_paid_and_notify("insc1", 889.0, "pi_123"))

    insc = env.inscriptions.docs["insc1"]
    assert insc["payment_status"] == "paid"
    assert insc["amount_paid"] == 889.0
    assert insc["stripe_payment_intent"] == "pi_123"
    assert insc["paid_at"]
    assert env.calls["notify"] == ["insc1"]
    assert env.calls["sync_lead"] == [{"email": "eleve@example.fr", "phone": None, "poser_paye": False}]
    # Pas déjà dans une session réservée -> tente la convocation (placer_apres_paiement
    # a renvoyé False dans ce test).
    assert env.calls["placement"] == [("placer", "insc1"), ("convoquer", "insc1")]


def test_mark_paid_active_brain_standard_pour_vtc_taxi(env):
    env.inscriptions.docs["insc1"] = _inscription(category="VTC_TAXI")
    run(pay._mark_paid_and_notify("insc1", 889.0, "pi_123"))
    assert ("create_or_match", "eleve@example.fr") in env.calls["brain"]
    assert ("update", "appr1", "standard", True) in env.calls["brain"]


def test_mark_paid_ignore_categories_hors_vtc(env):
    env.inscriptions.docs["insc1"] = _inscription(category="CACES")
    run(pay._mark_paid_and_notify("insc1", 200.0, "pi_123"))
    # Catégorie non éligible : aucun appel TDL Brain, mais le paiement est bien marqué.
    assert env.calls["brain"] == []
    assert env.inscriptions.docs["insc1"]["payment_status"] == "paid"


def test_mark_paid_resiste_a_une_erreur_tdl_brain(env, monkeypatch):
    from services.tdl_brain import TdlBrainError

    async def boom(*a, **k):
        raise TdlBrainError("TDL Brain indisponible")

    monkeypatch.setattr(ea, "create_or_match_apprenant", boom)
    env.inscriptions.docs["insc1"] = _inscription(category="VTC_TAXI")
    # Ne doit jamais remonter : le paiement doit rester confirmé même si TDL Brain
    # échoue (best-effort, voir services/elearning_access.py).
    run(pay._mark_paid_and_notify("insc1", 889.0, "pi_123"))
    assert env.inscriptions.docs["insc1"]["payment_status"] == "paid"
    assert env.calls["notify"] == ["insc1"]  # la suite du flux s'est bien exécutée


def test_mark_paid_inscription_introuvable_ne_plante_pas(env):
    # Aucune inscription "insc_absente" en base - le filet de sécurité ne doit pas lever.
    run(pay._mark_paid_and_notify("insc_absente", 100.0, None))
    assert env.calls["notify"] == []


# --------------------------------------------------------------------------
# Webhook Stripe : routage par type d'évènement (routers/payments.py:363).
# --------------------------------------------------------------------------

def test_webhook_checkout_completed_paiement_immediat(env, monkeypatch):
    env.inscriptions.docs["insc1"] = _inscription()

    async def fake_construct(payload, sig):
        return {
            "type": "checkout.session.completed",
            "data": {"object": {
                "metadata": {"inscription_id": "insc1"},
                "payment_status": "paid", "amount_total": 88900, "payment_intent": "pi_1",
            }},
        }

    monkeypatch.setattr(pay.stripe_service, "construct_webhook_event", fake_construct)
    result = run(pay.stripe_webhook(_FakeRequest(b"{}")))
    assert result == {"received": True}
    assert env.inscriptions.docs["insc1"]["payment_status"] == "paid"
    assert env.inscriptions.docs["insc1"]["amount_paid"] == 889.0


def test_webhook_completed_paiement_differe_klarna_pas_marque_paye(env, monkeypatch):
    env.inscriptions.docs["insc1"] = _inscription()

    async def fake_construct(payload, sig):
        return {
            "type": "checkout.session.completed",
            "data": {"object": {
                "metadata": {"inscription_id": "insc1"},
                "payment_status": "unpaid",  # Klarna : confirmation différée
            }},
        }

    monkeypatch.setattr(pay.stripe_service, "construct_webhook_event", fake_construct)
    run(pay.stripe_webhook(_FakeRequest(b"{}")))
    # Toujours "processing" : on attend l'évènement async_payment_succeeded séparé.
    assert env.inscriptions.docs["insc1"]["payment_status"] == "processing"
    assert env.calls["notify"] == []


def test_webhook_async_payment_succeeded_marque_paye(env, monkeypatch):
    env.inscriptions.docs["insc1"] = _inscription()

    async def fake_construct(payload, sig):
        return {
            "type": "checkout.session.async_payment_succeeded",
            "data": {"object": {
                "metadata": {"inscription_id": "insc1"},
                "payment_status": "paid", "amount_total": 88900, "payment_intent": "pi_1",
            }},
        }

    monkeypatch.setattr(pay.stripe_service, "construct_webhook_event", fake_construct)
    run(pay.stripe_webhook(_FakeRequest(b"{}")))
    assert env.inscriptions.docs["insc1"]["payment_status"] == "paid"


def test_webhook_async_payment_failed_repasse_en_attente(env, monkeypatch):
    env.inscriptions.docs["insc1"] = _inscription(payment_status="processing")

    async def fake_construct(payload, sig):
        return {
            "type": "checkout.session.async_payment_failed",
            "data": {"object": {"metadata": {"inscription_id": "insc1"}}},
        }

    monkeypatch.setattr(pay.stripe_service, "construct_webhook_event", fake_construct)
    run(pay.stripe_webhook(_FakeRequest(b"{}")))
    assert env.inscriptions.docs["insc1"]["payment_status"] == "pending"


def test_webhook_session_expiree_repasse_en_attente(env, monkeypatch):
    env.inscriptions.docs["insc1"] = _inscription(payment_status="processing")

    async def fake_construct(payload, sig):
        return {
            "type": "checkout.session.expired",
            "data": {"object": {"metadata": {"inscription_id": "insc1"}}},
        }

    monkeypatch.setattr(pay.stripe_service, "construct_webhook_event", fake_construct)
    run(pay.stripe_webhook(_FakeRequest(b"{}")))
    assert env.inscriptions.docs["insc1"]["payment_status"] == "pending"


def test_webhook_signature_invalide_rejette(env, monkeypatch):
    async def fake_construct(payload, sig):
        raise ValueError("signature invalide")

    monkeypatch.setattr(pay.stripe_service, "construct_webhook_event", fake_construct)
    with pytest.raises(HTTPException) as exc:
        run(pay.stripe_webhook(_FakeRequest(b"{}")))
    assert exc.value.status_code == 400


def test_webhook_metadata_absente_ne_plante_pas(env, monkeypatch):
    async def fake_construct(payload, sig):
        return {
            "type": "checkout.session.completed",
            "data": {"object": {"metadata": {}, "payment_status": "paid"}},
        }

    monkeypatch.setattr(pay.stripe_service, "construct_webhook_event", fake_construct)
    result = run(pay.stripe_webhook(_FakeRequest(b"{}")))
    assert result == {"received": True}
    assert env.calls["notify"] == []


# --------------------------------------------------------------------------
# Filets de sécurité : /payments/{iid}/sync (manuel) et la boucle périodique.
# --------------------------------------------------------------------------

def test_sync_manuel_rattrape_un_paiement_non_notifie(env, monkeypatch):
    env.inscriptions.docs["insc1"] = _inscription(payment_status="processing")

    async def fake_retrieve(sid):
        assert sid == "cs_1"
        return {"payment_status": "paid", "amount_total": 88900, "payment_intent": "pi_9"}

    monkeypatch.setattr(pay.stripe_service, "retrieve_checkout_session", fake_retrieve)
    result = run(pay.sync_payment_from_stripe("insc1", user={"id": "staff1"}))
    assert result == {"updated": True, "payment_status": "paid", "stripe_payment_status": "paid"}
    assert env.inscriptions.docs["insc1"]["payment_status"] == "paid"


def test_sync_manuel_sans_session_stripe_rejette(env):
    env.inscriptions.docs["insc1"] = _inscription(stripe_session_id=None)
    with pytest.raises(HTTPException) as exc:
        run(pay.sync_payment_from_stripe("insc1", user={"id": "staff1"}))
    assert exc.value.status_code == 400


def test_sync_periodique_traite_plusieurs_inscriptions_bloquees(env, monkeypatch):
    env.inscriptions.docs["insc1"] = _inscription(payment_status="processing", stripe_session_id="cs_1")
    env.inscriptions.docs["insc2"] = _inscription(id="insc2", payment_status="pending", stripe_session_id="cs_2", category="CACES")
    env.inscriptions.docs["insc3"] = _inscription(id="insc3", payment_status="paid", stripe_session_id="cs_3")  # déjà payée, ignorée

    sessions = {
        "cs_1": {"payment_status": "paid", "amount_total": 88900, "payment_intent": "pi_1"},
        "cs_2": {"payment_status": "unpaid", "amount_total": 0, "payment_intent": None},
    }

    async def fake_retrieve(sid):
        return sessions[sid]

    monkeypatch.setattr(pay.stripe_service, "retrieve_checkout_session", fake_retrieve)
    updated = run(pay.sync_pending_stripe_payments())
    assert updated == 1
    assert env.inscriptions.docs["insc1"]["payment_status"] == "paid"
    assert env.inscriptions.docs["insc2"]["payment_status"] == "pending"  # toujours non payée sur Stripe
    assert ("create_or_match", "eleve@example.fr") in env.calls["brain"]  # insc1 (VTC_TAXI) activée

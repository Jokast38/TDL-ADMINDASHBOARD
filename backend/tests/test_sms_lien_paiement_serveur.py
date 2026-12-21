"""Liens de paiement par le serveur SMS personnel, Brevo en secours
(demande du 2026-12-21) — services/sms.py."""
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
from services import sms, smsgate  # noqa: E402

CFG = {"mode": "dispatcher", "api_key": "sk_test", "url": "https://sms.exemple", "user": "", "password": ""}


@pytest.fixture
def env(monkeypatch):
    db = _Db()
    db.settings.docs.append({"id": "global", "sms_enabled": True, "email_provider": "brevo", "email_api_key": "k"})
    monkeypatch.setattr(sms, "db", db)
    monkeypatch.setattr(sms, "OUTBOUND_DISABLED", False)
    calls = {"gateway": [], "brevo": []}

    async def config():
        return dict(CFG)
    monkeypatch.setattr(smsgate, "gateway_config", config)

    async def gw_send(cfg, msg_id, phone, text):
        if calls.get("gateway_down"):
            raise smsgate.GatewayError("Passerelle injoignable : ConnectError")
        calls["gateway"].append((phone, text))
        return {"id": "gw-1"}
    monkeypatch.setattr(smsgate, "send", gw_send)

    async def brevo(api_key, sender, to, content):
        calls["brevo"].append((to, content))
        return "failed: not_enough_credits"
    monkeypatch.setattr(sms, "_send_via_brevo_sms", brevo)
    return db, calls


def test_lien_paiement_part_par_le_serveur(env):
    db, calls = env
    log = asyncio.run(sms.send_sms("06 12 34 56 78", "TDL Formation : lien https://x", category="lien_paiement"))
    assert calls["gateway"] == [("+33612345678", "TDL Formation : lien https://x")]
    assert calls["brevo"] == []
    assert log["provider"] == "smsgate" and log["gateway_id"] == "gw-1" and log["status"] == "pending"
    assert db.sms_logs.docs[0]["gateway_id"] == "gw-1"


def test_brevo_en_secours_si_serveur_injoignable(env):
    db, calls = env
    calls["gateway_down"] = True
    log = asyncio.run(sms.send_sms("0612345678", "lien", category="lien_paiement"))
    assert calls["brevo"] == [("+33612345678", "lien")]
    assert "injoignable" in log["gateway_error"]
    assert log.get("provider") is None


def test_autres_sms_restent_sur_brevo(env):
    _db, calls = env
    asyncio.run(sms.send_sms("0612345678", "convocation", category="convocation"))
    assert calls["gateway"] == [] and len(calls["brevo"]) == 1


def test_statut_du_serveur_mis_a_jour(env, monkeypatch):
    """Le webhook du serveur SMS fait passer le lien en « reçu »."""
    db, _calls = env
    asyncio.run(sms.send_sms("0612345678", "lien", category="lien_paiement"))
    from services import sms_campaigns
    monkeypatch.setattr(sms_campaigns, "db", db)
    assert asyncio.run(sms_campaigns.apply_state("gw-1", "Delivered"))
    assert db.sms_logs.docs[0]["status"] == "delivered"

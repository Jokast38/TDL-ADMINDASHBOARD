"""Modèles de mail de la messagerie (2026-12-21) — routers/mailbox.py."""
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
from routers import mailbox as mb  # noqa: E402

USER = {"id": "u1", "name": "Agent"}


@pytest.fixture
def db(monkeypatch):
    d = _Db()
    monkeypatch.setattr(mb, "db", d)
    return d


def run(coro):
    return asyncio.run(coro)


def test_creer_lister_modifier_supprimer(db):
    t = run(mb.create_mail_template(mb.MailTemplateIn(name="  Rectif  ", subject="Objet", body="Bonjour {{nom}}"), USER))
    assert t["name"] == "Rectif" and t["created_by_name"] == "Agent" and t["id"]
    assert [m["name"] for m in run(mb.list_mail_templates(USER))] == ["Rectif"]

    t2 = run(mb.update_mail_template(t["id"], mb.MailTemplateIn(name="Rectif", subject="Nouvel objet", body="x",
                                                                 button_label="Voir", button_url="https://a.fr"), USER))
    assert t2["subject"] == "Nouvel objet" and t2["button_url"] == "https://a.fr"

    assert run(mb.delete_mail_template(t["id"], USER)) == {"ok": True}
    assert run(mb.list_mail_templates(USER)) == []


def test_refus_modele_vide_ou_sans_nom(db):
    with pytest.raises(HTTPException):
        run(mb.create_mail_template(mb.MailTemplateIn(name=" ", subject="a"), USER))
    with pytest.raises(HTTPException):
        run(mb.create_mail_template(mb.MailTemplateIn(name="Vide"), USER))


def test_modele_introuvable(db):
    with pytest.raises(HTTPException):
        run(mb.update_mail_template("absent", mb.MailTemplateIn(name="a", subject="b"), USER))
    with pytest.raises(HTTPException):
        run(mb.delete_mail_template("absent", USER))


def test_routes_modeles_avant_dossiers():
    """/templates/... doit être déclaré avant /{folder} et /{folder}/{uid}."""
    paths = [(r.path, sorted(r.methods)) for r in mb.router.routes]
    idx = {p: i for i, (p, _m) in enumerate(paths)}
    assert idx["/mailbox/templates/list"] < idx["/mailbox/{folder}"]
    assert idx["/mailbox/templates/{template_id}"] < idx["/mailbox/{folder}/{uid}"]

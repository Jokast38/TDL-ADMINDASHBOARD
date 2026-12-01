"""Bouton « Envoyer les résultats » (2026-12-01) : un seul email pour toutes
les catégories du candidat, avec la carte en pièce jointe."""
import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "test")
os.environ.setdefault("JWT_SECRET", "test")

from test_caces_session_flow import _Db  # noqa: E402
from routers import caces  # noqa: E402

OK = {"passed": True, "date": "2026-11-25"}


def test_un_seul_email_toutes_categories_avec_carte(monkeypatch):
    db = _Db()
    monkeypatch.setattr(caces, "db", db)
    envoyes = []

    async def mail(to, subject, body, attachment=None, **_k):
        envoyes.append((to, subject, body, attachment))
        return {"status": "sent"}

    async def carte(_cert):
        return b"%PDF"
    monkeypatch.setattr(caces, "send_email", mail)
    monkeypatch.setattr(caces, "_card_pdf", carte)
    db.caces_certificates.docs.append({"id": "c1", "student_id": "u1", "expiration_date": "2031-11-24", "categories": [
        {"category": "3", "numero_caces": "C3.4"}, {"category": "1B", "numero_caces": "C1B.13"}, {"category": "5", "numero_caces": "C5.14"}]})
    base = {"student_id": "u1", "student_name": "Didier", "student_email": "d@x.fr", "theorie": OK, "pratique": OK}
    db.caces_exam_attempts.docs.extend([
        {"id": "a3", "category": "3", "finalized_certificate_id": "c1", **base},
        {"id": "a1b", "category": "1B", **base},  # sur la carte mais pas reliée
        {"id": "a5", "category": "5", **base},
        {"id": "autre", "category": "3", "student_id": "u2", "theorie": OK, "pratique": OK},
    ])
    res = asyncio.run(caces.send_results("a3", {"name": "Anaïs"}))
    assert len(envoyes) == 1
    to, subject, body, piece = envoyes[0]
    assert to == "d@x.fr" and "1B, 3, 5" in subject and piece and piece["filename"] == "carte_caces.pdf"
    for numero in ("C3.4", "C1B.13", "C5.14"):
        assert numero in body
    assert sorted(res["envoyes_ids"]) == ["a1b", "a3", "a5"] and res["carte_jointe"]
    assert all(a.get("results_sent_at") for a in db.caces_exam_attempts.docs if a["student_id"] == "u1")
    assert not db.caces_exam_attempts.docs[-1].get("results_sent_at")


def test_categories_de_la_carte_sans_fiche_examen(monkeypatch):
    """Touati / Zuniga : fiche « Examens » pour la 3 seulement, 1B et 5 sur la carte le même jour."""
    db = _Db()
    monkeypatch.setattr(caces, "db", db)
    envoyes = []

    async def mail(to, subject, body, attachment=None, **_k):
        envoyes.append((subject, body, attachment))
        return {"status": "sent"}

    async def carte(_cert):
        return b"%PDF"
    monkeypatch.setattr(caces, "send_email", mail)
    monkeypatch.setattr(caces, "_card_pdf", carte)
    db.caces_certificates.docs.append({"id": "c1", "student_id": "u1", "expiration_date": "2031-11-24", "categories": [
        {"category": "3", "numero_caces": "C3.5", "date_obtention": "2026-11-25"},
        {"category": "1B", "numero_caces": "C1B.11", "date_obtention": "2026-11-25"},
        {"category": "5", "numero_caces": "C5.12", "date_obtention": "2026-11-25"},
        {"category": "4", "numero_caces": "C4.1", "date_obtention": "2024-01-10"}]})  # ancienne : pas détaillée
    db.caces_exam_attempts.docs.append({"id": "a3", "category": "3", "finalized_certificate_id": "c1", "student_id": "u1",
                                        "student_name": "Touati", "student_email": "t@x.fr", "theorie": OK, "pratique": OK})
    res = asyncio.run(caces.send_results("a3", {"name": "Anaïs"}))
    subject, body, piece = envoyes[0]
    assert "1B, 3, 5" in subject and piece and res["carte_jointe"]
    for numero in ("C3.5", "C1B.11", "C5.12"):
        assert numero in body
    assert "C4.1" not in body


def test_adresse_provisoire_message_clair(monkeypatch):
    import pytest
    from fastapi import HTTPException
    db = _Db()
    monkeypatch.setattr(caces, "db", db)
    db.caces_exam_attempts.docs.append({"id": "a", "category": "3", "student_id": "u1", "student_name": "Didier",
                                        "student_email": "didier@sans-email.invalid", "theorie": OK, "pratique": OK})
    with pytest.raises(HTTPException) as e:
        asyncio.run(caces.send_results("a", {"name": "Anaïs"}))
    assert e.value.status_code == 400 and "pas d'adresse email" in e.value.detail

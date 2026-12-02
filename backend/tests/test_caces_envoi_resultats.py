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
    assert to == "d@x.fr" and "1B, 3, 5" in subject and piece and piece[0]["filename"] == "carte_caces.pdf"
    # Pas de dossier lié : pas d'attestation, et la raison est renvoyée.
    assert len(piece) == 1 and not res["attestation_jointe"] and res["attestation_absente_raison"]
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


def test_attestation_de_formation_jointe(monkeypatch):
    """2026-12-02 : l'attestation de formation (modèle MELOUTE) part avec la carte."""
    from routers import caces_attestations as ca
    db = _Db()
    stockage = {}
    monkeypatch.setattr(caces, "db", db)
    monkeypatch.setattr(ca, "db", db)

    async def put(path, data, _ct):
        stockage[path] = data
        return {"path": path}

    async def get(path):
        return stockage[path], "application/pdf"
    monkeypatch.setattr(ca, "put_object", put)
    monkeypatch.setattr(ca, "get_object", get)
    envoyes = []

    async def mail(to, subject, body, attachment=None, **_k):
        envoyes.append((body, attachment))
        return {"status": "sent"}

    async def carte(_cert):
        return b"%PDF"
    monkeypatch.setattr(caces, "send_email", mail)
    monkeypatch.setattr(caces, "_card_pdf", carte)
    db.settings.docs.append({"id": "global", "attestation_directeur_nom": "TAFIAL RODDY", "caces_otc_numero_inrs": "D-467-11"})
    db.users.docs.append({"id": "anas", "name": "Anas CUCHE", "titre": "Testeur CACES", "role": "animateur"})
    db.stages.docs.append({"id": "s1", "date_debut": "2026-11-23", "date_fin": "2026-11-25", "heure_debut": "09:00",
                           "heure_fin": "17:00", "animateur_ids": ["anas"], "lieu_adresse": "59 avenue Joffre", "lieu_ville": "Épinay-sur-Seine"})
    db.inscriptions.docs.append({"id": "i1", "stage_id": "s1", "student_id": "u1"})
    db.dossiers.docs.append({"id": "d1", "category": "CACES", "inscription_id": "i1", "student_id": "u1",
                             "student_name": "Didier Jean-Marc MELOUTE"})
    db.caces_certificates.docs.append({"id": "c1", "student_id": "u1", "expiration_date": "2031-11-24", "date_naissance": "1974-03-01",
                                       "categories": [{"category": c, "numero_caces": f"C{c}.1", "date_obtention": "2026-11-25"} for c in ("1B", "3", "5")]})
    db.caces_exam_attempts.docs.append({"id": "a3", "category": "3", "finalized_certificate_id": "c1", "dossier_id": "d1",
                                        "student_id": "u1", "student_name": "Didier", "student_email": "d@x.fr",
                                        "theorie": OK, "pratique": OK})
    res = asyncio.run(caces.send_results("a3", {"id": "adm", "name": "Anaïs"}))
    body, pieces = envoyes[0]
    assert [p["filename"] for p in pieces] == ["carte_caces.pdf", "attestation_formation_caces.pdf"]
    assert res["attestation_jointe"] and "attestation de formation" in body
    att = db.caces_attestations_formation.docs[0]
    d = att["donnees"]
    assert att["categories"] == ["1B", "3", "5"] and d["nom"] == "MELOUTE" and d["prenom"] == "Didier Jean-Marc"
    assert d["date_naissance"] == "1974-03-01" and d["date_emission"] == "2026-11-25" and d["resultat_detail"] == "CACES Réussi"
    assert d["formateur_nom"] == "Anas CUCHE" and d["signataire_nom"] == "TAFIAL RODDY"

    # Renvoi : l'attestation déjà archivée est rejointe telle quelle, pas regénérée.
    asyncio.run(caces.send_results("a3", {"id": "adm", "name": "Anaïs"}))
    assert len(db.caces_attestations_formation.docs) == 1 and len(envoyes[1][1]) == 2

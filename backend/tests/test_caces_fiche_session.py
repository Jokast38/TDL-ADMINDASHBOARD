"""Fiche de session CACES, archives, dossier zip et rôle Admin CACES
(demande du 2026-12-14) — routers/caces_sessions.py, core/caces_access.py."""
import asyncio
import io
import os
import sys
import zipfile

import pytest
from fastapi import HTTPException

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "test")
os.environ.setdefault("JWT_SECRET", "test")

from test_caces_session_flow import _Db  # noqa: E402
from core import caces_access  # noqa: E402
from routers import caces_exam as ce  # noqa: E402
from routers import caces_sessions as cs  # noqa: E402
from routers import stages as stages_router  # noqa: E402

ANAS = {"id": "anas", "name": "Anas CUCHE", "role": "animateur", "titre": "Testeur CACES", "admin_caces": True}
FORMATEUR = {"id": "f1", "name": "Formateur", "role": "animateur", "titre": "Formateur"}
AUTRE = {"id": "f2", "name": "Autre", "role": "animateur", "titre": "Formateur"}
ADMIN = {"id": "a1", "name": "Admin", "role": "admin"}
OK = {"passed": True, "date": "2026-12-09"}


class _Upload:
    def __init__(self, data, content_type):
        self._data, self.content_type = data, content_type

    async def read(self):
        return self._data


@pytest.fixture
def env(monkeypatch):
    db = _Db()
    store = {}
    for mod in (ce, cs, stages_router, caces_access):
        monkeypatch.setattr(mod, "db", db)

    async def put(path, data, _ct):
        store[path] = data
        return {"path": path}

    async def get(path):
        return store[path], "application/pdf"
    monkeypatch.setattr(cs, "put_object", put)
    monkeypatch.setattr(cs, "get_object", get)
    monkeypatch.setattr(cs, "_jour", lambda: "2026-12-14")
    db.formations.docs.extend([{"id": "fc", "category": "CACES"}, {"id": "fr", "category": "RECUP_POINTS"}])
    db.stages.docs.extend([
        {"id": "s1", "formation_id": "fc", "formation_titre": "CACES R489", "date_debut": "2026-12-07",
         "date_fin": "2026-12-09", "lieu_ville": "Épinay", "animateur_ids": ["f1"]},
        {"id": "r1", "formation_id": "fr", "formation_titre": "Stage récup", "date_debut": "2026-12-07",
         "date_fin": "2026-12-08", "animateur_ids": ["f2"]},
    ])
    for i, nom in ((1, "Jude SAINVIL"), (2, "David EDMOND")):
        db.inscriptions.docs.append({"id": f"i{i}", "stage_id": "s1", "status": "active", "student_id": f"u{i}",
                                     "student_name": nom, "student_email": f"c{i}@x.fr"})
        db.dossiers.docs.append({"id": f"d{i}", "inscription_id": f"i{i}", "student_id": f"u{i}"})
    db.caces_exam_attempts.docs.append({"id": "a1", "student_id": "u1", "category": "3", "theorie": OK, "pratique": OK,
                                        "results_sent_at": "2026-12-10T10:00:00"})
    db.caces_exam_attempts.docs.append({"id": "old", "student_id": "u1", "category": "1B",
                                        "theorie": {"passed": True, "date": "2025-01-10"}})  # autre session : ignorée
    db.caces_attestations_formation.docs.append({"id": "att1", "dossier_id": "d1", "formateur_nom": "Anas CUCHE",
                                                 "created_at": "2026-12-10", "path": "att/att1.pdf"})
    store["att/att1.pdf"] = b"%PDF-attestation"
    return db, store


def run(coro):
    return asyncio.run(coro)


def test_fiche_une_ligne_par_candidat_et_manques(env):
    db, _ = env
    fiche = run(cs.fiche_session("s1", ADMIN))
    jude, david = sorted(fiche["candidats"], key=lambda c: c["student_name"], reverse=True)
    assert jude["reussi"] and [x["id"] for x in jude["examens"]] == ["a1"]
    assert jude["attestation"]["formateur_nom"] == "Anas CUCHE"
    assert not david["examens"] and not david["reussi"]
    manques = fiche["manques"]
    assert sum("Émargement du" in m for m in manques) == 3  # 3 jours, aucune feuille
    assert "Examen d'adéquation non enregistré" in manques
    assert any("David EDMOND : aucun résultat" in m for m in manques)
    assert not any("Jude SAINVIL" in m for m in manques)
    assert fiche["droits"]["gestion"] and fiche["droits"]["ouvrir_session"]


def test_feuille_deposee_compte_comme_emargement_et_part_dans_le_zip(env):
    db, store = env
    doc = run(cs.deposer_document("s1", "emargement_signe", "2026-12-08", None, _Upload(b"%PDF-scan", "application/pdf"), FORMATEUR))
    assert doc["titre"] == "Feuille d'émargement signée du 08/12/2026" and "path" not in doc
    fiche = run(cs.fiche_session("s1", ANAS))
    assert fiche["jours_emarges"] == {"2026-12-08": "papier"}
    assert sum("Émargement du" in m for m in fiche["manques"]) == 2
    with pytest.raises(HTTPException):
        run(cs.deposer_document("s1", "emargement_signe", "2026-12-20", None, _Upload(b"x", "application/pdf"), FORMATEUR))
    with pytest.raises(HTTPException):
        run(cs.deposer_document("s1", "autre", None, None, _Upload(b"x", "text/plain"), FORMATEUR))
    resp = run(cs.dossier_zip("s1", ANAS))
    noms = zipfile.ZipFile(io.BytesIO(resp.body)).namelist()
    assert any(n.startswith("1_Emargements/") and n.endswith(".pdf") for n in noms)
    assert "5_Attestations_formation/Jude_SAINVIL.pdf" in noms and "00_Recapitulatif.txt" in noms


def test_formateur_voit_sa_session_sans_emails_ni_gestion(env):
    fiche = run(cs.fiche_session("s1", FORMATEUR))
    assert not fiche["droits"]["gestion"] and not fiche["manques"]
    assert all("student_email" not in c and "certificat" not in c for c in fiche["candidats"])
    with pytest.raises(HTTPException) as e:
        run(cs.fiche_session("s1", AUTRE))
    assert e.value.status_code == 403


def test_admin_caces_toutes_les_sessions_caces_seulement(env):
    db, _ = env
    from test_caces_session_flow import _Cursor
    db.inscriptions.aggregate = lambda _pipeline: _Cursor([])  # compteurs de places : hors sujet ici
    stages = run(stages_router.list_stages(user=ANAS))
    assert [s["id"] for s in stages] == ["s1"]  # pas le stage de récupération de points
    assert ce._is_staff(ANAS) and ce._is_testeur(ANAS, {"animateur_ids": []})
    assert not ce._is_staff({**ANAS, "admin_caces": False})
    # Émargement de n'importe quel jour d'une session CACES passée ; pas des autres formations.
    assert run(stages_router.verifier_acces_formateur(ANAS, {"id": "s1", "formation_id": "fc"}, "2026-12-08"))
    with pytest.raises(HTTPException):
        run(stages_router.verifier_acces_formateur(ANAS, {"id": "r1", "formation_id": "fr", "date_debut": "2026-12-07",
                                                          "date_fin": "2026-12-08", "animateur_ids": []}, "2026-12-08"))

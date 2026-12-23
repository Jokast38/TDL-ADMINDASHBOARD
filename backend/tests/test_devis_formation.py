"""Devis par formation dans le générateur de la Bibliothèque PDF (2026-12-23)."""
import os
import sys

import pytest
from fastapi import HTTPException

sys.path.insert(0, os.path.join(os.path.dirname(__file__)))
from test_caces_session_flow import _Db, run  # noqa: E402
import routers.doc_templates as dt  # noqa: E402
import routers.generated_docs as gd  # noqa: E402
from models.document import GeneratedDocIn  # noqa: E402
from services import devis_formation as devis  # noqa: E402

AGENT = {"id": "a1", "name": "Lina", "role": "admin"}
VTC = {"id": "f-vtc", "title": "Formation VTC", "slug": "formation-vtc", "duration_hours": 50, "price": 1650.0, "active": True}
CACES = {"id": "f-caces", "title": "CACES R489", "slug": "caces-r489-cat-3-chariot-elevateur", "duration_hours": 21, "price": 1190.0,
         "formules": [{"cle": "une_categorie", "libelle": "1 catégorie", "prix": 790.0}]}


@pytest.fixture
def env(monkeypatch):
    db = _Db()
    db.formations.docs[:] = [dict(VTC), dict(CACES)]
    db.doc_templates.docs[:] = [{"id": "t1", "nom": "Facture", "type_doc": "facture", "actif": True, "contenu_html": "x"}]
    monkeypatch.setattr(dt, "db", db)
    monkeypatch.setattr(gd, "db", db)
    stockes = []

    async def put(path, data, ct):
        stockes.append((path, data))
        return {"path": path, "size": len(data)}
    monkeypatch.setattr(gd, "put_object", put)
    return db, stockes


def test_modele_integre_seulement_dans_le_generateur(env):
    assert [t["id"] for t in run(dt.list_doc_templates(None, False, AGENT))] == ["t1"]
    avec = run(dt.list_doc_templates(None, True, AGENT))
    assert avec[0]["id"] == devis.DEVIS_ID and avec[0]["type_doc"] == "devis"
    assert run(dt.list_doc_templates("facture", True, AGENT))[0]["id"] == "t1"


def test_valeurs_par_formation_et_formule(env):
    v = run(gd.devis_valeurs("f-vtc", None, AGENT))
    assert v["valeurs"]["duree_heures"] == 50 and v["valeurs"]["prix"] == 1650.0 and "chauffeur VTC" in v["valeurs"]["objectifs"]
    assert "France Travail (AIF)" in v["financeurs"]
    c = run(gd.devis_valeurs("f-caces", "une_categorie", AGENT))
    assert c["valeurs"]["prix"] == 790.0 and "1 catégorie" in c["valeurs"]["intitule"] and c["formules"][0]["cle"] == "une_categorie"


def test_generation_devis(env):
    db, stockes = env
    with pytest.raises(HTTPException):
        run(gd.generate_doc_from_template(GeneratedDocIn(template_id=devis.DEVIS_ID, context={}), AGENT))
    ctx = {"formation_id": "f-vtc", "candidat_nom": "Jean Exemple", "identifiant_france_travail": "1234567A",
           "financeur": "France Travail (AIF)", "montant_finance": "1500"}
    doc = run(gd.generate_doc_from_template(GeneratedDocIn(template_id=devis.DEVIS_ID, context=ctx), AGENT))
    assert doc["type_doc"] == "devis" and doc["nom_fichier"].startswith("Devis DEV-") and "Jean Exemple" in doc["nom_fichier"]
    assert stockes[-1][1][:4] == b"%PDF" and db.generated_docs.docs[-1]["template_id"] == devis.DEVIS_ID


def test_contenu_du_devis():
    h = devis.devis_html(VTC, {"candidat_nom": "Jean", "identifiant_france_travail": "1234567A", "financeur": "France Travail (AIF)",
                               "montant_finance": "1 500", "numero_devis": "DEV-1"})
    for attendu in ("DEVIS", "11930882293", "900 968 801 00010", "Qualiopi", "1234567A", "50 heures", "33,00 €",
                    "1 650,00 €", "1 500,00 €", "150,00 €", "293 B", "Permis B"):
        assert attendu in h, attendu
    perso = devis.devis_html(VTC, {"financeur": "Financement personnel", "numero_devis": "DEV-2"})
    assert perso.count("1 650,00 €") >= 3  # reste à charge = totalité

"""Signature manuscrite gardée en image et double validation (2026-12-29,
remontée d'Anas : feuille « ✓ Signé » au lieu de la signature, et erreur au
second appui sur « Valider l'émargement »)."""
import asyncio
import base64

import routers.emargements as E
from models.stage import EmargementIn

PNG = base64.b64encode(b"\x89PNG\r\n\x1a\nfake").decode()


def _payload(**kw):
    base = dict(stage_id="s1", inscription_id="i1", student_id="u1", student_name="Jean DUPONT",
                signature_data_url=f"data:image/png;base64,{PNG}", present=True,
                session_date="2026-12-29", periode="apres_midi")
    base.update(kw)
    return EmargementIn(**base)


def test_signature_stockee_sous_un_nouveau_chemin(monkeypatch):
    ecrits = {}

    async def fake_put(path, data, ct):
        ecrits[path] = (data, ct)
        return {"path": path, "size": len(data)}

    monkeypatch.setattr(E, "put_object", fake_put)
    p1 = asyncio.run(E._stocker_signature(_payload(), "apres_midi"))
    p2 = asyncio.run(E._stocker_signature(_payload(), "apres_midi"))
    assert p1 != p2
    assert "/emargement_signatures/s1/2026-12-29/apres_midi/i1_" in p1 and p1.endswith(".png")
    assert ecrits[p1] == (b"\x89PNG\r\n\x1a\nfake", "image/png")


def test_pas_de_signature_si_absent_ou_vide(monkeypatch):
    async def fake_put(*a):
        raise AssertionError("ne doit rien écrire")

    monkeypatch.setattr(E, "put_object", fake_put)
    assert asyncio.run(E._stocker_signature(_payload(signature_data_url=""), "matin")) is None
    assert asyncio.run(E._stocker_signature(_payload(signature_data_url="pas une image"), "matin")) is None


def test_double_validation_met_a_jour_au_lieu_d_echouer(monkeypatch):
    appels = []

    class Coll:
        async def update_one(self, filtre, update, upsert=False):
            appels.append(upsert)
            if upsert:
                raise RuntimeError("duplicate key value violates unique constraint")

        async def find_one(self, *a, **k):
            return None

        async def insert_one(self, doc):
            return None

    class Db:
        emargements = Coll()
        generated_docs = Coll()
        formations = Coll()
        users = Coll()
        settings = Coll()

    async def fake_put(path, data, ct):
        return {"path": path, "size": len(data)}

    monkeypatch.setattr(E, "db", Db())
    monkeypatch.setattr(E, "put_object", fake_put)
    monkeypatch.setattr(E, "generate_attestation_pdf", lambda *a, **k: b"%PDF")
    stage = {"id": "s1", "formation_id": "f1"}
    em_doc, doc_meta = asyncio.run(E._finalize_emargement(stage, _payload(), signed_by_animateur_id=None))
    assert appels == [True, False]
    assert em_doc["signature_path"].endswith(".png")

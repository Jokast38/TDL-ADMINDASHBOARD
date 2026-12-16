"""Toutes les notes d'une personne (2026-12-16) — services/notes_liees.py,
et filtre « Traité par » — services/suivi_prospects.py."""
from services import notes_liees as n
from services.suivi_prospects import derniers_traitants


def test_notes_prospect_ancienne_note_et_copies_rdv():
    p = {"id": "l1", "notes": "ancienne note", "notes_updated_at": "2026-10-01T10:00:00",
         "notes_history": [{"text": "📅 RDV du 2 déc. : venu", "at": "2026-12-02T10:00:00", "rdv_id": "r1"},
                           {"text": "rappeler lundi", "at": "2026-12-03T09:00:00", "by_name": "Ana"}]}
    out = n.notes_prospect(p)
    assert [x["text"] for x in out] == ["rappeler lundi", "ancienne note"]  # la copie du RDV vient du RDV
    # L'ancienne note déjà dans l'historique n'est pas doublée.
    p2 = {"id": "l2", "notes": "rappeler lundi", "notes_history": [{"text": "rappeler lundi", "at": "x"}]}
    assert len(n.notes_prospect(p2)) == 1


def test_notes_rdv_note_de_creation_comprise():
    appt = {"id": "r1", "scheduled_at": "2026-12-02T09:00:00+00:00", "notes": "veut le financement CPF",
            "created_at": "2026-12-01T08:00:00", "created_by_name": "Ana",
            "notes_history": [{"text": "venu, dossier à compléter", "at": "2026-12-02T10:00:00", "by_name": "Léo"}]}
    out = n.notes_rdv(appt)
    assert [x["text"] for x in out] == ["veut le financement CPF", "venu, dossier à compléter"]
    assert all(x["source"] == "rdv" and x["ref"] == "r1" for x in out)


def test_notes_inscription_ancienne_note():
    out = n.notes_inscription({"id": "i1", "notes": "payé en espèces", "created_at": "2026-11-01", "formation_title": "VTC"})
    assert out[0]["text"] == "payé en espèces" and out[0]["source_label"] == "Inscription — VTC"


def test_fusion_tri_et_doublons():
    a = {"text": "x", "at": "2026-12-01T10:00:00", "by_name": "", "source": "rdv", "ref": "r1", "source_label": ""}
    b = {**a, "at": "2026-12-03T10:00:00", "text": "y"}
    out = n.fusionner([[a, b], [dict(a)]])
    assert [x["text"] for x in out] == ["y", "x"]


def test_derniers_traitants():
    entries = [
        {"target_id": "l1", "action": "lead_note", "user_id": "u1", "user_name": "Ana", "at": "2026-12-01"},
        {"target_id": "l1", "action": "lead_qualifie", "user_id": "u2", "user_name": "Léo", "at": "2026-12-03"},
        {"target_id": "l1", "action": "connexion", "user_id": "u3", "at": "2026-12-09"},  # pas un traitement
        {"target_id": "l2", "action": "appel", "user_id": "u1", "user_name": "Ana", "at": "2026-12-02"},
    ]
    d = derniers_traitants(entries)
    assert d["l1"]["user_id"] == "u2" and d["l2"]["user_id"] == "u1"


def test_anciens_ids_meta_et_filtre_meta():
    from services.suivi_prospects import dernier_traitant_de
    assert n.anciens_ids_meta({"legacy_ids": {"meta_lead_imports": "m1"}}) == ["m1"]
    assert n.anciens_ids_meta({"legacy_ids": {"meta_lead_imports": ["m1", None]}}) == ["m1"]
    assert n.anciens_ids_meta({}) == []
    derniers = {"m1": {"user_id": "u1", "at": "2026-12-01"}, "l1": {"user_id": "u2", "at": "2026-12-05"}}
    doc = {"id": "l1", "legacy_ids": {"meta_lead_imports": "m1"}}
    assert dernier_traitant_de(doc, derniers, "u2") and not dernier_traitant_de(doc, derniers, "u1")
    assert dernier_traitant_de({"id": "zz"}, derniers, "aucun")
    assert not dernier_traitant_de(doc, derniers, "aucun")

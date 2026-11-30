"""Onglet « Site web » des Leads (2026-11-30) : tous les formulaires du site."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "test")
os.environ.setdefault("JWT_SECRET", "test")

from core.config import canonicalize_lead_origin  # noqa: E402


def test_formulaires_du_site():
    for s in ("contact_page", "contact_bubble", "contact_form", "chatbot", "offre_fidelite", "offre_fidelite_189"):
        assert canonicalize_lead_origin(s) == "site_web", s
    assert canonicalize_lead_origin("meta_formation_vtc") == "meta"
    assert canonicalize_lead_origin("import_xlsx_JUIN 25") == "import_excel"

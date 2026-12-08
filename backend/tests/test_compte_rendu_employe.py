"""Compte rendu PDF d'une personne de l'équipe (2026-12-08)."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "test")
os.environ.setdefault("JWT_SECRET", "test")

from services.compte_rendu_employe import generer_pdf, detail


def test_pdf_genere_avec_accents_et_emoji():
    data = {
        "employee": {"name": "Anaïs Test", "role": "agent_admin"}, "date_from": "2026-12-08", "date_to": "2026-12-08",
        "filtre": None, "minutes": 95, "minutes_par_jour": {"2026-12-08": 95},
        "repartition": [("inscription_creee", 1), ("rdv_note", 1)],
        "journal": [
            {"action": "inscription_creee", "at": "2026-12-08T09:15:00+00:00", "meta": {"student_name": "Jean Été", "formation_title": "VTC", "price": 1290}},
            {"action": "rdv_note", "at": "2026-12-08T10:00:00+00:00", "meta": {"lead_name": "Zoé", "note": "🔁 Rappeler <demain> & confirmer"},
             "target_notes": "📅 RDV du lundi"},
        ],
        "inscriptions": [{"id": "i1", "student_name": "Jean Été", "student_phone": "0612345678", "formation_title": "VTC",
                          "payment_label": "Payé", "payment_status": "paid", "amount_paid": 1290, "tag_label": "Inscription finalisée",
                          "dossier_label": None, "session": {"date_debut": "2026-12-14", "date_fin": "2026-12-18"},
                          "actions": [{"action": "inscription_creee", "label": "Inscription créée", "at": "2026-12-08T09:15:00+00:00"}]}],
    }
    pdf = generer_pdf(data, edite_par="Responsable")
    assert pdf.startswith(b"%PDF") and len(pdf) > 2000
    assert "Montant : 1290 €" in detail(data["journal"][0])

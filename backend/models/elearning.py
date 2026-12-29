from typing import Optional
from pydantic import BaseModel


class ElearningRegisterIn(BaseModel):
    """Inscription manuelle d'un apprenant e-learning depuis le dashboard (hors site
    public). elearning_tier obligatoire ici : le staff choisit le niveau directement,
    pas de passage par l'état 'en attente d'activation'."""
    email: str
    first_name: Optional[str] = None
    last_name: Optional[str] = None
    partner_code: Optional[str] = None
    elearning_tier: str  # "premium" | "standard"


class ElearningUpdateIn(BaseModel):
    elearning_tier: Optional[str] = None  # "premium" | "standard" | "uber"
    active: Optional[bool] = None
    reason: Optional[str] = None
    # Décision prise après avoir appelé un candidat signalé non éligible par Uber
    # (30/11/2026) - jamais automatisée, juste tracée côté TDL Brain.
    uber_ineligible_resolution: Optional[str] = None  # "tarif_non_partenaire" | "offre_presentiel" | "perdu" | "autre"
    uber_ineligible_note: Optional[str] = None
    # Page d'appel des comptes Uber (17/12/2026) : date exacte de l'examen théorique CMA
    # (ISO YYYY-MM-DD), modifiable/ajoutable manuellement ; département CMA d'inscription ;
    # qualification de l'appel (voir TDL Brain supabase/schema.sql pour les valeurs).
    theory_exam_date: Optional[str] = None
    cma_department: Optional[str] = None
    call_qualification: Optional[str] = None
    # Statut d'inscription CMA choisi par le staff (29/12/2026) : "en_cours" | "valide" |
    # "auto" (retour au calcul automatique) - voir TDL Brain lib/cmaRegistration.ts.
    cma_registration_status: Optional[str] = None


class ElearningNoteIn(BaseModel):
    text: str

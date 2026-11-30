from typing import List, Optional
from pydantic import BaseModel


class FormuleIn(BaseModel):
    """Formule d'une formation à plusieurs prix (2026-11-30 : VTC en ligne
    Standard 889 € / Premium tutoré 1 590 €). `elearning_tier` : niveau
    d'accès e-learning correspondant (standard / premium)."""
    cle: str
    libelle: str
    prix: float
    description: Optional[str] = ""
    elearning_tier: Optional[str] = None


class FormationIn(BaseModel):
    title: str
    category: str
    description: Optional[str] = ""
    duration_hours: int = 0
    price: float = 0
    sessions_per_month: int = 0
    active: bool = True
    image_url: Optional[str] = None
    documents_requis: List[str] = []
    cpf_eligible: Optional[bool] = None
    # Formules au choix (vide = un seul prix, `price`). Absent du formulaire
    # = formules existantes conservées.
    formules: Optional[List[FormuleIn]] = None

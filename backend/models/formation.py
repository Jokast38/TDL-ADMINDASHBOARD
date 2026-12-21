from typing import List, Optional
from pydantic import BaseModel


class FormuleIn(BaseModel):
    """Formule d'une formation à plusieurs prix (2026-11-30 : VTC en ligne
    Gold 790 € = standard / Platinum 1 450 € = premium, depuis le 10/12). `elearning_tier` : niveau
    d'accès e-learning correspondant (standard / premium)."""
    cle: str
    libelle: str
    prix: float
    description: Optional[str] = ""
    elearning_tier: Optional[str] = None
    # CACES R489 (2026-12-17) : catégories comprises (1 = au choix, 3 = pack
    # 1B + 3 + 5) ; vide = libre (ex. recyclage).
    nb_categories: Optional[int] = None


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
    # Diplôme / certification délivré, affiché sur la fiche (2026-12-21, ex.
    # « Niveau 4 (RNCP37098) »). Absent = valeur en base conservée.
    diplome: Optional[str] = None
    # Formules au choix (vide = un seul prix, `price`). Absent du formulaire
    # = formules existantes conservées.
    formules: Optional[List[FormuleIn]] = None

from typing import List, Optional
from pydantic import BaseModel


class BlogFaqItem(BaseModel):
    question: str = ""
    reponse: str = ""


class BlogPostIn(BaseModel):
    title: str
    slug: Optional[str] = None
    excerpt: Optional[str] = ""
    content: str
    category: str = "actualites"
    cover_image: Optional[str] = None
    images: List[str] = []
    tags: List[str] = []
    seo_title: Optional[str] = None
    seo_description: Optional[str] = None
    # Données structurées (2026-11-30) : FAQ de l'article (bloc FAQPage
    # généré) et JSON-LD libre pour les cas particuliers (remplace le bloc
    # généré quand il est rempli).
    faq: List[BlogFaqItem] = []
    json_ld: Optional[str] = None
    # Formation liée (2026-12-04) : bouton « S'inscrire » en bas de l'article.
    formation_id: Optional[str] = None
    status: str = "draft"


class BlogPostUpdate(BaseModel):
    title: Optional[str] = None
    slug: Optional[str] = None
    excerpt: Optional[str] = None
    content: Optional[str] = None
    category: Optional[str] = None
    cover_image: Optional[str] = None
    images: Optional[List[str]] = None
    tags: Optional[List[str]] = None
    seo_title: Optional[str] = None
    seo_description: Optional[str] = None
    faq: Optional[List[BlogFaqItem]] = None
    json_ld: Optional[str] = None
    formation_id: Optional[str] = None
    status: Optional[str] = None


class BlogGenerateIn(BaseModel):
    topic: str
    category: str = "actualites"
    tone: Optional[str] = "professionnel et accessible"
    keywords: Optional[str] = ""


class WordPressBlogImportIn(BaseModel):
    wp_ids: Optional[List[int]] = None
    status: str = "draft"

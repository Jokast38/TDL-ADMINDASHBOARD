from typing import Optional
from pydantic import BaseModel, EmailStr


class CustomPaymentIn(BaseModel):
    # Intitulé choisi par l'agent (nom de formation existant ou texte libre,
    # ex: "Solde CMA", "Frais supplémentaires") — affiché comme nom de
    # produit sur la session Stripe et dans l'email envoyé au prospect.
    title: str
    # Prix libre en euros (pas forcément le tarif catalogue d'une formation) —
    # c'est tout l'intérêt de cette page par rapport au tunnel d'inscription
    # standard, dont le prix est toujours celui de la formation.
    price: float
    recipient_name: Optional[str] = None
    # Obligatoire seulement si le lien est envoyé par la plateforme (`envoyer`).
    recipient_email: Optional[EmailStr] = None
    # Facultatif — secours SMS quand l'email n'arrive pas (voir services/sms.py).
    # À défaut, le téléphone du lead d'origine est utilisé si lead_id est fourni.
    recipient_phone: Optional[str] = None
    # Session choisie (date/lieu), facultative — affichée dans l'email pour
    # que le destinataire sache précisément à quelle session ce paiement se
    # rapporte (voir GET /stages/public/available, réutilisé par la page).
    session_label: Optional[str] = None
    # Lead d'origine quand ce lien est envoyé depuis un bouton "Envoyer un
    # lien de paiement" sur une liste de prospects (Leads.jsx, Marketing.jsx)
    # — pour relier ce paiement au prospect dans le bilan d'activité et
    # permettre une redirection vers sa fiche.
    lead_id: Optional[str] = None
    # 2026-12-22 : False = lien seulement créé, l'agent le copie et l'envoie
    # lui-même (SMS / WhatsApp depuis son téléphone). Rien ne part d'ici.
    envoyer: bool = True
    # Inscription réglée par ce lien : passe en « Payé » (reçu, convocation,
    # prospect « Inscrit ») dès que Stripe confirme le paiement.
    inscription_id: Optional[str] = None
    # Formation et session choisies sur la page (2026-12-29) : un lien payé
    # sans inscription reliée crée l'inscription (routers/payments.py).
    formation_id: Optional[str] = None
    stage_id: Optional[str] = None
    # « Aucune (paiement hors inscription) » choisi exprès : rien n'est créé.
    hors_inscription: bool = False

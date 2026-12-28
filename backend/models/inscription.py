from typing import List, Optional
from pydantic import BaseModel, EmailStr


class InscriptionIn(BaseModel):
    formation_id: str
    student_name: str
    # NOM et prénom séparés (formulaires de l'équipe, 2026-12-28) ; student_name
    # reste « Prénom NOM » pour tous les écrans et documents existants.
    student_nom: Optional[str] = None
    student_prenom: Optional[str] = None
    student_email: EmailStr
    student_phone: Optional[str] = None
    notes: Optional[str] = ""
    # Attribution marketing — quelle landing page a généré cette inscription
    # (ex: "stage_recuperation_points") et son URL exacte au moment de l'envoi,
    # utilisées pour que l'événement Purchase envoyé au Meta Pixel/CAPI soit
    # rattaché à la bonne page plutôt qu'à /inscription par défaut.
    source: Optional[str] = None
    landing_url: Optional[str] = None
    session: Optional[str] = None
    center: Optional[str] = None
    # Session de stage (backend/models/stage.py) déjà connue à l'inscription
    # — ex: agent affectant directement un candidat à une session lors d'une
    # inscription sur place. Optionnel : la plupart des inscriptions sont
    # créées sans session assignée, puis affectées plus tard (voir
    # PUT /inscriptions/{iid}/stage).
    stage_id: Optional[str] = None
    # Cas de stage pour la "récupération de points" (voir
    # core/stage_recup_points.py) — choisi par le candidat sur le formulaire
    # public : "volontaire" (Cas 1) ou "obligatoire_probatoire" (Cas 2,
    # lettre 48N). Détermine le libellé imprimé sur son attestation
    # individuelle. Sans objet pour les autres formations (reste None).
    cas_stage: Optional[str] = None
    # Choix explicite de l'étudiant sur le formulaire public, uniquement
    # affiché/requis pour une formation cpf_eligible : "cpf" (prise en
    # charge, pas de paiement en ligne, l'équipe recontacte pour finaliser
    # le dossier) ou "auto" (auto-financement — débloque le paiement Stripe
    # normalement réservé aux formations non-CPF, voir routers/payments.py).
    financing_mode: Optional[str] = None
    # Suivi Meta Pixel/CAPI côté serveur (voir callback.py pour le même
    # pattern) — `event_id` permet la déduplication avec l'événement "Lead"
    # envoyé côté navigateur (même id des deux côtés), fbc/fbp sont les
    # cookies Meta du visiteur pour améliorer le score de correspondance.
    event_id: Optional[str] = None
    fbc: Optional[str] = None
    fbp: Optional[str] = None
    # Tarif promo landing page (ex: 179€ au lieu des 200€ catalogue pour le
    # stage récupération de points, réservé au trafic publicitaire Meta — voir
    # StageRecuperationPointsLanding.jsx). Optionnel : la plupart des flux
    # d'inscription (formulaire public générique, agent sur place...) ne
    # l'envoient pas et se voient appliquer le prix catalogue de la formation.
    price: Optional[float] = None
    # Paramètres d'URL déposés par la campagne publicitaire (ex: Meta Ads,
    # champ "Paramètres d'URL" au niveau de l'annonce) — captés côté
    # frontend (lib/utm.js) et renvoyés tels quels ici pour pouvoir
    # distinguer, dans les statistiques, plusieurs campagnes qui pointent
    # toutes vers la même "money page" du site public (contrairement à
    # `source`/`fbc` qui ne distinguent que la page et le canal Meta, pas
    # la campagne/l'annonce précise).
    utm_source: Optional[str] = None
    utm_medium: Optional[str] = None
    utm_campaign: Optional[str] = None
    utm_content: Optional[str] = None
    utm_term: Optional[str] = None
    # Catégories CACES R.489 choisies à l'inscription (1B, 3, 5 —
    # models/caces.py:CACES_CATEGORIES_PROPOSEES), demande du 2026-11-26.
    caces_categories: Optional[List[str]] = None
    # Formule choisie pour une formation à plusieurs prix (models/formation.py
    # FormuleIn, 2026-11-30) ; absente = première formule.
    formule: Optional[str] = None
    # Date de naissance (AAAA-MM-JJ), obligatoire pour le CACES sur le
    # formulaire public (2026-12-09) : imprimée sur la carte et l'attestation.
    date_naissance: Optional[str] = None
    # Réinscription à l'examen CMA après échec (services/reinscription_cma.py),
    # équipe seulement : "VTC" / "TAXI" et "theorique" / "pratique".
    reinscription_examen: Optional[str] = None
    reinscription_epreuve: Optional[str] = None


class InscriptionUpdate(BaseModel):
    caces_categories: Optional[List[str]] = None
    formule: Optional[str] = None
    student_name: Optional[str] = None
    student_phone: Optional[str] = None
    # Email modifiable depuis la page Inscriptions (2026-12-01) : remplace
    # une adresse provisoire « …@sans-email.invalid » ou une adresse erronée.
    student_email: Optional[str] = None
    payment_status: Optional[str] = None
    # Prix de cette inscription — modifiable au cas par cas depuis le dialogue
    # d'édition (remise commerciale, tarif promo non capté à la création...),
    # distinct du prix catalogue de la formation qui ne change jamais.
    price: Optional[float] = None
    notes: Optional[str] = None
    # Tag de suivi commercial manuel (voir CONTACT_STATUS_LABEL côté
    # frontend) : "en_cours", "a_contacter", "sans_reponse", "finalisee".
    # Distinct de `status` (active/annulee) et du statut du dossier.
    contact_status: Optional[str] = None
    # Financement CMA (Chambre de Métiers et de l'Artisanat) / CPF (Compte
    # Personnel de Formation) — repris du suivi papier/Excel existant
    # (ex: "OUI", "NON", un montant, ou une note libre type "EVALBOX ?") :
    # champ texte libre plutôt qu'un statut strict, pour ne pas perdre la
    # nuance déjà utilisée par l'équipe sur le fichier de suivi.
    cma: Optional[str] = None
    cpf: Optional[str] = None
    # Nom du titulaire du compte CPF utilisé pour financer la formation —
    # renseigné uniquement quand `cpf` = "OUI". Si le titulaire est la même
    # personne que l'inscrit, l'équipe y met simplement le nom de l'inscrit ;
    # sinon le nom réel du titulaire (cas d'un proche finançant pour un
    # tiers), pour que les évidences EDOF correspondent au bon titulaire CPF.
    cpf_titulaire: Optional[str] = None
    # Numéro de dossier CMA (Chambre de Métiers et de l'Artisanat) — renseigné
    # quand `cma` = "OUI" ; repris de la colonne "N° DOSSIER" du fichier Excel
    # VTC_TAXI à l'import, ou saisi manuellement par l'équipe.
    cma_dossier_number: Optional[str] = None
    # Mode de règlement réel (carte, espèces, virement, chèque, CPF, CMA,
    # Klarna...) — distinct de `payment_status` (payé/en attente/remboursé)
    # qui ne dit pas COMMENT la personne a payé, saisi manuellement par
    # l'équipe comme cma/cpf.
    payment_method: Optional[str] = None
    # Cas du stage de récupération de points (1 à 4, voir
    # core/stage_recup_points.py) : corrigeable par l'équipe, imprimé sur
    # l'attestation.
    cas_stage: Optional[str] = None


class StageAssignIn(BaseModel):
    # None = retire l'affectation (inscription pas encore rattachée à une
    # session, ou à réaffecter plus tard).
    stage_id: Optional[str] = None


class DossierUpdate(BaseModel):
    status: Optional[str] = None
    notes: Optional[str] = None
    assigned_to: Optional[str] = None

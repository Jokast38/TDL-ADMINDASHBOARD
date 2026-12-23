"""Devis de formation, par formation (demande du 2026-12-23 : dossiers
« CPF – En attente de validation France Travail », il faut un devis à joindre
à la demande d'aide au financement).

Modèle intégré au générateur de la Bibliothèque PDF (id DEVIS_ID, pas de
document en base) : le contenu vient de la formation (intitulé, durée, prix,
formule) et de sa fiche rédigée (data/fiches_formations/<slug>.json :
objectifs, prérequis, programme, épreuves, accessibilité). L'agent complète
le bénéficiaire, la session, le financeur et le montant demandé.

Mentions reprises des attentes habituelles des financeurs (France Travail /
AIF, CPF, OPCO) : organisme (SIRET, n° de déclaration d'activité, Qualiopi),
bénéficiaire (identifiant France Travail), intitulé, objectifs, certification,
dates, durée en heures, lieu, modalités, prix total et coût horaire, TVA,
montant demandé et reste à charge, validité, signature et cachet.
"""
import base64
import html
import os
from datetime import date, datetime, timedelta
from typing import Optional

from services.fiches_formations import fiche

DEVIS_ID = "devis-formation"

MODELE = {
    "id": DEVIS_ID, "nom": "Devis de formation (France Travail / CPF / OPCO)", "type_doc": "devis",
    "description": "Devis par formation, rempli depuis la formation et sa fiche (objectifs, programme, durée, prix) — à joindre à une demande de financement.",
    "generator": "devis_formation", "actif": True, "integre": True, "variables": [],
}

FINANCEURS = [
    "France Travail (AIF)", "CPF + abondement France Travail", "CPF (Mon Compte Formation)",
    "OPCO / employeur", "Financement personnel",
]

ORGANISME = {
    "nom": "TOP DRIVE LEARNING (TDL Formation)",
    "adresse": "59 avenue Joffre, 93800 Épinay-sur-Seine",
    "siret": "900 968 801 00010",
    "nda": "11930882293",
    "nda_mention": "enregistré auprès du préfet de région d'Île-de-France",
    "telephone": "01 80 90 72 49",
    "email": "contact@tdl-formation.fr",
    "representant": "Tafial RODDY, Directeur",
}

_ASSETS = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "assets")


def _img(nom: str, largeur: int) -> str:
    chemin = os.path.join(_ASSETS, nom)
    if not os.path.exists(chemin):
        return ""
    with open(chemin, "rb") as f:
        b64 = base64.b64encode(f.read()).decode("ascii")
    return f'<img src="data:image/png;base64,{b64}" width="{largeur}" />'


def _e(v) -> str:
    return html.escape(str(v or "")).replace("\n", "<br/>")


def _euros(x: Optional[float]) -> str:
    if x is None:
        return "—"
    return f"{x:,.2f} €".replace(",", " ").replace(".", ",")


def _nombre(v) -> Optional[float]:
    if v in (None, ""):
        return None
    try:
        return float(str(v).replace("€", "").replace(" ", "").replace("\u202f", "").replace(",", "."))
    except ValueError:
        return None


def _date_fr(v: Optional[str]) -> str:
    if not v:
        return ""
    try:
        return datetime.fromisoformat(str(v)[:10]).strftime("%d/%m/%Y")
    except ValueError:
        return str(v)


def valeurs_par_defaut(formation: dict, formule: Optional[str] = None) -> dict:
    """Ce que le formulaire pré-remplit pour une formation (modifiable)."""
    f = fiche(formation.get("slug") or "") or {}
    prix = formation.get("price")
    libelle_formule = ""
    for fo in formation.get("formules") or []:
        if formule and fo.get("cle") == formule:
            prix, libelle_formule = fo.get("prix"), fo.get("libelle") or ""
    fmt = next((x.get("value") for x in f.get("facts") or [] if (x.get("label") or "").lower() == "format"), "")
    return {
        "intitule": formation.get("title") + (f" — {libelle_formule}" if libelle_formule else ""),
        "duree_heures": formation.get("duration_hours") or "",
        "prix": prix if prix is not None else "",
        "modalite": fmt or "Présentiel",
        "certification": formation.get("diplome") or (f.get("formType") or ""),
        "objectifs": f.get("lead") or formation.get("description") or "",
        "frais_examen": _note_prix((f.get("price") or {}).get("note") or ""),
    }


def _note_prix(note: str) -> str:
    """« TTC · frais d'examen inclus · CPF » → « frais d'examen inclus »
    (pas de TVA facturée ; le financement est indiqué à part)."""
    parts = [p.strip() for p in note.split("·")]
    return " · ".join(p for p in parts if p and p.upper() not in ("TTC", "CPF", "HT"))


def numero_devis(ctx: dict) -> str:
    return ctx.get("numero_devis") or f"DEV-{date.today():%Y%m%d}-{os.urandom(2).hex().upper()}"


def devis_html(formation: dict, ctx: dict) -> str:
    """HTML (xhtml2pdf) du devis. `ctx` : champs du formulaire, déjà complétés
    par valeurs_par_defaut pour ceux laissés vides."""
    f = fiche(formation.get("slug") or "") or {}
    d = {**valeurs_par_defaut(formation, ctx.get("formule")), **{k: v for k, v in ctx.items() if v not in (None, "")}}
    prix = _nombre(d.get("prix"))
    heures = _nombre(d.get("duree_heures"))
    finance = _nombre(d.get("montant_finance"))
    if finance is None and prix is not None:
        finance = 0.0 if d.get("financeur") == "Financement personnel" else prix
    reste = (prix - finance) if (prix is not None and finance is not None) else None
    horaire = (prix / heures) if (prix and heures) else None
    emission = d.get("date_emission") or date.today().isoformat()
    try:
        validite = (datetime.fromisoformat(emission[:10]) + timedelta(days=int(d.get("validite_jours") or 30))).date().isoformat()
    except ValueError:
        validite = ""
    req = f.get("requirements") or {}
    modules = [m.get("title") for m in f.get("modules") or []]
    epreuves = [r.get("subject") for r in (f.get("exam") or {}).get("rows") or []] if isinstance(f.get("exam"), dict) else []
    handicap = (f.get("handicap") or {}).get("text") or "Formation accessible aux personnes en situation de handicap : contactez-nous pour étudier les adaptations possibles."
    lieu = d.get("lieu") or "Épinay-sur-Seine (93) ou Creil (60), selon la session"
    session = (f"Du {_date_fr(d.get('date_debut'))} au {_date_fr(d.get('date_fin'))}" if d.get("date_debut") and d.get("date_fin")
               else "Dates de la prochaine session à confirmer à l'accord de financement")
    th = 'style="padding:6px;background-color:#0a0a0a;color:#d4af37;font-size:9pt;"'
    td = 'style="padding:6px;border-bottom:1px solid #e5e5e5;font-size:9.5pt;vertical-align:top;"'
    lab = 'style="padding:3px 6px;width:32%;color:#555555;font-size:9pt;vertical-align:top;border-bottom:1px solid #eeeeee;"'
    val = 'style="padding:3px 6px;font-size:9.5pt;vertical-align:top;border-bottom:1px solid #eeeeee;"'

    def ligne(label, valeur):
        return f"<tr><td {lab}>{label}</td><td {val}>{valeur}</td></tr>" if valeur else ""

    o = ORGANISME
    return f"""
    <table width="100%"><tr>
      <td width="16%">{_img("tdl_logo.png", 70)}</td>
      <td width="54%" style="font-size:8.5pt;color:#444444;">
        <b style="font-size:11pt;color:#0a0a0a;">{o['nom']}</b><br/>{o['adresse']}<br/>
        Tél. {o['telephone']} | {o['email']}<br/>
        SIRET {o['siret']} | N° de déclaration d'activité {o['nda']} ({o['nda_mention']})<br/>
        Organisme certifié Qualiopi au titre des actions de formation
      </td>
      <td width="30%" align="right" style="font-size:9pt;">
        <b style="font-size:16pt;">DEVIS</b><br/>N° {_e(d.get('numero_devis'))}<br/>
        Émis le {_date_fr(emission)}<br/>Valable jusqu'au {_date_fr(validite)}
      </td>
    </tr></table>
    <hr/>

    <table width="100%" style="margin-top:6px;"><tr>
      <td width="50%" style="padding:8px;background-color:#f8f8f8;border-left:3px solid #d4af37;font-size:9.5pt;vertical-align:top;">
        <b>Bénéficiaire</b><br/>{_e(d.get('candidat_nom'))}
        {f"<br/>Né(e) le {_date_fr(d.get('candidat_date_naissance'))}" if d.get('candidat_date_naissance') else ""}
        {f"<br/>{_e(d.get('candidat_adresse'))}" if d.get('candidat_adresse') else ""}
        {f"<br/>{_e(d.get('candidat_email'))}" if d.get('candidat_email') else ""}
        {f"<br/>{_e(d.get('candidat_telephone'))}" if d.get('candidat_telephone') else ""}
        {f"<br/><b>Identifiant France Travail :</b> {_e(d.get('identifiant_france_travail'))}" if d.get('identifiant_france_travail') else ""}
      </td>
      <td width="50%" style="padding:8px;background-color:#f8f8f8;font-size:9.5pt;vertical-align:top;">
        <b>Financement demandé</b><br/>{_e(d.get('financeur') or 'À préciser')}
        {f"<br/>{_e(d.get('financeur_detail'))}" if d.get('financeur_detail') else ""}
        <br/><br/><b>Contact TDL</b><br/>{_e(d.get('contact_nom') or 'Service administratif')} — {o['telephone']}
      </td>
    </tr></table>

    <p style="font-size:11pt;font-weight:bold;margin:14px 0 4px 0;">Action de formation</p>
    <table width="100%">
      {ligne("Intitulé", f"<b>{_e(d.get('intitule'))}</b>")}
      {ligne("Objectifs", _e(d.get('objectifs')))}
      {ligne("Certification / diplôme visé", _e(d.get('certification')) + (f" — {_e(d.get('code_certification'))}" if d.get('code_certification') else ""))}
      {ligne("Prérequis", " · ".join(_e(x) for x in req.get('access') or [] if x))}
      {ligne("Programme", " · ".join(_e(m) for m in modules if m))}
      {ligne("Évaluation / épreuves", " · ".join(_e(x) for x in epreuves if x))}
      {ligne("Durée", f"{_e(d.get('duree_heures'))} heures" if d.get('duree_heures') else "")}
      {ligne("Dates", session)}
      {ligne("Horaires", _e(d.get('horaires')))}
      {ligne("Lieu", _e(lieu))}
      {ligne("Modalité", _e(d.get('modalite')))}
      {ligne("Accessibilité", _e(handicap))}
    </table>

    <p style="font-size:11pt;font-weight:bold;margin:14px 0 4px 0;">Prix</p>
    <table width="100%" style="border:1px solid #dddddd;">
      <tr><td {th}>Désignation</td><td {th} align="center">Durée</td><td {th} align="right">Coût horaire</td><td {th} align="right">Montant</td></tr>
      <tr>
        <td {td}>{_e(d.get('intitule'))}{f"<br/><span style='color:#777777;font-size:8.5pt;'>{_e(d.get('frais_examen'))}</span>" if d.get('frais_examen') else ""}</td>
        <td {td} align="center">{_e(d.get('duree_heures'))} h</td>
        <td {td} align="right">{_euros(horaire)}</td>
        <td {td} align="right"><b>{_euros(prix)}</b></td>
      </tr>
      <tr><td colspan="3" style="padding:6px;text-align:right;font-size:9.5pt;">Total net de taxes</td><td style="padding:6px;text-align:right;font-size:9.5pt;"><b>{_euros(prix)}</b></td></tr>
      <tr><td colspan="3" style="padding:6px;text-align:right;font-size:9.5pt;">Montant demandé au financeur ({_e(d.get('financeur') or 'à préciser')})</td><td style="padding:6px;text-align:right;font-size:9.5pt;">{_euros(finance)}</td></tr>
      <tr style="background-color:#0a0a0a;"><td colspan="3" style="padding:6px;text-align:right;color:#d4af37;font-size:9.5pt;"><b>Reste à la charge du bénéficiaire</b></td><td style="padding:6px;text-align:right;color:#d4af37;font-size:9.5pt;"><b>{_euros(reste)}</b></td></tr>
    </table>
    <p style="font-size:8pt;color:#777777;margin-top:4px;">TVA non applicable — article 293 B du CGI. Prix ferme pendant la durée de validité du devis.</p>
    {f"<p style='font-size:9pt;margin-top:6px;'><b>Observations :</b> {_e(d.get('observations'))}</p>" if d.get('observations') else ""}

    <p style="font-size:8.5pt;color:#555555;margin-top:8px;">
      La formation débute après accord écrit du financeur. Une convention ou un contrat de formation est établi avant l'entrée en formation ;
      le règlement intérieur, le programme détaillé et les conditions générales sont remis au bénéficiaire.
    </p>

    <table width="100%" style="margin-top:14px;"><tr>
      <td width="50%" style="font-size:9pt;vertical-align:top;">
        <b>Pour l'organisme de formation</b><br/>{o['representant']}<br/>Fait à Épinay-sur-Seine, le {_date_fr(emission)}<br/>
        {_img("signature_cachet_tdl.png", 150)}
      </td>
      <td width="50%" style="font-size:9pt;vertical-align:top;">
        <b>Bon pour accord du bénéficiaire</b><br/>Date et signature, précédées de la mention « Bon pour accord »<br/><br/><br/><br/>
      </td>
    </tr></table>
    <hr/>
    <p style="font-size:7.5pt;color:#999999;text-align:center;">
      {o['nom']} | {o['adresse']} | SIRET {o['siret']} | N° de déclaration d'activité {o['nda']} — cet enregistrement ne vaut pas agrément de l'État.
    </p>
    """

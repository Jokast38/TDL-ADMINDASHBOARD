"""Convention de prestation de services ANNUELLE des formateurs de stages de
récupération de points (demande du 2026-12-02) — reprend le modèle papier du
centre (convention de M. BRUTEL-VUILMET, 09/12/2026) :

1-3. la convention (parties, rappels, cas de stages, objet, obligations,
     planning, durée, déprogrammation, conditions, confidentialité,
     contentieux, « Fait à … » et signatures) ;
4.   annexe « Dates et lieux de stages <année> » : tableau Dates / Lieu /
     BAFM (ou Psychologue), adresses et horaires des lieux, bon pour accord ;
5.   annexe « Tarification <année>, règlement ».

Une convention par formateur et par année : l'annexe ne liste que les dates
de cette année-là.
"""
import io
from typing import List, Optional
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import cm
from reportlab.lib.utils import ImageReader
from reportlab.platypus import (Image, KeepTogether, PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table,
                                TableStyle)

from services.caces_attestation_pdf import LOGO

MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre",
        "novembre", "décembre"]

_BASE = ParagraphStyle("base", fontName="Times-Roman", fontSize=11.5, leading=15)
_S = {
    "titre": ParagraphStyle("titre", parent=_BASE, fontName="Times-Bold", fontSize=14, leading=18, alignment=TA_CENTER),
    "p": _BASE,
    "pc": ParagraphStyle("pc", parent=_BASE, alignment=TA_CENTER),
    "ind": ParagraphStyle("ind", parent=_BASE, leftIndent=1.2 * cm),
    "cell": ParagraphStyle("cell", parent=_BASE, fontSize=10.5, leading=13),
    "cellb": ParagraphStyle("cellb", parent=_BASE, fontName="Times-Bold", fontSize=10.5, leading=13, alignment=TA_CENTER),
    "pied": ParagraphStyle("pied", parent=_BASE, fontSize=10.5, leading=13, alignment=TA_CENTER),
}


def _t(s) -> str:
    return escape(str(s or ""))


def date_longue(iso: str, majuscules: bool = False) -> str:
    """« 09 Décembre 2026 » (comme sur le modèle)."""
    try:
        a, m, j = iso[:10].split("-")
        mois = MOIS[int(m) - 1]
        return f"{j} {mois.upper() if majuscules else mois.capitalize()} {a}"
    except Exception:
        return iso or ""


def date_courte(iso: str) -> str:
    """« 09-12-2026 »."""
    return f"{iso[8:10]}-{iso[5:7]}-{iso[:4]}" if iso and len(iso) >= 10 else (iso or "")


def _image(data: Optional[bytes], max_w: float, max_h: float):
    if not data:
        return Spacer(max_w, max_h)
    try:
        reader = ImageReader(io.BytesIO(data))
        w, h = reader.getSize()
        k = min(max_w / w, max_h / h)
        img = Image(io.BytesIO(data), width=w * k, height=h * k)
        img.hAlign = "LEFT"
        return img
    except Exception:
        return Spacer(max_w, max_h)


def convention_pdf(d: dict, signature: Optional[bytes], cachet: Optional[bytes]) -> bytes:
    """d : annee, centre {nom, siret, adresse, ville, agrement}, directeur
    (« TAFIAL Roddy »), intervenant (« Mr BRUTEL-VUILMET Rémy »), qualite
    (« BAFM » / « Psychologue »), immatriculation, domicile, date_effet (ISO),
    lieu_signature, departements (« de la Seine-Saint-Denis »…),
    sessions [{date_debut, date_fin, lieu_nom, lieu_adresse}],
    lieux [{nom, adresse, horaires}], tarif_ht, nom_court (« BRUTEL-VUILMET Rémy »)."""
    annee = d["annee"]
    centre = d["centre"]
    qui = d["intervenant"]
    qualite = d["qualite"]
    co = "Psychologue" if qualite.upper() == "BAFM" else "BAFM"
    nom_centre = centre["nom"]
    b = lambda s: f"<b>{_t(s)}</b>"  # noqa: E731
    P = lambda s, st="p": Paragraph(s, _S[st])  # noqa: E731

    def pied(canvas, doc):
        canvas.saveState()
        canvas.setFont("Times-Bold", 11)
        canvas.drawCentredString(A4[0] / 2, 2.1 * cm, f"{nom_centre}, {centre['adresse']} {centre['ville'].upper()}")
        canvas.setFont("Times-Roman", 11)
        canvas.drawCentredString(A4[0] / 2, 1.6 * cm, f"Siret n° {centre['siret']}")
        canvas.drawCentredString(A4[0] / 2, 1.1 * cm, f"Agrément Préfectoral : {centre.get('agrement') or ''}")
        try:
            canvas.drawImage(str(LOGO), 2 * cm, A4[1] - 4.3 * cm, width=2.8 * cm, height=2.8 * cm,
                             mask="auto", preserveAspectRatio=True)
        except Exception:
            pass
        canvas.restoreState()

    s: List = []
    sp = lambda h=0.25: s.append(Spacer(1, h * cm))  # noqa: E731

    # ---- Page 1 -------------------------------------------------------
    s += [P(f"Convention de prestation de services {annee}", "titre"), Spacer(1, 0.3 * cm),
          P("Animation de stages de sensibilisation à la sécurité routière.", "titre"), Spacer(1, 0.9 * cm)]
    s.append(P(f"Entre les soussignés : {b(nom_centre)}<br/>Immatriculation: N° {_t(centre['siret'])}<br/>"
               f"Dont le siège social est situé au<br/>{_t(centre['adresse'].upper())}<br/>{_t(centre['ville'])}<br/>"
               f"Représenté par {b('Mr ' + d['directeur'])} son dirigeant d'une part<br/>Et"))
    s.append(P(f"{b(qui)}, {_t(qualite)} immatriculé(e) à l'Insee sous le n°{_t(d['immatriculation'])} "
               f"Domicilié(e) au, {_t(d['domicile'])}<br/>, d'autre part."))
    s.append(P(f"<u>Rappels:</u> {b(qui)} est agréé(e) par le Ministère des transports pour l'animation de stages de "
               f"sensibilisation à la sécurité routière en tant que {_t(qualite)}.<br/>"
               f"La Société {b(nom_centre)} dispense des stages de sensibilisation à la sécurité routière destinés aux "
               "conducteurs infractionnistes dans le cadre de : La loi n°2011-267 du 14/03/2011, art.70 à 87 Du code "
               "de la route pour ses articles :"))
    sp(0.3)
    s.append(P("L 212-1 à L 212-5&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;L 213-1 à L 213-8&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;"
               "L 223-1 à L 223-9", "pc"))
    s.append(P("R 212-1 à R 212-6&nbsp;&nbsp;&nbsp;&nbsp;R 223-1 à R 223-8<br/>Du décret n° 2009-1678 du 29/12/2009<br/>"
               "De l'arrêté du 08/01/2001<br/>De l'arrêté du 25/02/2004<br/>Des arrêtés du 26/06/2012.", "ind"))
    s.append(P("<u>Stages</u> :<br/>"
               "Cas n°1 : stage de sensibilisation à la sécurité routière permettant la récupération maximale de 4 "
               "points de permis par les conducteurs s'étant vu notifier un retrait de points par l'autorité compétente.<br/>"
               "Cas n°2 : stage de sensibilisation à la sécurité routière obligatoire dans le cadre d'un permis "
               "probatoire dont le titulaire a commis une infraction entraînant une perte de 3 points ou plus.<br/>"
               "Cas n°3 : stage de sensibilisation à la sécurité routière dans le cadre de l'alternative à des "
               "poursuites judiciaires et pénales.<br/>"
               "Cas n°4 : stage de sensibilisation à la sécurité routière dans le cadre d'une peine complémentaire "
               "prononcée par le juge."))
    s.append(PageBreak())

    # ---- Page 2 -------------------------------------------------------
    s.append(P(f"<u>Objet de la présente convention</u> :<br/>La Ste {b(nom_centre)} et {b(qui)} se sont accordés sur "
               f"un remplacement de stages pour l'année {annee}.<br/>"
               f"{b(qui)} aura, en sa qualité de {_t(qualite)}, la charge de co-animer les stages qui lui seront "
               f"confiés par la Société {b(nom_centre)} avec un(e) {co}. A ce titre, {b(qui)} a fourni à l'entreprise "
               f"{b(nom_centre)} Une copie de son autorisation d'animer les stages de sensibilisation à la sécurité "
               "routière destinés aux conducteurs infractionnistes qui lui a été délivrée par la préfecture de son "
               f"département de résidence. {b(qui)} s'engageant par la présente à informer dans les plus brefs délais "
               f"l'entreprise {b(nom_centre)} de toute modification concernant cette autorisation d'animer."))
    sp()
    s.append(P(f"<u>Obligations réciproques :</u><br/>1. La Ste {b(nom_centre)} est chargée de l'organisation "
               "administrative (inscription, accueil et contrôle des stagiaires, suivi des dossiers) et matérielle des "
               "stages (salles de stages avec leur équipement : tables, chaises, matériel audiovisuel et informatique, "
               "paper-board, feuilles et stylos…) dans le cadre de la réglementation en vigueur."))
    s.append(P("Ces stages devant obligatoirement se dérouler sur 14 heures réparties sur 2 jours consécutifs et "
               "comprenant au minimum un temps de pause méridien de 45 minutes."))
    s.append(P(f"2. {b(qui)} en sa qualité de {_t(qualite)} est habilité(e) à co-animer avec un(e) {co} et dans ce "
               "cadre il/elle devra : Veiller au respect de la réglementation en vigueur, et dispenser le programme "
               "obligatoire « G2 ». Préparer en amont les stages avec le binôme d'animation afin de bien s'accorder "
               "sur les orientations pédagogiques. Favoriser la co-animation en respectant les échanges.<br/>"
               "-Respecter les objectifs des stages tout en ayant une démarche pédagogique<br/>"
               "-Respecter des séquences (durées, contenus, objectifs, déroulement et bilans)<br/>"
               "-Favoriser l'implication des stagiaires (partage d'avis, de connaissances, d'expériences…)<br/>"
               "-Veiller au respect des groupes de stagiaires (écoute, attention, neutralité…)<br/>"
               "-Respecter le volume horaire indiqué par la réglementation<br/>"
               "-Réaliser, après la fin du stage, un débriefing avec le binôme d'animation afin d'analyser le "
               "déroulement des diverses séquences et s'assurer de leur adéquation avec les objectifs définis."))
    sp()
    s.append(P(f"3. Planning d'intervention :<br/>Les stages de l'année {annee} se dérouleront selon le calendrier "
               "retenu et annexé à la présente convention et dans les lieux retenus et recensés sur le même document.<br/>"
               f"4. Durée et effets de la convention :<br/>La présente convention prend effet ce jour "
               f"{date_longue(d['date_effet'])}."))
    s.append(PageBreak())

    # ---- Page 3 -------------------------------------------------------
    s.append(P("Le cas échéant, une résiliation anticipée ne pourra intervenir que 15 jours après la réception par la "
               "partie défaillante d'une lettre recommandée avec accusé de réception de mise en demeure de retour à la "
               "normale.<br/>5. Déprogrammation de stages :<br/>"
               f"La Ste {b(nom_centre)} aura la possibilité de déprogrammer un stage avec un préavis d'une semaine. "
               "Seul un cas de force majeure justifiera une annulation plus courte : nombre réglementaire de stagiaires "
               "non atteint, défection du co-animateur, salle de formation indisponible du fait du loueur.<br/>"
               "Ces différentes raisons rendant réglementairement impossible la tenue du stage. En cas d'annulation de "
               f"sa part dans un délai inférieur à une semaine, {b(qui)} devra obligatoirement produire un justificatif "
               "d'absence sous 48h.<br/>6. Conditions d'exécution de la convention :<br/>"
               f"En signant la présente convention, {b(qui)} s'engage à : Respecter le planning auquel il/elle s'est "
               f"engagé(e) auprès de la Ste {b(nom_centre)}<br/>Faire connaître dans les plus brefs délais à la Ste "
               f"{b(nom_centre)} toute modification concernant son autorisation d'animer les stages de sensibilisation "
               "à la sécurité routière (suspension ou annulation de celle-ci) et à actualiser celle-ci.<br/>"
               "Être couvert(e) par une assurance en responsabilité civile (attestation à fournir pour la signature de "
               f"cette convention).<br/>En signant la présente convention, {b('Mr ' + d['directeur'])} s'engage à :<br/>"
               "Organiser les stages aux dates convenues dans un des sites agréés par la préfecture "
               f"{_t(d['departements'])} en respectant le calendrier établi et joint à la présente convention.<br/>"
               f"Prévenir dans les plus brefs délais {b(qui)} de tout problème pouvant intervenir quant à "
               "l'organisation d'un stage (agrément, salle…)<br/>7. Confidentialité :<br/>"
               f"La Ste {b(nom_centre)} et {b(qui)} s'obligent réciproquement à une obligation de discrétion et de "
               "confidentialité quant à l'identité des stagiaires ainsi que sur la teneur des informations pouvant être "
               "recueillies dans le cadre de l'animation des stages.<br/>8. Contentieux :<br/>"
               "Tous les éventuels litiges entre les parties seront soumis aux tribunaux compétents de Bobigny (93)."))
    sp(0.5)
    s.append(P(f"Fait à {_t(d['lieu_signature'])} en deux exemplaires le {date_longue(d['date_effet'], True)}."))
    sp(0.6)
    sig_w, sig_h = 6.5 * cm, 2.8 * cm
    s.append(KeepTogether(Table([
        [P(f"{_t(nom_centre)}<br/>{_t(d['directeur'])}"), P(f"{_t(qualite)}<br/>{_t(d['nom_court'])}")],
        [_image(cachet, sig_w, sig_h), _image(signature, sig_w, sig_h)],
    ], colWidths=[9 * cm, 8 * cm], style=TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"),
                                                     ("LEFTPADDING", (0, 0), (-1, -1), 0)]))))
    s.append(PageBreak())

    # ---- Page 4 : annexe dates et lieux --------------------------------
    s += [Spacer(1, 0.6 * cm),
          P(f"Convention de prestation de services {annee}, Animation<br/>de stages de sensibilisation à la sécurité routière.", "titre"),
          Spacer(1, 0.4 * cm), P("Annexe page 4", "titre"), Spacer(1, 0.3 * cm),
          P(f"Dates et lieux de stages {annee}:", "titre"), Spacer(1, 0.6 * cm)]
    rows = [[P(f"Dates {annee}", "cellb"), P("Lieu du stage", "cellb"), P(_t(qualite.upper()), "cellb")]]
    for x in d["sessions"]:
        rows.append([P(f"{date_courte(x['date_debut'])} au {date_courte(x.get('date_fin') or x['date_debut'])}", "cell"),
                     P(f"<b>{_t(x['lieu_nom'])}<br/>{_t(x['lieu_adresse'])}</b>", "cellb"),
                     P(f"<b>{_t(d['nom_court'])}</b>", "cellb")])
    if len(rows) == 1:
        rows.append([P("—", "cell"), P("Aucune date pour le moment", "cell"), P("", "cell")])
    s.append(Table(rows, colWidths=[6.5 * cm, 5 * cm, 5.5 * cm], repeatRows=1, style=TableStyle([
        ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#999999")), ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 6)])))
    sp(0.6)
    s.append(P("Adresses des lieux de stage :"))
    for lieu in d["lieux"]:
        s.append(P(f"{_t(lieu['nom'])},<br/>{_t(lieu['adresse'])}<br/>"
                   f"Horaires : {_t(lieu['horaires'])}", "ind"))
        sp(0.15)
    sp(0.5)
    accord = Table([
        [P("Bon pour accord,"), P("Bon pour accord,")],
        [P(f"Le {date_longue(d['date_effet'])}"), P(f"Le {date_longue(d['date_effet'])}")],
        [P(f"{_t(nom_centre)}<br/>{_t('Mr ' + d['directeur'])}"), P(f"{_t(qualite)}<br/>{_t(qui)}")],
        [_image(cachet, sig_w, sig_h), _image(signature, sig_w, sig_h)],
    ], colWidths=[9 * cm, 8 * cm], style=TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"),
                                                     ("LEFTPADDING", (0, 0), (-1, -1), 0)]))
    s.append(KeepTogether(accord))
    s.append(PageBreak())

    # ---- Page 5 : annexe tarification ----------------------------------
    tarif = d["tarif_ht"]
    tarif_txt = f"{int(tarif)}" if float(tarif).is_integer() else f"{tarif:.2f}".replace(".", ",")
    s += [Spacer(1, 0.6 * cm), P("<b>Convention de prestation de services,</b>"), Spacer(1, 1 * cm),
          P(f"Animation de stages de sensibilisation à la sécurité<br/>routière. Annexe page 2 Tarification {annee}, règlement :", "titre"),
          Spacer(1, 2.5 * cm),
          P("<b><font size=14>1. <u>Tarification par prestation:</u></font></b>"), Spacer(1, 0.4 * cm),
          P(f"{tarif_txt}€ ht pour le stage de 2 jours."), Spacer(1, 0.4 * cm),
          P("<b><font size=13>2. Règlement</font></b> <i>:</i>"),
          P("Règlement par virement sous 15 Jours à partir du soir du 2<super>ème</super> jour du stage, sur "
            "présentation de facture."), Spacer(1, 0.6 * cm)]
    s.append(KeepTogether(Table([
        [P("Bon pour accord,", "pc"), P("Bon pour accord,", "pc")],
        [P(_t("Mr " + d["directeur"]), "pc"), P(_t(qui), "pc")],
        [_image(cachet, sig_w, sig_h), _image(signature, sig_w, sig_h)],
    ], colWidths=[9 * cm, 8 * cm], style=TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"),
                                                     ("ALIGN", (0, 2), (-1, 2), "CENTER")]))))

    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, leftMargin=2 * cm, rightMargin=2 * cm, topMargin=4.6 * cm,
                            bottomMargin=2.8 * cm, title=f"Convention de prestation de services {annee} — {qui}")
    doc.build(s, onFirstPage=pied, onLaterPages=pied)
    return buf.getvalue()

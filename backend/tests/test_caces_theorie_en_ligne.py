"""Théorie CACES en ligne : lien / QR code, le candidat choisit son nom,
répond sans voir son résultat (2026-12-23) ; notification push (plus
d'email), rattrapage et suppression de la copie par le testeur."""
import os
import sys

import pytest
from fastapi import HTTPException

sys.path.insert(0, os.path.join(os.path.dirname(__file__)))
from test_caces_session_flow import TESTEUR, ce, env, run  # noqa: E402,F401
import routers.caces_theorie_en_ligne as tel  # noqa: E402
from services import caces_r489_pdf as r489  # noqa: E402


class _Req:
    headers = {"user-agent": "pytest"}


@pytest.fixture
def online(env, monkeypatch):
    db, today = env
    import services.activity as activity
    import services.suivi_prospects as suivi
    monkeypatch.setattr(activity, "db", db)
    monkeypatch.setattr(suivi, "noter_traitement", lambda entry: None)
    monkeypatch.setattr(tel, "db", db)
    pushes = []

    async def push(ids, title, body, url="/admin"):
        pushes.append({"ids": sorted(ids), "title": title, "body": body})
        return len(ids)
    monkeypatch.setattr(tel, "send_push_to_users", push)
    # Grille officielle (numérotée comme le PDF d'origine) : seule possible en ligne.
    db.caces_theorie_grilles.docs[:] = [{"numero": "1", "questions": r489.official_questions("1")}]
    db.users.docs.append({"id": "anas", "name": "Anas", "admin_caces": True, "email": "anas@x.fr"})
    db.users.docs.append({"id": "f1", "name": "Formateur", "email": "f1@x.fr"})
    run(ce.generate_papers("s1", ce.GenerateIn(grille="1"), TESTEUR))
    return db, pushes


def _bonnes(copie):
    return {r489.qkey(q): bool(q["reponse"]) for q in copie["questions"]}


def test_parcours_candidat_resultat_notification_rattrapage(online):
    db, pushes = online
    with pytest.raises(HTTPException):  # pas de QR avant l'ouverture
        run(tel.qr_code("s1", 12, TESTEUR))
    etat = run(tel.ouvrir_fermer("s1", tel.EnLigneIn(active=True), TESTEUR))
    assert etat["active"] is True and etat["url"].endswith("/caces-theorie/" + db.stages.docs[0]["theorie_en_ligne"]["token"])
    token = db.stages.docs[0]["theorie_en_ligne"]["token"]
    assert run(tel.qr_code("s1", 12, TESTEUR)).body[:4] == b"\x89PNG"
    # L'état de l'examen côté testeur ne donne pas le jeton brut hors de l'URL.
    assert run(ce.session_exam_state("s1", TESTEUR))["theorie_en_ligne"]["url"] == etat["url"]

    page = run(tel.page_candidat(token))
    assert page["active"] and [c["nom"] for c in page["candidats"]] == ["Candidat 1", "Candidat 2"]
    c1 = page["candidats"][0]["copie_id"]
    q = run(tel.commencer(token, tel.CommencerIn(copie_id=c1), _Req()))
    assert len(q["questions"]) == 100 and "reponse" not in q["questions"][0] and q["questions"][0]["enonce"]
    assert any(x["illustration"] for x in q["questions"])
    # Un autre appareil ne reprend pas la copie ; le même, si.
    with pytest.raises(HTTPException) as e:
        run(tel.commencer(token, tel.CommencerIn(copie_id=c1), _Req()))
    assert e.value.status_code == 409
    assert run(tel.commencer(token, tel.CommencerIn(copie_id=c1, cle=q["cle"]), _Req()))["cle"] == q["cle"]
    assert run(tel.page_candidat(token))["candidats"][0]["statut"] == "en_cours"

    copie = next(c for c in db.caces_theorie_copies.docs if c["id"] == c1)
    rep = _bonnes(copie)
    fausses = [r489.qkey(x) for x in copie["questions"][:20]]  # 20 erreurs → 80 % mais thème 1 (15 q.) à 0 %
    for k in fausses:
        rep[k] = not rep[k]
    res = run(tel.soumettre(token, tel.SoumettreIn(copie_id=c1, cle=q["cle"], reponses=rep)))
    # Le candidat n'a aucune information sur sa note.
    assert res == {"ok": True, "nom": "Candidat 1"}
    resultat = next(c for c in db.caces_theorie_copies.docs if c["id"] == c1)["resultat"]
    assert resultat["pct"] == 80.0 and resultat["passed"] is False and resultat["duree_secondes"] is not None
    with pytest.raises(HTTPException) as e:  # pas de deuxième passage
        run(tel.soumettre(token, tel.SoumettreIn(copie_id=c1, cle=q["cle"], reponses=rep)))
    assert e.value.status_code == 409
    # Notification aux testeurs de la session et à l'Admin CACES.
    assert pushes[-1]["ids"] == ["anas", "f1", "t1"] and "Candidat 1" in pushes[-1]["body"]
    assert any(x["action"] == "caces_theorie_en_ligne_soumise" for x in db.activity_log.docs)
    st = run(ce.session_exam_state("s1", TESTEUR))
    cand = next(c for c in st["candidats"] if c["inscription_id"] == "i1")
    assert cand["copie"]["en_ligne"]["soumis_le"] and "cle" not in cand["copie"]["en_ligne"]
    assert cand["copie"]["resultat"]["source"] == "en_ligne"

    # Rattrapage par le testeur sur les réponses cochées en ligne.
    grille = run(ce.copie_grille("s1", c1, TESTEUR))
    assert grille["reponses"] == rep
    numeros = [i for i, x in enumerate(copie["questions"], start=1) if r489.qkey(x) in fausses]
    corr = run(ce.correct_paper("s1", c1, ce.CorrectionIn(reponses=rep, rattrapages=numeros[:10]), TESTEUR))
    assert corr["pct"] == 90.0 and corr["rattrapages"] == numeros[:10] and corr["source"] == "en_ligne"
    assert corr["duree_secondes"] == resultat["duree_secondes"]


def test_suppression_copie(online):
    db, _pushes = online
    run(tel.ouvrir_fermer("s1", tel.EnLigneIn(active=True), TESTEUR))
    token = db.stages.docs[0]["theorie_en_ligne"]["token"]
    c1 = run(tel.page_candidat(token))["candidats"][0]["copie_id"]
    with pytest.raises(HTTPException) as e:  # rien à supprimer
        run(tel.supprimer_passage("s1", c1, TESTEUR))
    assert e.value.status_code == 409
    q = run(tel.commencer(token, tel.CommencerIn(copie_id=c1), _Req()))
    copie = next(c for c in db.caces_theorie_copies.docs if c["id"] == c1)
    sid = copie.get("student_id")
    assert sid
    db.caces_exam_attempts.docs.append({"id": "att1", "student_id": sid, "category": "3", "theorie": None, "pratique": None})
    run(tel.soumettre(token, tel.SoumettreIn(copie_id=c1, cle=q["cle"], reponses=_bonnes(copie))))
    if sid:
        assert any((a.get("theorie") or {}).get("copie_id") == c1 for a in db.caces_exam_attempts.docs if a["student_id"] == sid)
    assert any(d["type"] == "resultat_theorie" for d in db.caces_documents.docs)

    run(tel.supprimer_passage("s1", c1, TESTEUR))
    copie = next(c for c in db.caces_theorie_copies.docs if c["id"] == c1)
    assert copie["resultat"] is None and copie["en_ligne"] is None and copie["questions"]
    # Anti-fraude : rien n'est effacé — PDF marqués « SUPPRIMÉ », copie d'avant archivée.
    pdfs_copie = [d for d in db.caces_documents.docs if d["type"] in ("resultat_theorie", "copie_theorie")]
    assert pdfs_copie and all(d.get("supprime") and d["titre"].startswith("SUPPRIMÉ") for d in pdfs_copie)
    archive = db.caces_suppressions.docs[-1]
    assert archive["type"] == "copie_theorie" and archive["par_name"] == TESTEUR["name"]
    assert archive["objet"]["copie"]["resultat"]["pct"] == 100.0 and archive["objet"]["examens_avant"][0]["theorie"]["passed"]
    log = next(x for x in db.activity_log.docs if x["action"] == "caces_theorie_copie_supprimee")
    assert log["meta"]["archive_id"] == archive["id"] and "100" in log["meta"]["status"]
    if sid:
        assert not any((a.get("theorie") or {}).get("copie_id") == c1 for a in db.caces_exam_attempts.docs if a["student_id"] == sid)
    assert any(x["action"] == "caces_theorie_copie_supprimee" for x in db.activity_log.docs)
    # Le candidat peut repasser l'épreuve.
    assert run(tel.page_candidat(token))["candidats"][0]["statut"] == "a_faire"
    assert run(tel.commencer(token, tel.CommencerIn(copie_id=c1), _Req()))["cle"] != q["cle"]


def test_fermee_et_liberation(online):
    db, _pushes = online
    run(tel.ouvrir_fermer("s1", tel.EnLigneIn(active=True), TESTEUR))
    token = db.stages.docs[0]["theorie_en_ligne"]["token"]
    c1, c2 = [c["copie_id"] for c in run(tel.page_candidat(token))["candidats"]]
    q = run(tel.commencer(token, tel.CommencerIn(copie_id=c1), _Req()))
    run(tel.ouvrir_fermer("s1", tel.EnLigneIn(active=False), TESTEUR))
    assert db.stages.docs[0]["theorie_en_ligne"]["token"] == token  # même lien à la réouverture
    with pytest.raises(HTTPException) as e:  # fermée : on ne commence plus
        run(tel.commencer(token, tel.CommencerIn(copie_id=c2), _Req()))
    assert e.value.status_code == 403
    # Le candidat déjà commencé change d'appareil : le testeur libère la copie.
    run(tel.ouvrir_fermer("s1", tel.EnLigneIn(active=True), TESTEUR))
    run(tel.liberer_copie("s1", c1, TESTEUR))
    q2 = run(tel.commencer(token, tel.CommencerIn(copie_id=c1), _Req()))
    assert q2["cle"] != q["cle"]
    with pytest.raises(HTTPException):
        run(tel.page_candidat("inconnu-inconnu-inconnu"))


def test_suppression_refusee_si_carte_delivree(online):
    db, _pushes = online
    run(tel.ouvrir_fermer("s1", tel.EnLigneIn(active=True), TESTEUR))
    token = db.stages.docs[0]["theorie_en_ligne"]["token"]
    c1 = run(tel.page_candidat(token))["candidats"][0]["copie_id"]
    copie = next(c for c in db.caces_theorie_copies.docs if c["id"] == c1)
    db.caces_exam_attempts.docs.append({"id": "att1", "student_id": copie["student_id"], "category": "3",
                                        "theorie": None, "pratique": {"passed": True, "date": "2026-12-20"}})
    q = run(tel.commencer(token, tel.CommencerIn(copie_id=c1), _Req()))
    run(tel.soumettre(token, tel.SoumettreIn(copie_id=c1, cle=q["cle"], reponses=_bonnes(copie))))
    with pytest.raises(HTTPException) as e:
        run(tel.supprimer_passage("s1", c1, TESTEUR))
    assert e.value.status_code == 409
    assert next(c for c in db.caces_theorie_copies.docs if c["id"] == c1)["resultat"]


def test_formateur_ouvre_et_voit_le_qr(online):
    """Demande d'Anas du 2026-12-23 : le formateur de la session a aussi le
    lien et le QR code ; la correction reste au testeur."""
    from test_caces_session_flow import FORMATEUR
    db, _pushes = online
    assert run(ce.session_exam_state("s1", FORMATEUR))["peut_theorie_en_ligne"] is True
    etat = run(tel.ouvrir_fermer("s1", tel.EnLigneIn(active=True), FORMATEUR))
    assert etat["active"] and etat["ouverte_par"] == FORMATEUR["name"]
    assert run(tel.qr_code("s1", 12, FORMATEUR)).body[:4] == b"\x89PNG"
    with pytest.raises(HTTPException) as e:  # un formateur d'une autre session : non
        run(tel.qr_code("s1", 12, {"id": "f9", "name": "Autre", "role": "animateur", "titre": "Formateur"}))
    assert e.value.status_code == 403
    c1 = db.caces_theorie_copies.docs[0]["id"]
    with pytest.raises(HTTPException) as e:
        run(ce.correct_paper("s1", c1, ce.CorrectionIn(erreurs=[]), FORMATEUR))
    assert e.value.status_code == 403


def test_theorie_hors_copie_modifiable(online):
    """Théorie passée sur papier avant les copies (M. Traoré, 2026-12-23) :
    visible dans l'onglet Théorie et modifiable par le testeur, avec motif,
    archive et journal."""
    from test_caces_session_flow import FORMATEUR
    db, _pushes = online
    db.caces_exam_attempts.docs.append({"id": "att9", "student_id": "u1", "category": "3",
                                        "theorie": {"passed": True, "date": "2026-12-01", "source": "declaration_testeur", "testeur_name": "Anas"},
                                        "pratique": None})
    st = run(ce.session_exam_state("s1", TESTEUR))
    cand = next(c for c in st["candidats"] if c["inscription_id"] == "i1")
    assert cand["theorie_hors_copie"]["source"] == "declaration_testeur" and cand["theorie_hors_copie"]["passed"]
    with pytest.raises(HTTPException) as e:  # motif obligatoire
        run(ce.theorie_manuelle("s1", "i1", ce.TheorieManuelleIn(passed=True, date="2026-12-02", motif=""), TESTEUR))
    assert e.value.status_code == 400
    with pytest.raises(HTTPException) as e:  # le formateur ne la modifie pas
        run(ce.theorie_manuelle("s1", "i1", ce.TheorieManuelleIn(passed=True, date="2026-12-02", motif="papier"), FORMATEUR))
    assert e.value.status_code == 403
    out = run(ce.theorie_manuelle("s1", "i1", ce.TheorieManuelleIn(passed=True, date="2026-12-02", pct=88, motif="Passée sur papier"), TESTEUR))
    att = next(a for a in db.caces_exam_attempts.docs if a["id"] == "att9")
    assert att["theorie"]["date"] == "2026-12-02" and att["theorie"]["pct"] == 88 and att["theorie"]["source"] == "saisie_testeur"
    archive = next(a for a in db.caces_suppressions.docs if a["id"] == out["archive_id"])
    assert archive["type"] == "theorie_modifiee" and archive["objet"]["examens_avant"][0]["theorie"]["date"] == "2026-12-01"
    log = next(x for x in db.activity_log.docs if x["action"] == "caces_theorie_modifiee")
    assert log["meta"]["archive_id"] == out["archive_id"] and "Passée sur papier" in log["meta"]["note"]
    # Carte déjà délivrée : passer la théorie en échec est refusé.
    att["finalized_certificate_id"] = "cert1"
    att["pratique"] = {"passed": True, "date": "2026-12-02"}
    from services.caces import compute_attempt_status
    if compute_attempt_status(att) == "valide":
        with pytest.raises(HTTPException) as e:
            run(ce.theorie_manuelle("s1", "i1", ce.TheorieManuelleIn(passed=False, date="2026-12-02", motif="erreur"), TESTEUR))
        assert e.value.status_code == 409


def _png_data_url():
    import base64
    import pymupdf as fitz
    pix = fitz.Pixmap(fitz.csRGB, fitz.IRect(0, 0, 60, 24), False)
    pix.set_rect(pix.irect, (20, 20, 20))
    return "data:image/png;base64," + base64.b64encode(pix.tobytes("png")).decode()


def test_signature_du_candidat_sur_la_copie_corrigee(online):
    """2026-12-29 (Wilfrid) : le candidat signe à la fin de la théorie (en
    ligne, ou sur l'appareil du testeur pour le papier) ; la signature va
    dans la case « Signature du candidat » de la copie corrigée."""
    import pymupdf as fitz
    db, _pushes = online
    run(tel.ouvrir_fermer("s1", tel.EnLigneIn(active=True), TESTEUR))
    token = db.stages.docs[0]["theorie_en_ligne"]["token"]
    c1, c2 = [c["copie_id"] for c in run(tel.page_candidat(token))["candidats"]]
    q = run(tel.commencer(token, tel.CommencerIn(copie_id=c1), _Req()))
    copie = next(c for c in db.caces_theorie_copies.docs if c["id"] == c1)
    sig = _png_data_url()
    run(tel.soumettre(token, tel.SoumettreIn(copie_id=c1, cle=q["cle"], reponses=_bonnes(copie), signature_data_url=sig)))
    copie = next(c for c in db.caces_theorie_copies.docs if c["id"] == c1)
    assert copie["signature_candidat"]["data_url"] == sig and copie["signature_candidat"]["source"] == "en_ligne"
    avec = fitz.open(stream=ce.copie_corrigee_pdf(copie, {}))[0]
    sans = fitz.open(stream=ce.copie_corrigee_pdf({**copie, "signature_candidat": None}, {}))[0]
    assert len(avec.get_images()) == len(sans.get_images()) + 1 and "Signé le" in avec.get_text()

    # Copie papier : signature prise par le testeur, refusée si ce n'est pas un PNG.
    with pytest.raises(HTTPException) as e:
        run(ce.signer_copie("s1", c2, ce.SignatureCandidatIn(signature_data_url="data:text/plain;base64,AAAA"), TESTEUR))
    assert e.value.status_code == 400
    run(ce.signer_copie("s1", c2, ce.SignatureCandidatIn(signature_data_url=sig), TESTEUR))
    copie2 = next(c for c in db.caces_theorie_copies.docs if c["id"] == c2)
    assert copie2["signature_candidat"]["source"] == "testeur" and copie2["signature_candidat"]["recueillie_par"] == TESTEUR["name"]
    assert run(ce.copie_grille("s1", c2, TESTEUR))["signature_candidat"] == sig
    assert any(x["action"] == "caces_copie_signee" for x in db.activity_log.docs)

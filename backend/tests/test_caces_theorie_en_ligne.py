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

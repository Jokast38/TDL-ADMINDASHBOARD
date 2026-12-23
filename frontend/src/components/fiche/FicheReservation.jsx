// « Réservez votre formation en ligne » (maquette d'Ayoub).
// La demande devient une inscription, comme sur /inscription
// (POST /inscriptions/demande-page, prévu le 14/12 pour ces pages) : type,
// centre, session, financement et participants dans les notes. Permis B, sans
// formation en ligne, reste une demande de rappel. Pour une personne qui finance
// elle-même une formation à prix fixe, un lien propose aussi de payer tout de
// suite sur /inscription (carte ou Klarna), avec la formation, la session et
// la formule déjà choisies.
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "@/lib/api";
import { useUpcomingSessions } from "@/components/UpcomingSessions";
import { trackLead, trackSchedule, newEventId, getFbCookies } from "@/lib/metaPixel";
import {
  CENTRES, centresDe, FINANCEMENTS, MAX_PARTICIPANTS, RESA_FORMATIONS, TEL, TEL_HREF,
  centreDeVille, euros, libelleSession, sessionFiche,
} from "@/components/fiche/ficheConfig";

const PHONE_RE = /^(0[1-9]\d{8}|\+33[1-9]\d{8})$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const VIDE = { name: "", email: "", phone: "", permisYear: "", consent: false };

export default function FicheReservation({ formations, formIdInitial = "vtc", typeInitial }) {
  const [tab, setTab] = useState(formIdInitial);
  const [centre, setCentre] = useState("epinay");
  const [type, setType] = useState(typeInitial || RESA_FORMATIONS[0].types[0].label);
  const [sessionId, setSessionId] = useState("");
  const [financement, setFinancement] = useState(FINANCEMENTS[0]);
  const [participants, setParticipants] = useState(1);
  const [champs, setChamps] = useState(VIDE);
  const [voirTarif, setVoirTarif] = useState(false);
  const [etat, setEtat] = useState("idle");
  const [erreurs, setErreurs] = useState({});
  const typeVoulu = useRef(typeInitial || null);
  const sessionVoulue = useRef(null);
  const tabRef = useRef(tab);
  tabRef.current = tab;

  const groupe = useMemo(() => RESA_FORMATIONS.find((g) => g.id === tab) || RESA_FORMATIONS[0], [tab]);
  const typeSel = groupe.types.find((t) => t.label === type) || groupe.types[0];
  const formation = typeSel.slug ? formations.find((f) => f.slug === typeSel.slug) || null : null;
  const formuleSel = formation && typeSel.formule ? (formation.formules || []).find((x) => x.cle === typeSel.formule) : null;
  const prix = formation ? (formuleSel ? formuleSel.prix : formation.price) || null : typeSel.prix;
  const centresDispo = centresDe(groupe.centres);
  const centreSel = centresDispo.find((c) => c.id === centre) || centresDispo[0];

  // CACES : Creil n'est pas proposé, le centre repasse sur Épinay-sur-Seine.
  useEffect(() => {
    if (!centresDispo.some((c) => c.id === centre)) setCentre(centresDispo[0].id);
  }, [centresDispo, centre]);

  const { sessions: brutes } = useUpcomingSessions(formation?.id);
  const sessions = useMemo(
    () => brutes.filter((s) => centreDeVille(s.lieu_ville)?.id === centre).map(sessionFiche).filter((s) => s.status !== "full"),
    [brutes, centre],
  );

  // Pré-sélection depuis l'URL (?formation=vtc) et depuis les boutons
  // « Réserver » des dates.
  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get("formation");
    if (p && RESA_FORMATIONS.some((g) => g.id === p)) setTab(p);
    const choix = (e) => {
      const { formId, type: t, centre: c, sessionId: s } = e.detail || {};
      if (c && CENTRES.some((x) => x.id === c)) setCentre(c);
      if (s) sessionVoulue.current = s;
      const g = RESA_FORMATIONS.find((x) => x.id === formId);
      if (g) {
        // Même formation : pas de changement d'onglet, le type est posé ici.
        typeVoulu.current = formId === tabRef.current ? null : t || null;
        setTab(formId);
        if (t && g.types.some((x) => x.label === t)) setType(t);
      }
      if (s) setSessionId(s);
    };
    window.addEventListener("tdl:select-formation", choix);
    return () => window.removeEventListener("tdl:select-formation", choix);
  }, []);

  useEffect(() => {
    const voulu = typeVoulu.current;
    typeVoulu.current = null;
    setType(voulu && groupe.types.some((t) => t.label === voulu) ? voulu : groupe.types[0].label);
    setVoirTarif(false);
  }, [groupe]);

  useEffect(() => {
    const voulue = sessionVoulue.current;
    if (voulue && sessions.some((s) => s.id === voulue)) { setSessionId(voulue); sessionVoulue.current = null; return; }
    setSessionId((actuelle) => (sessions.some((s) => s.id === actuelle) ? actuelle : sessions[0]?.id || ""));
  }, [sessions]);

  const sessionSel = sessions.find((s) => s.id === sessionId) || null;
  const maj = (cle) => (e) => setChamps((c) => ({ ...c, [cle]: cle === "consent" ? e.target.checked : e.target.value }));

  const valider = () => {
    const err = {};
    if (champs.name.trim().length < 2) err.name = "Indiquez votre nom et prénom.";
    if (!EMAIL_RE.test(champs.email.trim())) err.email = "E-mail invalide.";
    if (!PHONE_RE.test(champs.phone.replace(/[\s.-]/g, ""))) err.phone = "Numéro de téléphone invalide (ex. 06 12 34 56 78).";
    if (!champs.consent) err.consent = "Merci d'accepter d'être recontacté.";
    setErreurs(err);
    return Object.keys(err).length === 0;
  };

  const envoyer = async (e) => {
    e.preventDefault();
    if (!valider()) return;
    setEtat("sending");
    const [prenom, ...reste] = champs.name.trim().split(/\s+/);
    const intitule = formation?.title || groupe.title;
    try {
      const eventId = newEventId();
      trackLead({ content_name: "fiche_formation", value: prix || undefined, currency: "EUR" }, eventId);
      trackSchedule({ content_name: intitule });
      const session = sessionSel ? libelleSession(sessionSel) : "Je ne sais pas encore";
      if (typeSel.slug) {
        // Inscription comme sur /inscription (routers/demandes_pages.py).
        await api.post("/inscriptions/demande-page", {
          formation: groupe.id, formation_title: intitule, type: typeSel.label, centre, session,
          financement, participants, permis_year: champs.permisYear || null,
          name: champs.name.trim(), email: champs.email.trim(), phone: champs.phone.trim(),
          price_estimate: prix ? prix * participants : null, source_url: window.location.href,
        });
      } else {
        // Permis B : pas de formation en ligne, simple demande de rappel.
        await api.post("/callback-requests", {
          prenom, nom: reste.join(" "), telephone: champs.phone.trim(), email: champs.email.trim(),
          interest: groupe.interest, session: `${intitule} — ${session}`, center: centreSel.label,
          message: [`Financement envisagé : ${financement}`, `Participants : ${participants}`,
            champs.permisYear && `Permis B obtenu en ${champs.permisYear}`].filter(Boolean).join(" · "),
          source: "fiche_formation", page_url: window.location.href, event_id: eventId, ...getFbCookies(),
        });
      }
      setEtat("sent");
    } catch {
      setEtat("error");
    }
  };

  const recommencer = () => { setChamps(VIDE); setParticipants(1); setVoirTarif(false); setEtat("idle"); setErreurs({}); };

  const paiementPossible = !!formation && !!prix && !typeSel.externe && participants === 1 && financement === "Personnel";
  const lienPaiement = paiementPossible
    ? `/inscription?formation=${formation.id}${sessionSel ? `&session=${sessionSel.id}` : ""}${typeSel.formule ? `&formule=${typeSel.formule}` : ""}`
    : null;

  return (
    <section id="reservation" className="tdl-resa" aria-labelledby="tdl-resa-title">
      <div className="tdl-resa__wrap">
        <p className="tdl-eyebrow tdl-center">Inscription en ligne</p>
        <h2 id="tdl-resa-title" className="tdl-h2 tdl-center">Réservez votre formation en ligne</h2>
        <p className="tdl-resa__intro">
          Choisissez votre formation, votre centre et votre session : un conseiller confirme votre place et vous accompagne pour le dossier ANTS.
        </p>
        <div className="tdl-resa__card">
          {etat === "sent" ? (
            <div className="tdl-resa__done" role="status" data-testid="fiche-resa-envoyee">
              <div className="tdl-resa__check" aria-hidden="true">
                <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#0A0A0A" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>
              </div>
              <h3>Demande envoyée !</h3>
              <p>Un conseiller TDL Formation vous rappelle sous 24h ouvrées pour confirmer votre place en {formation?.title || groupe.title}.</p>
              <button type="button" className="tdl-btn tdl-btn--outline" onClick={recommencer}>Nouvelle demande</button>
            </div>
          ) : (
            <form onSubmit={envoyer} noValidate className="tdl-resa__form" data-testid="fiche-resa-form">
              <fieldset className="tdl-field">
                <legend className="tdl-label">Formation *</legend>
                <div className="tdl-seg tdl-seg--tabs">
                  {RESA_FORMATIONS.map((g) => (
                    <button key={g.id} type="button" aria-pressed={g.id === tab} className={g.id === tab ? "is-active" : ""} onClick={() => setTab(g.id)}>{g.tab}</button>
                  ))}
                </div>
              </fieldset>
              <div className="tdl-grid tdl-grid--3">
                <fieldset className="tdl-field">
                  <legend className="tdl-label">Centre *</legend>
                  <div className="tdl-seg tdl-seg--centre">
                    {centresDispo.map((c) => (
                      <button key={c.id} type="button" aria-pressed={c.id === centre} className={c.id === centre ? "is-active" : ""} onClick={() => setCentre(c.id)}>{c.label}</button>
                    ))}
                  </div>
                </fieldset>
                <label className="tdl-field">
                  <span className="tdl-label">Type de formation *</span>
                  <select value={typeSel.label} onChange={(e) => setType(e.target.value)} data-testid="fiche-resa-type">
                    {groupe.types.map((t) => <option key={t.label}>{t.label}</option>)}
                  </select>
                </label>
                <label className="tdl-field">
                  <span className="tdl-label">Session souhaitée *</span>
                  <select value={sessionId} onChange={(e) => setSessionId(e.target.value)} data-testid="fiche-resa-session">
                    {sessions.map((s) => <option key={s.id} value={s.id}>{libelleSession(s)}</option>)}
                    <option value="">Je ne sais pas encore</option>
                  </select>
                </label>
              </div>
              <div className="tdl-grid tdl-grid--3">
                <label className="tdl-field">
                  <span className="tdl-label">Permis B obtenu en</span>
                  <input type="text" inputMode="numeric" maxLength={4} placeholder="Ex. 2019" value={champs.permisYear} onChange={maj("permisYear")} />
                </label>
                <label className="tdl-field">
                  <span className="tdl-label">Financement</span>
                  <select value={financement} onChange={(e) => setFinancement(e.target.value)}>
                    {FINANCEMENTS.map((f) => <option key={f}>{f}</option>)}
                  </select>
                </label>
                <div className="tdl-field">
                  <span className="tdl-label" id="tdl-part-label">Participants (max {MAX_PARTICIPANTS})</span>
                  <div className="tdl-stepper" role="group" aria-labelledby="tdl-part-label">
                    <button type="button" aria-label="Retirer un participant" onClick={() => setParticipants((n) => Math.max(1, n - 1))}>−</button>
                    <span aria-live="polite">{participants}</span>
                    <button type="button" aria-label="Ajouter un participant" onClick={() => setParticipants((n) => Math.min(MAX_PARTICIPANTS, n + 1))}>+</button>
                  </div>
                </div>
              </div>
              <div className="tdl-resa__price">
                <button type="button" className="tdl-btn tdl-btn--outline" onClick={() => setVoirTarif(true)}>Voir le tarif</button>
                {voirTarif && (
                  <div key={`${tab}-${type}-${participants}`} className="tdl-resa__estimate" aria-live="polite">
                    <span>{formation?.title || groupe.title} · {centreSel.label} · {participants} participant(s)</span>
                    <strong>{prix ? `${euros(prix * participants)} TTC` : "Sur devis"}</strong>
                  </div>
                )}
              </div>
              {typeSel.externe ? (
                <p className="tdl-resa__note">
                  La formule Silver se suit sur notre plateforme partenaire.{" "}
                  <a className="tdl-btn tdl-btn--gold tdl-resa__submit" href={typeSel.externe} target="_blank" rel="noopener noreferrer">Accéder à la formule Silver</a>
                </p>
              ) : (
                <>
                  <div className="tdl-grid tdl-grid--3">
                    <label className="tdl-field">
                      <span className="tdl-label">Nom et prénom *</span>
                      <input type="text" autoComplete="name" placeholder="Jean Dupont" value={champs.name} onChange={maj("name")} aria-invalid={!!erreurs.name} />
                      {erreurs.name && <small className="tdl-error">{erreurs.name}</small>}
                    </label>
                    <label className="tdl-field">
                      <span className="tdl-label">E-mail *</span>
                      <input type="email" autoComplete="email" placeholder="jean.dupont@email.fr" value={champs.email} onChange={maj("email")} aria-invalid={!!erreurs.email} />
                      {erreurs.email && <small className="tdl-error">{erreurs.email}</small>}
                    </label>
                    <label className="tdl-field">
                      <span className="tdl-label">Téléphone *</span>
                      <input type="tel" autoComplete="tel" placeholder="06 12 34 56 78" value={champs.phone} onChange={maj("phone")} aria-invalid={!!erreurs.phone} />
                      {erreurs.phone && <small className="tdl-error">{erreurs.phone}</small>}
                    </label>
                  </div>
                  <label className="tdl-consent">
                    <input type="checkbox" checked={champs.consent} onChange={maj("consent")} />
                    <span>J'accepte que TDL Formation me recontacte au sujet de ma demande (<Link to="/politique-de-confidentialite">politique de confidentialité</Link>).</span>
                  </label>
                  {erreurs.consent && <small className="tdl-error tdl-center">{erreurs.consent}</small>}
                  {etat === "error" && (
                    <p className="tdl-error tdl-center" role="alert">Une erreur est survenue. Réessayez ou appelez le <a href={`tel:${TEL_HREF}`}>{TEL}</a>.</p>
                  )}
                  <button type="submit" className="tdl-btn tdl-btn--gold tdl-resa__submit" disabled={etat === "sending"} data-testid="fiche-resa-envoyer">
                    {etat === "sending" ? "Envoi en cours…" : "Envoyer ma demande d'inscription"}
                  </button>
                  <p className="tdl-resa__note">Sans engagement · Réponse sous 24h ouvrées · Ou appelez le <a href={`tel:${TEL_HREF}`}>{TEL}</a></p>
                  {lienPaiement && (
                    <p className="tdl-resa__note" data-testid="fiche-resa-payer">
                      Vous préférez réserver tout de suite ? <Link to={lienPaiement}>Payer en ligne : carte, ou en 3 ou 4 fois avec Klarna →</Link>
                    </p>
                  )}
                </>
              )}
            </form>
          )}
        </div>
      </div>
    </section>
  );
}

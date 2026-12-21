// « Nos prochaines dates de formation » (maquette d'Ayoub), avec les vraies
// sessions de l'agenda. « Réserver » pré-remplit le formulaire de
// réservation plus bas (formation, centre, session).
import { useState } from "react";
import { CENTRES, libelleSession, TEL } from "@/components/fiche/ficheConfig";

const STATUTS = {
  open: { label: "Places disponibles", cls: "is-open" },
  few: { label: "Dernières places", cls: "is-few" },
  tbc: { label: "Sous réserve", cls: "is-tbc" },
  full: { label: "Complet", cls: "is-full" },
};

// Le stage de points a plus de 200 dates à venir : on n'en montre que
// DATES_VISIBLES par centre, le reste derrière « Voir les autres dates ».
const DATES_VISIBLES = 6;

const aujourdhui = () => new Date().toISOString().slice(0, 10);
const aVenir = (liste = []) => liste.filter((s) => !s.endISO || s.endISO >= aujourdhui());
const enCours = (s) => !!(s.startISO && s.startISO < aujourdhui());
const creneau = (heures) => {
  const h = parseInt(String(heures || "").slice(0, 2), 10);
  return Number.isNaN(h) ? null : h >= 17 ? "Cours du soir" : "En journée";
};

export function choisirSession(detail) {
  window.dispatchEvent(new CustomEvent("tdl:select-formation", { detail }));
  document.getElementById("reservation")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

export default function FicheDates({ sessions, heures, formId, formType, chargement }) {
  const [ouverts, setOuverts] = useState({});
  if (chargement) return <p className="tdl-fp__fin-cta">Chargement des prochaines dates…</p>;
  if (CENTRES.every((c) => !aVenir(sessions[c.id]).length)) {
    return (
      <p className="tdl-fp__fin-cta">
        Les prochaines dates vous sont communiquées par un conseiller : appelez le {TEL} ou envoyez votre demande ci-dessous.
      </p>
    );
  }
  return (
    <div className="tdl-dates">
      {CENTRES.filter((c) => aVenir(sessions[c.id]).length).map((c) => {
        const liste = aVenir(sessions[c.id]);
        const prochaine = liste.findIndex((s) => s.status !== "full" && !enCours(s));
        // Toujours montrer la prochaine session réservable, même au-delà de la limite.
        const limite = ouverts[c.id] ? liste.length : Math.max(DATES_VISIBLES, prochaine + 1);
        const cachees = liste.length - limite;
        return (
          <div key={c.id} className="tdl-dates__col">
            <div className="tdl-dates__head">
              <span className="tdl-dates__pin" aria-hidden="true">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 21s7-6.2 7-12a7 7 0 0 0-14 0c0 5.8 7 12 7 12z" /><circle cx="12" cy="9" r="2.5" />
                </svg>
              </span>
              <div>
                <h3>{c.city} <small>({c.postalCode.slice(0, 2)})</small></h3>
                <p>{heures}</p>
              </div>
            </div>
            <ol className="tdl-dates__list">
              {liste.slice(0, limite).map((s, i) => {
                const demarree = enCours(s);
                const statut = demarree ? { label: "En cours", cls: "is-tbc" } : STATUTS[s.status] || null;
                const estProchaine = i === prochaine;
                const slot = creneau(s.hours);
                return (
                  <li key={s.id || `${s.start}-${i}`} style={{ "--d": i }}
                    className={`tdl-dates__row${estProchaine ? " is-next" : ""}${s.status === "full" ? " is-disabled" : ""}${demarree ? " is-running" : ""}`}>
                    <span className="tdl-dates__arrow" aria-hidden="true">»</span>
                    <span className="tdl-dates__when">
                      {estProchaine && <em>Prochaine session</em>}
                      Du <b>{s.start}</b> au <b>{s.end}</b>
                      {s.hours && <span className="tdl-dates__hours">{s.hours}</span>}
                    </span>
                    <span className="tdl-dates__tags">
                      {slot && <span className={`tdl-dates__slot${slot === "Cours du soir" ? " is-evening" : ""}`}>{slot}</span>}
                      {statut && <span className={`tdl-dates__status ${statut.cls}`}>{statut.label}</span>}
                    </span>
                    <button type="button" className="tdl-dates__book" disabled={s.status === "full" || demarree}
                      aria-label={`Réserver la session ${libelleSession(s).toLowerCase()} à ${c.city}`}
                      onClick={() => choisirSession({ formId, type: formType, centre: c.id, sessionId: s.id })}>
                      Réserver
                    </button>
                  </li>
                );
              })}
            </ol>
            {cachees > 0 && (
              <button type="button" className="tdl-btn tdl-btn--outline tdl-dates__more" data-testid={`dates-plus-${c.id}`}
                onClick={() => setOuverts((o) => ({ ...o, [c.id]: true }))}>
                Voir {cachees > 1 ? `les ${cachees} autres dates` : "l'autre date"}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

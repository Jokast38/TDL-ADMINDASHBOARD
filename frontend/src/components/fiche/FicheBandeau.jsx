// Bandeau noir du haut de page : texte et style de la maquette d'Ayoub, en
// version défilante comme le bandeau d'origine du site (2026-12-21).
// Le contenu est doublé pour boucler sans à-coup ; la copie est masquée
// aux lecteurs d'écran. Le défilement s'arrête au survol et quand
// l'utilisateur a demandé moins d'animations.
import { TEL, TEL_HREF } from "@/components/fiche/ficheConfig";
import "@/styles/tdl-header.css";

const Horloge = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" />
  </svg>
);
const Repere = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 21s7-6.2 7-12a7 7 0 0 0-14 0c0 5.8 7 12 7 12z" /><circle cx="12" cy="9" r="2.5" />
  </svg>
);
const Combine = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z" />
  </svg>
);

// Les 3 informations sont répétées 3 fois par groupe : un groupe reste plus
// large que l'écran, même en grand écran, donc jamais de trou dans la boucle.
const REPETITIONS = [0, 1, 2];

function Contenu({ copie }) {
  return (
    <div className="tdl-topbar__group" aria-hidden={copie || undefined}>
      {REPETITIONS.map((i) => {
        const cache = copie || i > 0;
        return [
          <span key={`h${i}`} aria-hidden={cache || undefined}><Horloge /> Lun–Ven 9h–18h · Sam 10h–17h</span>,
          <span key={`c${i}`} aria-hidden={cache || undefined}><Repere /> Épinay-sur-Seine (93) &amp; Creil (60)</span>,
          <a key={`t${i}`} href={`tel:${TEL_HREF}`} tabIndex={cache ? -1 : undefined} aria-hidden={cache || undefined}><Combine /> {TEL}</a>,
        ];
      })}
    </div>
  );
}

export default function FicheBandeau() {
  return (
    <div className="tdl-topbar tdl-topbar--defile" data-testid="tdl-bandeau">
      <div className="tdl-topbar__track">
        <Contenu />
        <Contenu copie />
      </div>
    </div>
  );
}

// Bloc « Nos centres » avec la carte stylisée Oise / Île-de-France
// (maquette d'Ayoub) : les points s'allument tour à tour.
import { useEffect, useRef, useState } from "react";

const POINTS = [
  { name: "Épinay-sur-Seine", type: "centre", lat: 48.955, lng: 2.309 },
  { name: "Paris", type: "ville", lat: 48.857, lng: 2.352 },
  { name: "Cergy", type: "ville", lat: 49.036, lng: 2.076 },
  { name: "Creil", type: "centre", lat: 49.259, lng: 2.474 },
  { name: "Versailles", type: "ville", lat: 48.805, lng: 2.13 },
  { name: "Sarcelles", type: "ville", lat: 48.997, lng: 2.378 },
  { name: "Senlis", type: "ville", lat: 49.207, lng: 2.586 },
  { name: "Créteil", type: "ville", lat: 48.79, lng: 2.455 },
];
const CADRE = { minLat: 48.62, maxLat: 49.42, minLng: 1.88, maxLng: 2.92 };
const position = (p) => ({
  left: `${((p.lng - CADRE.minLng) / (CADRE.maxLng - CADRE.minLng)) * 100}%`,
  top: `${((CADRE.maxLat - p.lat) / (CADRE.maxLat - CADRE.minLat)) * 100}%`,
});
const mouvementReduit = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

export default function FicheReseau({ kicker = "Nos centres", title, children, primary, secondary }) {
  const [actif, setActif] = useState(0);
  const [survol, setSurvol] = useState(false);
  const minuterie = useRef(null);

  useEffect(() => {
    if (survol || mouvementReduit()) return undefined;
    minuterie.current = setInterval(() => setActif((i) => (i + 1) % POINTS.length), 2200);
    return () => clearInterval(minuterie.current);
  }, [survol]);

  const p = POINTS[actif];
  const choisir = (i) => { setSurvol(true); setActif(i); };

  return (
    <section className="tdl-net" aria-labelledby="tdl-net-title">
      <div className="tdl-container tdl-net__in">
        <div className="tdl-net__visual" onMouseLeave={() => setSurvol(false)}>
          <div className="tdl-net__circle">
            <div className="tdl-net__area">
              <svg className="tdl-net__shape" viewBox="0 0 400 400" aria-hidden="true">
                <path className="tdl-net__land" d="M70 52 C85 38 110 40 130 40 C150 40 170 52 190 50 C210 48 228 31 250 30 C272 29 302 37 320 46 C338 55 355 68 360 82 C365 96 348 113 350 128 C352 143 367 155 374 172 C381 189 391 211 390 232 C389 253 380 280 370 300 C360 320 347 336 330 350 C313 364 290 379 268 382 C246 385 219 369 196 370 C173 371 150 391 130 388 C110 385 91 368 76 352 C61 336 48 313 40 292 C32 271 24 245 26 226 C28 207 48 193 50 176 C52 159 35 143 38 122 C41 101 55 66 70 52 Z" />
                <path className="tdl-net__border" d="M40 150 C53 152 93 166 120 164 C147 162 173 141 200 140 C227 139 254 158 282 160 C310 162 354 152 368 150" />
                <path className="tdl-net__river" d="M30 262 C 90 250, 130 270, 170 262 S 240 236, 270 258 S 330 290, 388 270" />
                <text x="96" y="96" className="tdl-net__region">OISE</text>
                <text x="236" y="350" className="tdl-net__region">ÎLE-DE-FRANCE</text>
              </svg>
              {POINTS.map((pt, i) => (
                <button key={pt.name} type="button" className={`tdl-net__dot is-${pt.type}${i === actif ? " is-active" : ""}`} style={position(pt)}
                  onMouseEnter={() => choisir(i)} onFocus={() => choisir(i)} onClick={() => choisir(i)}
                  aria-label={pt.type === "centre" ? `Centre TDL Formation de ${pt.name}` : `${pt.name}, ville desservie`} />
              ))}
              <div className={`tdl-net__label is-${p.type}`} style={position(p)} aria-live="polite">
                <span key={p.name}>{p.type === "centre" && <small>Centre TDL</small>}{p.name}</span>
              </div>
            </div>
          </div>
          <ul className="tdl-net__legend">
            <li><span className="tdl-net__key is-centre" />Centre TDL Formation</li>
            <li><span className="tdl-net__key is-ville" />Villes desservies</li>
          </ul>
        </div>
        <div className="tdl-net__text">
          <p className="tdl-eyebrow">{kicker}</p>
          <h2 id="tdl-net-title" className="tdl-net__title">{title}</h2>
          {children}
          <div className="tdl-actions">
            <a className="tdl-btn tdl-btn--gold" href={primary.href}>{primary.label}</a>
            <a className="tdl-btn tdl-btn--outline" href={secondary.href}>{secondary.label}</a>
          </div>
        </div>
      </div>
    </section>
  );
}

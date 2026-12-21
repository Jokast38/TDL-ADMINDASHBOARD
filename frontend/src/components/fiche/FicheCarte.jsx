// Carte Google Maps des deux centres (maquette d'Ayoub).
import { useState } from "react";
import { CENTRES } from "@/components/fiche/ficheConfig";

const VUE_GENERALE = { lat: 49.1, lng: 2.4, zoom: 9 };

const urlCarte = (vue) => {
  if (vue === "all") return `https://maps.google.com/maps?ll=${VUE_GENERALE.lat},${VUE_GENERALE.lng}&z=${VUE_GENERALE.zoom}&t=m&output=embed`;
  const c = CENTRES.find((x) => x.id === vue);
  return `https://maps.google.com/maps?q=${encodeURIComponent(c.mapQuery)}&z=13&output=embed`;
};
const urlItineraire = (c) => `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(c.mapQuery)}`;

export default function FicheCarte({ title = "Nos centres sur la carte" }) {
  const [vue, setVue] = useState("all");
  const onglets = [{ id: "all", label: "Les 2 centres" }, ...CENTRES.map((c) => ({ id: c.id, label: c.label }))];
  return (
    <div className="tdl-map">
      <div className="tdl-map__head">
        <h3>{title}</h3>
        <div className="tdl-map__tabs" role="group" aria-label="Choisir la vue de la carte">
          {onglets.map((o) => (
            <button key={o.id} type="button" aria-pressed={vue === o.id} className={vue === o.id ? "is-active" : ""} onClick={() => setVue(o.id)}>
              {o.label}
            </button>
          ))}
        </div>
      </div>
      <div className="tdl-map__grid">
        <div className="tdl-map__frame">
          <iframe key={vue} title={`Carte Google Maps : ${onglets.find((o) => o.id === vue).label}`} src={urlCarte(vue)}
            loading="lazy" referrerPolicy="no-referrer-when-downgrade" allowFullScreen />
        </div>
        <ul className="tdl-map__list">
          {CENTRES.map((c) => (
            <li key={c.id} className={vue === c.id ? "is-active" : ""}>
              <button type="button" className="tdl-map__centre" onClick={() => setVue(c.id)} aria-label={`Afficher ${c.name} sur la carte`}>
                <span className="tdl-map__dot" aria-hidden="true" />
                <span>
                  <b>{c.name}</b>
                  <span>{c.address}, {c.postalCode} {c.city}</span>
                  <span>{c.hours}</span>
                </span>
              </button>
              <a className="tdl-map__route" href={urlItineraire(c)} target="_blank" rel="noopener noreferrer">Itinéraire →</a>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

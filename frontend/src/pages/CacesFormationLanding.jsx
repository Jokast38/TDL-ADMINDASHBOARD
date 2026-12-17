import { useEffect, useRef } from "react";
import { setPageMeta } from "@/lib/seo";
import { Button } from "@/components/ui/button";
import GoogleReviewsCarousel from "@/components/GoogleReviewsCarousel";
import SiteFooter from "@/components/SiteFooter";
import { useReveal } from "@/hooks/useReveal";
import { trackViewContent } from "@/lib/metaPixel";
import Kit from "@/components/StageLandingPage";
import FormationBookingWidget from "@/components/FormationBookingWidget";
import SideRail from "@/components/SideRail";
import {
  CaretRight, ShieldCheck, CalendarBlank, Certificate, Truck,
} from "@phosphor-icons/react";
import ChatWidget from "@/components/ChatWidget";
import ContactBubble from "@/components/ContactBubble";

const { TopBar, StageNav, FeatureStrip, StepsSection, TrustBar, FaqGrid, GOLD } = Kit;

const FEATURES = [
  { icon: ShieldCheck, label: "Toutes catégories CACES" },
  { icon: CalendarBlank, label: "Théorie & pratique" },
  { icon: Truck, label: "Chariots, nacelles, grues" },
  { icon: Certificate, label: "Épinay-sur-Seine (93)" },
];

const MODULES = [
  { n: "01", title: "Réglementation & sécurité", desc: "Cadre réglementaire des équipements de travail, responsabilités de l'opérateur et prévention des risques." },
  { n: "02", title: "Technologie de l'engin", desc: "Fonctionnement, organes de sécurité, vérifications avant/après utilisation selon la catégorie visée." },
  { n: "03", title: "Conduite en sécurité", desc: "Prise en main, manœuvres, gestes et postures, circulation sur site et zones à risque." },
  { n: "04", title: "Préparation à l'examen", desc: "Entraînement au test théorique (QCM) et aux épreuves pratiques du CACES." },
];

const STEPS = [
  { title: "Choisir sa catégorie", desc: "Chariots, nacelles élévatrices, grues... selon votre métier et votre projet professionnel." },
  { title: "Suivre la théorie", desc: "Réglementation, technologie de l'engin et prévention des risques." },
  { title: "S'entraîner à la pratique", desc: "Manœuvres encadrées sur engin, en conditions réelles." },
  { title: "Passer les tests CACES", desc: "Épreuves théorique et pratique avec un testeur certifié." },
];

const FAQ = [
  { q: "Qu'est-ce que le CACES ?", a: "Le CACES (Certificat d'Aptitude à la Conduite En Sécurité) atteste qu'un salarié a les connaissances et savoir-faire nécessaires pour conduire un équipement de travail en sécurité (chariot, nacelle, grue...)." },
  { q: "Quelles catégories de CACES R489 proposez-vous ?", a: "Les catégories 1B (gerbeur à conducteur porté), 3 (chariot élévateur frontal jusqu'à 6 tonnes) et 5 (chariot à mât rétractable), au choix, à notre centre d'Épinay-sur-Seine (93)." },
  { q: "Combien coûte le CACES R489 ?", a: "790 € pour une catégorie au choix, ou 1 190 € pour les 3 catégories 1B + 3 + 5 au lieu de 2 370 €, soit 1 180 € d'économie. Le recyclage (renouvellement) est à 890 €." },
  { q: "Le CACES est-il obligatoire pour conduire un chariot ou une nacelle ?", a: "L'employeur doit s'assurer que le salarié dispose d'une autorisation de conduite, généralement délivrée sur la base d'un CACES en cours de validité, en plus d'une aptitude médicale." },
  { q: "Quelle est la durée de validité d'un CACES ?", a: "La durée de validité dépend de la catégorie d'équipement (généralement 5 ans pour les chariots et les nacelles, 10 ans pour certaines grues) — un recyclage est nécessaire avant expiration." },
  { q: "Le CACES est-il finançable ?", a: "Plusieurs solutions peuvent être envisagées selon votre situation : employeur, OPCO, France Travail ou financement personnel." },
  { q: "Où se déroule la formation CACES ?", a: "Notre formation CACES se déroule exclusivement à notre centre d'Épinay-sur-Seine, en Seine-Saint-Denis (93)." },
];


export default function CacesFormationLanding() {
  const formRef = useRef(null);
  const revealRef = useReveal();

  useEffect(() => {
    setPageMeta({
      title: "Formation CACES 93 — Épinay-sur-Seine | TDL Formation",
      description: "Formation CACES (chariots, nacelles, grues) à Épinay-sur-Seine (93) : théorie, pratique, financement. Centre agréé Qualiopi.",
      path: "/formation-caces",
    });
  }, []);

  const scrollToForm = () => {
    trackViewContent({ content_name: "formation_caces" });
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div className="min-h-screen bg-white" data-testid="caces-landing-page" ref={revealRef}>
      <TopBar />
      <SideRail centresHref="#programme" brochureHref="/doc/calendrier_examens_2026.pdf" contactHref="#contact" />
      <StageNav ctaLabel="Demander un devis" ctaHref="#contact" />

      {/* Hero */}
      <section className="bg-white">
        <div className="max-w-7xl mx-auto px-6 lg:px-8 py-14 lg:py-20 grid lg:grid-cols-2 gap-10 items-center">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest mb-3" style={{ color: GOLD }}>
              Toutes catégories · Seine-Saint-Denis (93)
            </p>
            <h1 className="font-display text-4xl sm:text-5xl lg:text-[3.4rem] font-extrabold tracking-tight leading-[0.95] uppercase">
              Formation <span style={{ color: GOLD }}>CACES</span><br />à Épinay-sur-Seine
            </h1>
            <p className="text-gray-500 max-w-md mt-5">
              Chariots, nacelles, grues : préparez votre CACES avec un accompagnement complet, de la théorie à la pratique, à notre centre d'Épinay-sur-Seine (93).
            </p>
            <div className="flex flex-wrap gap-3 mt-8">
              <Button onClick={scrollToForm} style={{ backgroundColor: GOLD }} className="text-black font-bold uppercase text-xs tracking-wide">
                Recevoir le programme <CaretRight size={12} className="ml-1" weight="bold" />
              </Button>
              <a href="#programme">
                <Button variant="outline" className="font-bold uppercase text-xs tracking-wide">Voir le programme</Button>
              </a>
            </div>
          </div>
          <div className="relative">
            <div className="relative aspect-[4/3] overflow-hidden bg-black" style={{ clipPath: "polygon(22% 0, 100% 0, 100% 100%, 0 100%, 0 32%)" }}>
              <img src="https://images.unsplash.com/photo-1532635026-d12867005472?w=800" alt="Formation CACES" className="w-full h-full object-cover" loading="eager" />
              <div className="absolute inset-0 bg-gradient-to-t from-black/40 via-transparent to-black/10" />
            </div>
          </div>
        </div>
      </section>

      <FeatureStrip items={FEATURES} />

      {/* Programme */}
      <section id="programme" className="py-16 lg:py-20 bg-gray-50">
        <div className="max-w-7xl mx-auto px-6 lg:px-8">
          <p className="text-xs font-bold uppercase tracking-widest mb-2" style={{ color: GOLD }}>Contenu pédagogique</p>
          <h2 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight mb-10 max-w-xl">
            Un programme pensé pour l'examen et le terrain.
          </h2>
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-6">
            {MODULES.map((m) => (
              <div key={m.n} className="bg-white border border-gray-200 rounded-md p-6" data-reveal>
                <span className="font-display text-3xl font-extrabold text-gray-300">{m.n}</span>
                <h3 className="font-bold text-sm mt-2 mb-1">{m.title}</h3>
                <p className="text-sm text-gray-500 leading-relaxed">{m.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Offre R489 (2026-12-17) : 1 catégorie 790 € / pack 3 catégories 1 190 €.
          Prix repris de la fiche formation « CACES R489 » : à changer aux deux endroits. */}
      <section id="tarifs" className="py-16 lg:py-20 bg-white" data-testid="caces-offre">
        <div className="max-w-5xl mx-auto px-6 lg:px-8">
          <p className="text-xs font-bold uppercase tracking-widest mb-2" style={{ color: GOLD }}>CACES® R489 · catégories 1B, 3 et 5</p>
          <h2 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight mb-3 max-w-2xl">
            1 catégorie ou les 3 : à vous de choisir.
          </h2>
          <p className="text-gray-500 max-w-2xl mb-10">
            Catégories 1B (gerbeur à conducteur porté), 3 (chariot élévateur frontal jusqu'à 6 t) et 5 (chariot à mât rétractable).
            3 jours de formation théorique et pratique, tests le dernier jour.
          </p>
          <div className="grid md:grid-cols-2 gap-6">
            <div className="border border-gray-200 rounded-md p-6 flex flex-col" data-reveal>
              <p className="font-bold text-sm uppercase tracking-wide">1 catégorie au choix</p>
              <p className="font-display text-5xl font-extrabold mt-3">790 €</p>
              <p className="text-sm text-gray-500 mt-3 flex-1">1B, 3 ou 5 : la catégorie dont vous avez besoin pour votre poste.</p>
              <Button onClick={scrollToForm} variant="outline" className="mt-6 font-bold uppercase text-xs tracking-wide">Réserver</Button>
            </div>
            <div className="relative border-2 rounded-md p-6 flex flex-col" style={{ borderColor: GOLD }} data-reveal>
              <span className="absolute -top-3 left-6 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-black" style={{ backgroundColor: GOLD }}>
                Le plus choisi · 1 180 € d'économie
              </span>
              <p className="font-bold text-sm uppercase tracking-wide">Pack 3 catégories : 1B + 3 + 5</p>
              <p className="mt-3">
                <span className="font-display text-5xl font-extrabold">1 190 €</span>
                <span className="text-gray-400 line-through ml-3">2 370 €</span>
              </p>
              <p className="text-sm text-gray-500 mt-3 flex-1">
                Les trois chariots les plus utilisés en entrepôt et en logistique : plus de postes accessibles, un CV plus fort,
                pour 400 € de plus qu'une seule catégorie.
              </p>
              <Button onClick={scrollToForm} style={{ backgroundColor: GOLD }} className="mt-6 text-black font-bold uppercase text-xs tracking-wide">Réserver le pack</Button>
            </div>
          </div>
          <p className="text-xs text-gray-500 mt-6">Recyclage (renouvellement de votre CACES) : 890 €. Financement possible : employeur, OPCO, France Travail ou CPF.</p>
        </div>
      </section>

      <StepsSection title="De l'inscription au certificat CACES." steps={STEPS} />

      <GoogleReviewsCarousel />

      {/* Contact / devis */}
      <div id="contact" ref={formRef} className="scroll-mt-20">
        <FormationBookingWidget defaultTabKey="CACES" source="meta_formation_caces" className="bg-white" />
      </div>

      <TrustBar rating={4.9} totalReviews={705} />
      <FaqGrid items={FAQ} />

      <SiteFooter />
      <ChatWidget />
      <ContactBubble />
    </div>
  );
}

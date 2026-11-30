"use client";
// Make / model / colour pickers shared by the incident report and the tablet's new-driver form
// (2026-11-29: "I need more car options, and in register new driver the same cars, model, colour").
// "Autre" opens a field to type anything not listed.
import React from "react";

export const MODELS: Record<string, string[]> = {
  Toyota: ["Sienna", "Corolla", "RAV4", "Camry", "Highlander", "Prius", "Venza", "Sequoia", "4Runner", "Hiace", "Coaster"],
  Honda: ["Odyssey", "CR-V", "Pilot", "Civic", "Accord", "HR-V", "Passport", "Fit"],
  Dodge: ["Grand Caravan", "Journey", "Durango", "Caravan"],
  Chrysler: ["Pacifica", "Town & Country", "Voyager", "Grand Caravan"],
  Hyundai: ["Santa Fe", "Elantra", "Tucson", "Sonata", "Palisade", "Kona", "Accent"],
  Kia: ["Carnival", "Sedona", "Sorento", "Sportage", "Telluride", "Soul", "Forte", "Rio", "Seltos"],
  Nissan: ["Rogue", "Quest", "Pathfinder", "Altima", "Sentra", "Murano", "NV Passenger", "Urvan", "Kicks"],
  Mazda: ["Mazda5", "CX-5", "CX-9", "CX-90", "CX-30", "Mazda3"],
  Ford: ["Transit", "Transit Connect", "Escape", "Explorer", "Edge", "Expedition", "Flex"],
  Chevrolet: ["Equinox", "Traverse", "Express", "Tahoe", "Suburban", "Malibu", "Orlando", "Uplander"],
  GMC: ["Acadia", "Terrain", "Yukon", "Savana"],
  Jeep: ["Grand Cherokee", "Cherokee", "Compass", "Wrangler"],
  Volkswagen: ["Tiguan", "Atlas", "Routan", "Jetta", "Golf", "Taos"],
  Subaru: ["Forester", "Outback", "Ascent", "Crosstrek"],
  Mitsubishi: ["Outlander", "RVR", "Eclipse Cross"],
  Buick: ["Enclave", "Encore", "Envision"],
  Ram: ["ProMaster", "ProMaster City", "1500"],
  "Mercedes-Benz": ["Sprinter", "Metris", "GLE", "GLC", "R-Class"],
  BMW: ["X5", "X3", "X7"],
  Audi: ["Q7", "Q5", "Q3"],
  Lexus: ["RX", "GX", "NX"],
  Acura: ["MDX", "RDX"],
  Tesla: ["Model Y", "Model X", "Model 3"],
  Volvo: ["XC90", "XC60"],
  Peugeot: ["Partner", "Expert"],
};
export const MAKES = Object.keys(MODELS);

// French label → swatch; COLOR_EN is what vehicles.color stores (the app and the cards use English).
export const COLORS: [string, string][] = [["Gris", "#8E9196"], ["Noir", "#1A1A1A"], ["Blanc", "#FFFFFF"], ["Argent", "#C9CCD1"],
  ["Rouge", "#C62828"], ["Bleu", "#1F4FA3"], ["Bleu marine", "#1B2A4A"], ["Beige", "#D8C7A6"], ["Brun", "#6B4A2B"], ["Vert", "#2E7D32"],
  ["Doré", "#C8A24A"], ["Orange", "#E8711A"], ["Jaune", "#E6C229"], ["Bordeaux", "#6D1A2A"]];
export const COLOR_EN: Record<string, string> = { Gris: "Gray", Noir: "Black", Blanc: "White", Argent: "Silver", Rouge: "Red", Bleu: "Blue",
  "Bleu marine": "Navy", Beige: "Beige", Brun: "Brown", Vert: "Green", Doré: "Gold", Orange: "Orange", Jaune: "Yellow", Bordeaux: "Burgundy" };
export const COLOR_FR: Record<string, string> = Object.fromEntries(Object.entries(COLOR_EN).map(([fr, en]) => [en.toLowerCase(), fr]));
COLOR_FR.grey = "Gris";

export function Chips({ options, value, onPick, multi, swatch }: { options: string[]; value: string | string[]; onPick: (v: string) => void;
  multi?: boolean; swatch?: Record<string, string> }) {
  const on = (o: string) => (multi ? (value as string[]).includes(o) : value === o);
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 7, marginTop: 7 }}>
      {options.map((o) => (
        <span key={o} onClick={() => onPick(o)} style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "8px 12px", borderRadius: 9,
          fontSize: 14, fontWeight: 700, cursor: "pointer", userSelect: "none", WebkitTapHighlightColor: "transparent",
          border: `1.5px solid ${on(o) ? "#FF6B00" : "#E0D7C8"}`, background: on(o) ? "#FFF1E6" : "#fff", color: "#1A1917" }}>
          {swatch?.[o] && <span style={{ width: 14, height: 14, borderRadius: 7, background: swatch[o], border: "1px solid #BBB" }} />}
          {o}
        </span>
      ))}
    </div>
  );
}

export function Label({ fr, en }: { fr: string; en?: string }) {
  return <div style={{ fontSize: 11, fontWeight: 800, letterSpacing: .4 }}>{fr}{en && <span style={{ display: "block", fontWeight: 500, fontSize: 10, color: "#A8A29A", marginTop: 1 }}>{en}</span>}</div>;
}

const free = { marginTop: 8, width: 260, maxWidth: "100%", border: 0, borderBottom: "1px solid #D9CFC0", fontSize: 16, padding: "6px 4px", outline: "none", background: "transparent" } as const;

// The three pickers. `color` is the FRENCH label (map with COLOR_EN when saving a vehicle).
export function CarPicker({ make, model, color, onChange, labels = true }: {
  make: string; model: string; color: string;
  onChange: (next: { make?: string; model?: string; color?: string }) => void; labels?: boolean;
}) {
  const known = MAKES.includes(make);
  const models = MODELS[make];
  return (
    <>
      <div>
        {labels && <Label fr="Marque" en="Make" />}
        <Chips options={[...MAKES, "Autre"]} value={known ? make : make ? "Autre" : ""}
          onPick={(o) => onChange({ make: o === "Autre" ? "" : o, model: o === make ? model : "" })} />
        {!known && <input value={make} onChange={(e) => onChange({ make: e.target.value })} placeholder="Autre marque…" style={free} />}
      </div>
      <div style={{ marginTop: 12 }}>
        {labels && <Label fr="Modèle" en="Model" />}
        {models && <Chips options={[...models, "Autre"]} value={models.includes(model) ? model : model ? "Autre" : ""}
          onPick={(o) => onChange({ model: o === "Autre" ? "" : o })} />}
        {(!models || !models.includes(model)) && (
          <input value={model} onChange={(e) => onChange({ model: e.target.value })} placeholder={models ? "Autre modèle…" : "Modèle…"} style={free} />)}
      </div>
      <div style={{ marginTop: 12 }}>
        {labels && <Label fr="Couleur" en="Colour" />}
        <Chips options={COLORS.map((c) => c[0])} value={color} swatch={Object.fromEntries(COLORS)} onPick={(o) => onChange({ color: color === o ? "" : o })} />
      </div>
    </>
  );
}

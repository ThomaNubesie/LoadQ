import { ImageResponse } from "next/og";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

// Home-screen icon — what the tablet shows after "Add to Home Screen", i.e. the button the
// writer taps every morning. The real LOADQ logo (2026-11-28, Thomas: "a button labeled in
// loadq branding"): ALL-CAPS "LOADQ", Q in #FF8A1A, then the orange mark rounded on the
// Q-facing (left) side only. A small "FEUILLE" line keeps it distinct from the LoadQ app's
// own icon if both sit on the same tablet.
export const size = { width: 180, height: 180 };
export const contentType = "image/png";

const ORANGE = "#FF8A1A";

export default async function AppleIcon() {
  // Bold grotesque for the wordmark (the renderer has no bold font of its own).
  const bold = await readFile(join(process.cwd(), "public/fonts/Archivo-Black.woff"));
  const semi = await readFile(join(process.cwd(), "public/fonts/Archivo-SemiBold.woff"));
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column",
        alignItems: "center", justifyContent: "center", background: "#15171C", fontFamily: "Archivo" }}>
        {/* app Wordmark proportions: mark 0.82×size tall, 0.52×size wide, gap 0.3×size, centred */}
        <div style={{ display: "flex", alignItems: "center" }}>
          <div style={{ display: "flex", fontSize: 28, fontWeight: 600, color: "#FFFFFF", letterSpacing: 0.5, lineHeight: 1 }}>
            LOAD<span style={{ color: ORANGE }}>Q</span>
          </div>
          <div style={{ width: 28 * 0.52, height: 28 * 0.82, marginLeft: 28 * 0.3, background: ORANGE,
            borderTopLeftRadius: 28 * 0.11, borderBottomLeftRadius: 28 * 0.11 }} />
        </div>
        <div style={{ fontSize: 13, fontWeight: 600, letterSpacing: 4, color: "#8A909C", marginTop: 14 }}>FEUILLE</div>
      </div>
    ),
    { ...size, fonts: [
      { name: "Archivo", data: bold, weight: 800, style: "normal" },
      { name: "Archivo", data: semi, weight: 600, style: "normal" },
    ] }
  );
}

"use client";
// Tappable contact (Thomas, 2026-12-08: "passengers email and phone number to be clickable with desirable action").
// Phone → call or text; email → write. Used wherever a client's phone or email is shown on the tablet.
export const fmtPhone = (p?: string | null) => {
  const d = (p ?? "").replace(/\D/g, "").slice(-10);
  return d.length === 10 ? `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}` : p ?? "";
};
const telOf = (p: string) => { const d = p.replace(/\D/g, "").slice(-10); return d.length === 10 ? `+1${d}` : p; };

export function Contact({ phone, email, color = "#1D4ED8", size = 13, stop }: {
  phone?: string | null; email?: string | null; color?: string; size?: number; stop?: boolean;
}) {
  if (!phone && !email) return null;
  const a = { color, textDecoration: "none", fontWeight: 700, fontSize: size, whiteSpace: "nowrap" } as const;
  const s = (e: React.MouseEvent) => { if (stop) e.stopPropagation(); };
  return (
    <span style={{ display: "inline-flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
      {phone && <>
        <a href={`tel:${telOf(phone)}`} onClick={s} title="Appeler" style={a}>☎ {fmtPhone(phone)}</a>
        <a href={`sms:${telOf(phone)}`} onClick={s} title="Envoyer un texto" style={a}>💬 Texto</a>
      </>}
      {email && <a href={`mailto:${email}`} onClick={s} title="Écrire un courriel" style={{ ...a, overflowWrap: "anywhere", whiteSpace: "normal" }}>✉ {email}</a>}
    </span>
  );
}

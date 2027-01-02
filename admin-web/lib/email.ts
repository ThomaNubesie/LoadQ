// 2027-01-02 (Thomas): client emails typed or pasted on the tablet are cleaned before saving. A pasted email link
// ("mailto:name@gmail.com") is stripped to the address; an address that cannot receive mail ("helene02.@gmail.com")
// is refused with a message, so the New Year mailing's two failures cannot come back.
export function cleanEmail(raw: string | null | undefined): string {
  let e = (raw ?? "").trim().replace(/^mailto:/i, "").replace(/\?.*$/, "");
  try { e = decodeURIComponent(e); } catch { /* keep as typed */ }
  return e.replace(/[\s<>"']/g, "").toLowerCase();
}

// local part: no leading/trailing dot, no ".."; domain: labels of letters/digits/hyphens, ends in a 2+ letter TLD
export function isValidEmail(e: string): boolean {
  const m = /^([A-Za-z0-9!#$%&*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&*+/=?^_`{|}~-]+)*)@((?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,})$/.exec(e);
  return !!m && e.length <= 254 && m[1].length <= 64;
}

export const BAD_EMAIL = "Courriel invalide — vérifiez l’adresse (ex. nom@gmail.com) · Invalid email";

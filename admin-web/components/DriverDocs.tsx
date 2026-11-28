"use client";
// The documents a driver needs before they can be verified (mirrors loadq_doc_kinds — all 7
// are required; the driver is verified only once every one is APPROVED and unexpired).
// Used by the new-driver form and the driver profile on the tablet sheet.
import { supabase } from "@/lib/supabase";

export const DOC_KINDS: { type: string; fr: string; hint: string }[] = [
  { type: "drivers_license",     fr: "Permis de conduire",        hint: "Classe G (ON) ou équivalent QC" },
  { type: "insurance",           fr: "Assurance",                 hint: "Pour le véhicule utilisé" },
  { type: "registration",        fr: "Immatriculation",           hint: "Carte grise du véhicule" },
  { type: "police_record_check", fr: "Vérification policière",    hint: "Secteur vulnérable · annuelle" },
  { type: "driving_record",      fr: "Relevé de conduite",        hint: "MTO ou SAAQ · annuel" },
  { type: "charges_declaration", fr: "Déclaration — accusations", hint: "Signée · annuelle" },
  { type: "safety_certificate",  fr: "Certificat de sécurité",    hint: "Inspection du véhicule" },
];

// Upload one document photo into the driver's folder and file it for review.
// Returns null on success, or a French reason the writer can act on.
export async function uploadDriverDoc(driverId: string, docType: string, file: File,
  extra: { expires_on?: string | null; doc_number?: string | null } = {}): Promise<string | null> {
  const ext = file.type === "application/pdf" ? "pdf" : file.type === "image/png" ? "png" : "jpg";
  const path = `${driverId}/${docType}.${ext}`;
  const up = await supabase.storage.from("driver-docs").upload(path, file, {
    upsert: true, contentType: file.type || "image/jpeg",
  });
  if (up.error) {
    return /exceed|too large|413/i.test(up.error.message) ? "photo trop lourde (max 15 Mo)" : "téléversement refusé";
  }
  const { data, error } = await supabase.rpc("loadq_list_doc_submit", {
    p_driver: driverId, p_doc_type: docType, p_storage_path: path,
    p_expires_on: extra.expires_on || null, p_doc_number: extra.doc_number || null,
  });
  if (error || !data?.ok) return "photo envoyée mais non enregistrée";
  return null;
}

export const DOC_STATUS_FR: Record<string, { t: string; color: string }> = {
  missing:  { t: "manquant",   color: "#B45309" },
  pending:  { t: "en attente", color: "#2563EB" },
  approved: { t: "approuvé",   color: "#1F8A4C" },
  rejected: { t: "refusé",     color: "#C62828" },
  expired:  { t: "expiré",     color: "#C62828" },
};

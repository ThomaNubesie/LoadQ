// Parcels booked from the client app (2026-12-20). Server: loadq_parcel_price / _book / loadq_my_parcels / _cancel.
// Payment is not taken in the app: it happens at the drop-off, as today (Interac text or cash).
import { supabase } from "./supabase";

export type ParcelSize = "envelope" | "box" | "large";
export type ParcelPrice = { ok: true; source: "lot_size" | "kolis"; price_cents: number; km?: number } | { ok: false; error: string };
export type MyParcel = {
  id: string; code: string; status: "booked" | "dropped" | "cancelled"; created_at: string; size: ParcelSize;
  price_cents: number; price_source: string; payer: string; pay_method: string; recipient_name: string; recipient_phone: string;
  note: string | null; from_lot: string | null; from_lot_address: string | null; from_lat: number | null; from_lng: number | null;
  to_label: string | null; seat_status: string | null; parcel_eta: string | null; paid_at: string | null;
  driver_name: string | null; driver_phone: string | null; vehicle: string | null; entry_status: string | null;
};

export const ParcelsAPI = {
  async price(fromZone: string, toZone: string | null, toCity: string | null, size: ParcelSize): Promise<ParcelPrice> {
    const { data, error } = await supabase.rpc("loadq_parcel_price", { p_from_zone: fromZone, p_to_zone: toZone, p_to_city: toCity, p_size: size });
    if (error) return { ok: false, error: error.message };
    return data as ParcelPrice;
  },
  async book(a: { fromZone: string; toZone: string | null; toAddress: string | null; toCity: string | null; recipientName: string; recipientPhone: string;
    recipientEmail: string; size: ParcelSize; note: string; payer: "sender" | "recipient" | "split"; payMethod: "interac" | "cash" }):
    Promise<{ ok: true; id: string; code: string; price_cents: number; source: string } | { ok: false; error: string }> {
    const { data, error } = await supabase.rpc("loadq_parcel_book", {
      p_from_zone: a.fromZone, p_to_zone: a.toZone, p_to_address: a.toAddress, p_to_city: a.toCity,
      p_recipient_name: a.recipientName, p_recipient_phone: a.recipientPhone, p_recipient_email: a.recipientEmail || null,
      p_size: a.size, p_note: a.note || null, p_payer: a.payer, p_pay_method: a.payMethod });
    if (error) return { ok: false, error: error.message };
    return data as any;
  },
  async mine(): Promise<MyParcel[]> {
    const { data } = await supabase.rpc("loadq_my_parcels");
    return Array.isArray(data) ? (data as MyParcel[]) : [];
  },
  async cancel(id: string): Promise<boolean> {
    const { data } = await supabase.rpc("loadq_parcel_cancel", { p_id: id });
    return !!(data as any)?.ok;
  },
};

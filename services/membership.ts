// 2026-12-26 (Thomas): driver access is $100 + tax a month — Interac (own LQ-A reference), cash to a designated
// writer on the tablet, or a card link (Stripe, opened in the system browser). The database is the source of truth:
// loadq_my_membership. Suspension (from 2027-01-01) is enforced by the database on every line join.
import { Linking } from "react-native";
import { supabase } from "./supabase";

export type MembershipState = "active" | "due_soon" | "grace" | "suspended" | "waived";
export type Membership = {
  ok: boolean; enforced: boolean; is_lead: boolean; show_card?: boolean; state: MembershipState;
  paid_until: string; free_until: string | null; suspends_on: string | null; days_left: number; starts_on: string;
  fee_cents: number; tax_cents: number; total_cents: number;
  reference: string; interac_to: string | null; interac_name: string | null;
  payments: { paid_at: string; method: "interac" | "cash" | "card"; amount_cents: number; period_to: string }[];
};

export const MembershipAPI = {
  async mine(): Promise<Membership | null> {
    const { data, error } = await supabase.rpc("loadq_my_membership");
    if (error || !data || (data as any).error) return null;
    return data as Membership;
  },
  // Access to the lines: unknown (offline) is treated as allowed — the database still refuses a suspended join.
  async hasAccess(): Promise<boolean | null> {
    const m = await MembershipAPI.mine();
    if (!m) return null;
    // Before 2027-01-01 every driver is paid to Dec 31, so this lets everyone in until then.
    return m.ok || m.is_lead;
  },
  async openCard(): Promise<{ ok: boolean; error?: string }> {
    const { data, error } = await supabase.functions.invoke("loadq-access-pay", { body: {} });
    if (error || !data?.ok || !data.url) return { ok: false, error: data?.error ?? error?.message ?? "error" };
    await Linking.openURL(data.url);
    return { ok: true };
  },
  // After the browser hands back: ask Stripe now rather than waiting for the 2-minute sweep.
  async checkCard(): Promise<number> {
    const { data } = await supabase.functions.invoke("loadq-access-pay", { body: { check: true } });
    return Number(data?.recorded ?? 0);
  },
};

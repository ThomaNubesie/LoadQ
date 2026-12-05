import { supabase } from "./supabase";

// Urgence — granted by a writer at the tablet (admin.loadq.ca/sheet): the driver
// goes to the head of the line and departs with 3 passengers instead of a full
// car. Rationed at 1 per week and 2 per month (loadq_urgence_allowance).
//
// loadq_urgence_me() is the only driver-callable surface: loadq_urgence_check()
// is gated on being a granter or list writer, so a driver could not read their
// own allowance until the 20261205090000 migration added it here.
export type UrgenceMe = {
  can_grant: boolean;
  week_used: number; week_limit: number;
  month_used: number; month_limit: number;
  next_ok_at: string | null;
  left: number | null;      // the tighter of the two limits
  active: boolean;          // is the line I'm on right now an urgence
  ok?: boolean;
  last_at?: string | null;
};

export const UrgenceAPI = {
  async me(): Promise<UrgenceMe | null> {
    const { data, error } = await supabase.rpc("loadq_urgence_me");
    if (error || !data) return null;
    return data as UrgenceMe;
  },
};

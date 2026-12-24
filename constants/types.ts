export type VehicleType = "minibus" | "van" | "sedan" | "suv" | "bush_taxi" | "tricycle";

export interface Vehicle {
  id: string;
  driver_id: string;
  type: VehicleType;
  make: string;
  model: string;
  year: number;
  plate: string;
  color?: string;
  seats: number;
  image_url?: string;
  is_active: boolean;
  created_at: string;
}

export interface Driver {
  id: string;
  full_name: string;
  phone: string;
  email?: string;
  avatar_url?: string;
  interac_email?: string | null;   // where passengers e-Transfer the fare
  interac_phone?: string | null;
  is_admin?: boolean;
  blocked?: boolean;
  dob?: string | null;
  sex?: "male" | "female" | "other" | null;
  subscription_status: "trialing" | "active" | "grace" | "expired" | "cancelled";
  subscription_plan: "monthly" | "annual" | null;
  trial_ends_at?: string;
  subscription_ends_at?: string;
  grace_ends_at?: string;
  stripe_customer_id?: string;
  trust_score: number;
  push_token?: string | null;
  verified?: boolean;
  waiver_months?: number;
  waiver_until?: string | null;
  referral_waiver_granted?: boolean;
  created_at: string;
}

export interface Zone {
  id: string;
  name: string;
  admin_id: string;
  latitude: number;
  longitude: number;
  radius_meters: number;
  max_active_slots: number;
  load_time_limit_mins: number;
  return_window_mins: number;
  callback_count: number;
  is_active: boolean;
  created_at: string;
}

export type QueueStatus = "loading" | "called_back" | "waiting" | "penalised" | "ended";
export type QueueEndReason = "departed" | "cancelled" | "expired" | "removed_by_admin" | "eod_close" | "window_closed" | "released";
export type SeatStatus  = "empty" | "boarded" | "locked" | "disputed";

export interface QueueEntry {
  id: string;
  zone_id: string;
  driver_id: string;
  vehicle_id: string;
  position: number;
  status: QueueStatus;
  seats_boarded: number;
  seats_locked: number;
  return_deadline?: string;
  load_start_at?: string;
  load_deadline?: string;
  joined_at: string;
  destination_region?: string | null; // RegionCode the driver is heading to
  driver?: Driver;
  vehicle?: Vehicle;
  seat_states?: SeatStatus[];
  end_reason?: QueueEndReason | null;
  pushback_count?: number;
  expiry_stage?: number | null;
  expiry_msg_at?: string | null;
  // Set when a writer granted this entry an urgence at the tablet: head of the
  // line, departs with 3 aboard. Rationed 1/week, 2/month.
  urgence_id?: string | null;
  // Passenger cap for THIS entry, driver excluded — an urgence sets it to 3.
  // Mirrors loadq_cap_seats(): the cap only ever shrinks the car, never grows it.
  seat_cap?: number | null;
}

// Passenger seats this entry may actually fill: the vehicle, cut down by any
// seat_cap on the entry. An urgence sets seat_cap = 3, so an 8-seat Odyssey
// offers 3 — which is the whole point of the urgence, and what the tablet shows.
export function passengerSeats(entry?: Pick<QueueEntry, "seat_cap"> & { vehicle?: Vehicle | null } | null): number {
  const total  = entry?.vehicle?.seats || 4;
  // PTC licence (2026-12-20): never more than 6 passengers + the driver, whatever the vehicle.
  const capped = Math.min(7, entry?.seat_cap != null ? Math.min(total, entry.seat_cap + 1) : total);
  return Math.max(capped - 1, 1);
}

export interface SeatConfirmation {
  id: string;
  queue_entry_id: string;
  confirming_driver_id: string;
  seats_claimed: number;
  confirmed: boolean;
  disputed: boolean;
  created_at: string;
}

export interface Subscription {
  id: string;
  driver_id: string;
  plan: "monthly" | "annual";
  status: "trialing" | "active" | "grace" | "expired" | "cancelled";
  stripe_subscription_id: string;
  current_period_start: string;
  current_period_end: string;
  trial_end?: string;
  grace_end?: string;
  amount_cad: number;
}

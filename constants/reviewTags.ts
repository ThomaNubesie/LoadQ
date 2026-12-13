// Quick words on a rating (2026-12-11, Thomas): positive for 4–5 stars, what went wrong for 1–3 stars.
export const GOOD_TAGS = ["on_time", "safe_driving", "friendly", "clean_car", "good_music"] as const;
export const BAD_TAGS = ["late", "unsafe_driving", "rude", "dirty_car", "crowded", "wrong_dropoff"] as const;
export const tagsFor = (stars: number): readonly string[] => (stars > 0 && stars <= 3 ? BAD_TAGS : GOOD_TAGS);

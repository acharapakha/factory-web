import type { Visits } from "../../../reads.ts";
import type { Segments } from "../../segments.ts";
export function visitText(visits: Visits | undefined, read: Segments["read"]) {
  if (!visits?.length) return "";
  return ` · ${visits.length === 1 ? "1 visit" : `Visited again (${visits.length} visits)`}${read === "old" ? " · earlier read" : ""}`;
}

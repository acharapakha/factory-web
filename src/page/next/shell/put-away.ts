import { useState } from "react";
import type { Version } from "../../../new-version.ts";

const KEY = "board-update-away";
function kept() {
  try {
    return localStorage.getItem(KEY);
  } catch {
    // Without storage it is put away until the page is loaded again.
    return null;
  }
}

/** Which notice about the update was put away. Another version or another state of it shows it again. */
export function usePutAway(version: Version | undefined): [boolean, (away: boolean) => void] {
  const [last, keep] = useState(kept);
  const name = version && `${version.state} ${version.available ?? version.running}`;
  return [
    name !== undefined && last === name,
    (away) => {
      const next = away && name ? name : "";
      keep(next);
      try {
        localStorage.setItem(KEY, next);
      } catch {
        // It is put away on this page all the same.
      }
    },
  ];
}

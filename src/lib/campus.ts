import { CONFIG } from "../config";

export type Campus = (typeof CONFIG.campuses)[number];
export type CampusId = Campus["id"];

/** The campus a block id belongs to: the one with the longest matching `idPrefix`. */
export function campusOf(blockId: string): Campus {
  let best: Campus = CONFIG.campuses[0];
  for (const campus of CONFIG.campuses) {
    if (blockId.startsWith(campus.idPrefix) && campus.idPrefix.length > best.idPrefix.length) {
      best = campus;
    }
  }
  return best;
}

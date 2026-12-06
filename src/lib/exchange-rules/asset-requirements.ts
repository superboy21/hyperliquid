import type { AssetRequirement, Venue } from "./types";

export function getAssetRequirements(venue: Venue): readonly AssetRequirement[] {
  return venue.assetRequirements ?? [];
}

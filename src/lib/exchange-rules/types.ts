export type Tier = {
  tier: string;
  threshold: string;
  maker: string;
  taker: string;
  notes?: string;
};

export type Product = {
  name: string;
  source: string;
  tiers: Tier[];
  notes?: string;
};

export type AssetRequirement = {
  tier: string;
  assetThreshold: string;
};

export type Venue = {
  name: string;
  kind?: string;
  products: Product[];
  assetRequirements?: AssetRequirement[];
  collateral?: string;
  collateralSource?: string;
};

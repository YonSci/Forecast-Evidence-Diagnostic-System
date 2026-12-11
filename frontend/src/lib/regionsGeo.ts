// Ethiopia's regions (OCHA COD-AB admin-1, built by scripts/35_build_regions.py
// into public/eth_regions.geojson): fetched once, only by maps that show them.
let regionsPromise: Promise<GeoJSON.FeatureCollection> | null = null;

export function loadRegions(): Promise<GeoJSON.FeatureCollection> {
  if (!regionsPromise) regionsPromise = fetch("/eth_regions.geojson").then((r) => r.json());
  return regionsPromise;
}

"""Build the town list behind the "Find a town" search on the point tabs
(Season so far, Onset, Dry spells, Drought monitor).

Sources
  Wikidata (CC0): every settlement in Ethiopia (human settlement, city, town,
      village) with coordinates and an English name, with its other English
      spellings; the names shown come from here.
  GeoNames Ethiopia extract (download.geonames.org/export/dump/ET.zip,
      CC BY 4.0): populated places with a population figure and the capital,
      regional and zone seats. A GeoNames town is merged into the Wikidata one
      of the same name within ~10 km (adding its spellings and population);
      the rest are added with their accents and apostrophes dropped. The many
      GeoNames villages without a population figure are left out.

Each town gets the region it lies in from frontend/public/eth_regions.geojson
(the app's own regions, OCHA), or the nearest region when the simplified
outline just misses it; towns in the area OCHA marks as contested get none,
and points far outside Ethiopia (bad coordinates) are dropped. A few names are shown in their common form (DISPLAY); every other
spelling still matches.

Writes
  frontend/public/towns.json    loaded by the page the first time the search is used

    python scripts/38_build_towns.py            # reuse the downloads if present
    python scripts/38_build_towns.py --refresh  # download again

The downloads go to data/geonames/ and data/wikidata/ (gitignored).
"""
from __future__ import annotations

import argparse
import io
import json
import math
import re
import unicodedata
import urllib.parse
import urllib.request
import zipfile
from datetime import datetime, timezone
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
RAW_PATH = PROJECT_ROOT / "data" / "geonames" / "ET.zip"
WD_PATH = PROJECT_ROOT / "data" / "wikidata" / "eth_settlements.json"
REGIONS_PATH = PROJECT_ROOT / "frontend" / "public" / "eth_regions.geojson"
OUT_PATH = PROJECT_ROOT / "frontend" / "public" / "towns.json"
URL = "https://download.geonames.org/export/dump/ET.zip"
WD_URL = "https://query.wikidata.org/sparql"
WD_QUERY = """
SELECT ?item ?label ?coord (MAX(?p) AS ?pop) (GROUP_CONCAT(DISTINCT ?alt; separator="|") AS ?alts) WHERE {
  VALUES ?cls { wd:Q486972 wd:Q515 wd:Q3957 wd:Q532 wd:Q1549591 }
  ?item wdt:P17 wd:Q115; wdt:P31 ?cls; wdt:P625 ?coord.
  ?item rdfs:label ?label. FILTER(LANG(?label) = "en")
  OPTIONAL { ?item wdt:P1082 ?p }
  OPTIONAL { ?item skos:altLabel ?alt. FILTER(LANG(?alt) = "en") }
} GROUP BY ?item ?label ?coord
"""
UA = {"User-Agent": "forecast-evidence-dashboard/1.0 (data build)"}
# Names shown in their common form; the source name stays a matching spelling.
DISPLAY = {"Inda Silase": "Shire", "Hawaasa": "Hawassa", "Mekele": "Mekelle", "Hagere Mariam": "Bule Hora", "Nazrēt": "Adama", "Awasa": "Hawassa", "Samara": "Semera", "Gonder": "Gondar"}
SEATS = {"PPLC", "PPLA", "PPLA2", "PPLA3"}
MAX_ALT = 8


def fetch(path: Path, req: urllib.request.Request, refresh: bool) -> bytes:
    if path.exists() and not refresh:
        return path.read_bytes()
    with urllib.request.urlopen(req, timeout=180) as r:
        data = r.read()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return data


def wikidata(refresh: bool) -> list[dict]:
    body = urllib.parse.urlencode({"query": WD_QUERY}).encode()
    req = urllib.request.Request(WD_URL, data=body, headers={**UA, "Accept": "application/sparql-results+json"})
    rows = json.loads(fetch(WD_PATH, req, refresh))["results"]["bindings"]
    out = []
    for b in rows:
        m = re.match(r"Point\(([-\d.]+) ([-\d.]+)\)", b["coord"]["value"])
        if not m:
            continue
        pop = b.get("pop", {}).get("value")
        out.append({
            "name": b["label"]["value"], "lon": float(m[1]), "lat": float(m[2]),
            "pop": int(float(pop)) if pop else 0,
            "alts": [a for a in b.get("alts", {}).get("value", "").split("|") if a], "seat": False, "wd": True,
        })
    return out


def plain(name: str) -> str:
    """A GeoNames transliteration without its accents and ejective marks: Nek’emtē -> Nekemte."""
    s = unicodedata.normalize("NFKD", name)
    return "".join(c for c in s if not unicodedata.combining(c)).replace("’", "").replace("'", "")


def norm(s: str) -> str:
    """Lower case, no accents, letters and digits only: the form names are matched in."""
    s = unicodedata.normalize("NFKD", s)
    return re.sub(r"[^a-z0-9]", "", "".join(c for c in s if not unicodedata.combining(c)).lower())


def skeleton(s: str) -> str:
    """Consonants only, q/c as k, doubles collapsed: the same town spelled
    two ways (Debark/Debarq, Sekota/Soqota, Babile/Babille) gives one form."""
    n = norm(s).replace("q", "k").replace("c", "k")
    n = re.sub(r"[aeiouy0-9]", "", n)
    return re.sub(r"(.)\1+", r"\1", n)


def same_place(a: dict, b: dict) -> bool:
    """Two entries for one town: within ~4 km with the same spelling skeleton,
    or one name inside the other (Shambu / Shambu city); or at practically the
    same spot whatever the names (a town and its old name: Shire / Inda Silase)."""
    dlat, dlon = abs(a["lat"] - b["lat"]), abs(a["lon"] - b["lon"])
    if dlat < 0.005 and dlon < 0.005:
        return True
    if dlat >= 0.04 or dlon >= 0.04:
        return False
    ka, kb = skeleton(a["name"]), skeleton(b["name"])
    words = lambda n: sorted(skeleton(w) for w in re.split(r"[\s-]+", n))
    return ka == kb or (min(len(ka), len(kb)) >= 3 and (ka in kb or kb in ka)) or words(a["name"]) == words(b["name"])


LATIN = re.compile(r"^[A-Za-z\u00C0-\u024F' \u2019.\-]+$")


def rings(geom: dict) -> list[list[list[tuple[float, float]]]]:
    """Polygons as lists of rings (outer first), for both Polygon and MultiPolygon."""
    polys = [geom["coordinates"]] if geom["type"] == "Polygon" else geom["coordinates"]
    return [[[(x, y) for x, y in ring] for ring in poly] for poly in polys]


def inside(x: float, y: float, ring: list[tuple[float, float]]) -> bool:
    hit = False
    for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]):
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            hit = not hit
    return hit


def region_of(lat: float, lon: float, regions: list[tuple[str, list]]) -> tuple[int, bool]:
    """The region a point lies in, and whether it is far (over ~0.3 degrees) outside all of them."""
    for k, (_, polys) in enumerate(regions):
        for poly in polys:
            if inside(lon, lat, poly[0]) and not any(inside(lon, lat, hole) for hole in poly[1:]):
                return k, False
    # Just outside every simplified outline (on a border, or a lake shore): the nearest vertex's region.
    best, best_d = -1, math.inf
    for k, (_, polys) in enumerate(regions):
        for poly in polys:
            for x, y in poly[0]:
                d = (x - lon) ** 2 + (y - lat) ** 2
                if d < best_d:
                    best, best_d = k, d
    return best, best_d > 0.3**2


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--refresh", action="store_true")
    args = ap.parse_args()

    with zipfile.ZipFile(io.BytesIO(fetch(RAW_PATH, urllib.request.Request(URL, headers=UA), args.refresh))) as z:
        text = z.read("ET.txt").decode("utf-8")
    geo = json.loads(REGIONS_PATH.read_text(encoding="utf-8"))
    # The area OCHA marks as contested is used to place towns but is not a region: its towns get no region (-1).
    regions = [(f["properties"]["name"], rings(f["geometry"])) for f in geo["features"]]
    contested = {k for k, f in enumerate(geo["features"]) if f["properties"].get("contested")}
    region_names = [name for k, (name, _) in enumerate(regions) if k not in contested]
    out_index = {k: region_names.index(name) for k, (name, _) in enumerate(regions) if k not in contested}

    gn = []
    for line in text.splitlines():
        c = line.split("\t")
        if c[6] != "P":
            continue
        pop = int(c[14] or 0)
        if pop <= 0 and c[7] not in SEATS:
            continue
        gn.append({"name": c[1], "lat": float(c[4]), "lon": float(c[5]), "pop": pop,
                   "alts": [c[2], *c[3].split(",")], "seat": c[7] in SEATS})

    towns = wikidata(args.refresh)
    near = lambda a, b: abs(a["lat"] - b["lat"]) < 0.1 and abs(a["lon"] - b["lon"]) < 0.1
    spell = lambda t: {norm(t["name"]), *(norm(a) for a in t["alts"])}
    for g in sorted(gn, key=lambda t: -t["pop"]):
        match = next((t for t in towns if near(t, g) and spell(t) & spell(g)), None)
        if match:
            match["alts"] += [g["name"], *g["alts"]]
            match["pop"] = match["pop"] or g["pop"]
            match["seat"] = match["seat"] or g["seat"]
        else:
            towns.append({**g, "name": plain(g["name"]), "alts": [g["name"], *g["alts"]], "wd": False})

    kept: list[dict] = []
    # Wikidata first: its positions and names are the more reliable (GeoNames has, e.g., a "Bako"
    # where Jinka is and a "Jinka" 15 km off), so a GeoNames twin merges into it, not the reverse.
    same_name = lambda a, b: norm(a["name"]) == norm(b["name"]) and abs(a["lat"] - b["lat"]) < 0.25 and abs(a["lon"] - b["lon"]) < 0.25
    for t in sorted(towns, key=lambda t: (not t["wd"], -t["pop"], not t["seat"])):
        twin = next((k for k in kept if same_name(k, t) or same_place(k, t)), None)
        if twin:
            # The same place twice (two Wikidata items, a seat beside its town, two spellings):
            # keep the larger, and the other's names as spellings.
            have = {norm(twin["name"]), *map(norm, twin["alts"])}
            more = [a.strip() for a in [t["name"], *t["alts"]] if a.strip() and norm(a) not in have and LATIN.match(a.strip())]
            twin["alts"] = (twin["alts"] + list(dict.fromkeys(more)))[: MAX_ALT + 4]
            twin["pop"] = max(twin["pop"], t["pop"])
            twin["seat"] = twin["seat"] or t["seat"]
            continue
        shown = DISPLAY.get(t["name"], t["name"])
        seen = {norm(shown)}
        alts = []
        for a in [t["name"], *t["alts"]]:
            a = a.strip()
            n = norm(a)
            if a and n and n not in seen and LATIN.match(a) and len(alts) < MAX_ALT:
                seen.add(n)
                alts.append(a)
        k, far = region_of(t["lat"], t["lon"], regions)
        if far:
            continue  # coordinates well outside Ethiopia: a data error
        kept.append({**t, "name": shown, "alts": alts, "region": out_index.get(k, -1), "lat": round(t["lat"], 4), "lon": round(t["lon"], 4)})

    out = {
        "source": "Wikidata (CC0) and GeoNames (geonames.org, CC BY 4.0)",
        "built": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
        "regions": region_names,
        # name, lat, lon, region index (-1: the contested area), population (0: not given), other spellings joined by "|"
        "towns": [[t["name"], t["lat"], t["lon"], t["region"], t["pop"], "|".join(t["alts"])] for t in kept],
    }
    OUT_PATH.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    by_region: dict[str, int] = {}
    for t in out["towns"]:
        name = out["regions"][t[3]] if t[3] >= 0 else "(contested area)"
        by_region[name] = by_region.get(name, 0) + 1
    print(f"{len(kept)} towns -> {OUT_PATH.relative_to(PROJECT_ROOT)} ({OUT_PATH.stat().st_size / 1024:.0f} kB)")
    for name, n in sorted(by_region.items(), key=lambda x: -x[1]):
        print(f"  {name:<24} {n}")


if __name__ == "__main__":
    main()

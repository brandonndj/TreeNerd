"""Download every raw source listed in data/sources.json into build/raw/.

Usage:  python -m pipeline.fetch [trees|tables|datagovsg|roads|wcvp|wood|trails|all]
"""
from __future__ import annotations

import concurrent.futures as cf
import datetime as dt
import json
import shutil
import sys
import time
from pathlib import Path

from .common import DATAGOVSG_KEY, RAW, SOURCES, http, http_json, log, write_json

ARC = SOURCES["arcgis"]
DGS = SOURCES["datagovsg"]


# --------------------------------------------------------------------- ArcGIS
def _layer_url(path: str) -> str:
    return f"{ARC['base']}/{path}"


def fetch_arcgis_layer(name: str, cfg: dict, workers: int = 6) -> int:
    """Fetch a full layer by objectId chunks (parallel, robust to sparse IDs)."""
    url = _layer_url(cfg["path"]) + "/query"
    fields = cfg.get("outFields", ["*"])
    banned = set(cfg.get("neverRequest", []))
    if fields == ["*"] and banned:
        raise ValueError(f"{name}: outFields '*' not allowed when neverRequest is set")
    assert not banned & set(fields), f"{name}: requesting banned fields"

    meta = http_json(_layer_url(cfg["path"]), {"f": "json"})
    oid = meta.get("objectIdField") or next(
        f["name"] for f in meta["fields"] if f["type"] == "esriFieldTypeOID")
    is_spatial = bool(meta.get("geometryType"))
    ids = http_json(url, {"where": "1=1", "returnIdsOnly": "true", "f": "json"})["objectIds"] or []
    ids.sort()
    size = cfg.get("pageSize", 1000)
    chunks = [ids[i:i + size] for i in range(0, len(ids), size)]
    log(f"{name}: {len(ids):,} records in {len(chunks)} pages")

    def get(chunk):
        params = {
            "objectIds": ",".join(map(str, chunk)),
            "outFields": ",".join(fields),
            "returnGeometry": "true" if is_spatial else "false",
            "outSR": 4326,
            "geometryPrecision": 7,
            "f": "geojson" if is_spatial else "json",
        }
        d = json.loads(http(url, data=params))  # POST: ID lists are long
        if "error" in d:
            raise RuntimeError(f"{name}: {d['error']}")
        if is_spatial:
            return d["features"]
        return [{"type": "Feature", "geometry": None, "properties": f["attributes"]}
                for f in d["features"]]

    feats = []
    t0 = time.time()
    with cf.ThreadPoolExecutor(workers) as ex:
        for i, part in enumerate(ex.map(get, chunks), 1):
            feats.extend(part)
            if i % 100 == 0:
                log(f"  {name}: {i}/{len(chunks)} pages ({time.time() - t0:.0f}s)")
    for f in feats:  # belt and braces: strip personal data if ever returned
        for k in banned:
            f["properties"].pop(k, None)
    if len(feats) != len(ids):
        raise RuntimeError(f"{name}: got {len(feats)} of {len(ids)} records")
    write_json(RAW / f"arcgis_{name}.geojson", {
        "type": "FeatureCollection",
        "lastEditDate": (meta.get("editingInfo") or {}).get("lastEditDate"),
        "features": feats,
    })
    return len(feats)


def fetch_trees():
    cfg = ARC["layers"]["trees"]
    n = fetch_arcgis_layer("trees", cfg)
    exp = cfg.get("expectedCount")
    if exp and n < exp * 0.9:
        raise RuntimeError(f"trees: only {n} records, expected ~{exp}; refusing to continue")


def fetch_tables():
    for name, cfg in ARC["layers"].items():
        if name != "trees":
            fetch_arcgis_layer(name, cfg)


# ---------------------------------------------------------------- data.gov.sg
# The last complete copy of each data.gov.sg source, kept between runs by the data workflow (GitHub cache,
# saved only when the whole run succeeds). A fresh download with far fewer records than that copy is
# almost always a broken upload (NParks' parks file on 22 Dec 2026 had 105 areas instead of about 440),
# so the kept copy is used instead and the workflow opens an issue saying so. See docs/DECISIONS.md.
KEPT = RAW / "kept"
KEPT_USED = RAW / "kept_used.json"
SHRINK_LIMIT = 0.8   # a download with under 80% of the kept copy's records is not trusted
KEPT_MAX_AGE_DAYS = 42  # older than six weekly updates, a kept copy is too old to stand in


def record_count(path: Path) -> int:
    """Rows in a CSV, or features in a GeoJSON file."""
    if path.suffix == ".csv":
        with open(path, newline="") as f:
            return max(sum(1 for _ in f) - 1, 0)
    return len(json.loads(path.read_text()).get("features") or [])


def settle_download(name: str, dest: Path, kept_dir: Path = KEPT, today: dt.date | None = None) -> dict | None:
    """Compare a fresh download with the last complete copy and keep whichever is trustworthy.

    Returns None when the download is used (and becomes the kept copy), or a note when the kept copy
    was put in its place. Raises if the download is far smaller and there's no recent copy to use."""
    today = today or dt.date.today()
    kept, index_path = kept_dir / dest.name, kept_dir / "index.json"
    index = json.loads(index_path.read_text()) if index_path.exists() else {}
    n = record_count(dest)
    prev = index.get(dest.name)
    if prev and kept.exists() and n < SHRINK_LIMIT * prev["count"]:
        age = (today - dt.date.fromisoformat(prev["saved"])).days
        if age > KEPT_MAX_AGE_DAYS:
            raise RuntimeError(f"data.gov.sg {name}: {n} records, down from {prev['count']}, and the kept copy "
                               f"is {age} days old; refusing to continue")
        shutil.copyfile(kept, dest)
        log(f"data.gov.sg {name}: only {n:,} records, down from {prev['count']:,} in the copy kept from "
            f"{prev['saved']}; using the kept copy")
        return {"source": name, "downloaded": n, "kept": prev["count"], "kept_from": prev["saved"]}
    kept_dir.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(dest, kept)
    index[dest.name] = {"count": n, "saved": today.isoformat()}
    index_path.write_text(json.dumps(index, indent=1, sort_keys=True))
    return None


def fetch_datagovsg(only=None):
    used_kept = []
    for name, cfg in DGS["datasets"].items():
        if only is not None and name not in only:
            continue
        if only is None and cfg.get("fallbackOnly"):
            continue  # fetched by fetch_roads() only if OSM fails
        dest = RAW / f"dgs_{name}.{'csv' if cfg.get('format') == 'CSV' else 'geojson'}"
        for attempt in range(6):
            try:
                r = http_json(DGS["pollDownload"].format(id=cfg["id"]))
                url = (r.get("data") or {}).get("url")
                if not url:
                    raise RuntimeError(r.get("errorMsg") or "no url yet")
                dest.write_bytes(http(url, timeout=600))
                log(f"data.gov.sg {name}: {dest.stat().st_size / 1e6:.1f} MB")
                note = settle_download(name, dest)
                if note:
                    used_kept.append(note)
                break
            except Exception as e:  # rate limited (429) or still preparing
                if attempt == 5:
                    if cfg.get("required"):
                        raise
                    log(f"data.gov.sg {name}: SKIPPED ({e})")
                    break
                time.sleep(10 * (attempt + 1))
        time.sleep(1 if DATAGOVSG_KEY else 4)  # be polite: download API is rate limited
    if only is None:  # the full fetch starts the list afresh; the SLA roads fallback adds to it
        KEPT_USED.unlink(missing_ok=True)
    if used_kept:
        earlier = json.loads(KEPT_USED.read_text()) if KEPT_USED.exists() else []
        write_json(KEPT_USED, earlier + used_kept, compact=False)


# ---------------------------------------------------------------------- roads
def fetch_roads():
    """Download an OSM extract (.osm.pbf) and extract named roads to GeoJSON."""
    urls = SOURCES["roads"]["primary"]["urls"]
    pbf = RAW / "osm.pbf"
    for u in urls:
        try:
            log(f"OSM: downloading {u}")
            pbf.write_bytes(http(u, timeout=900))
            break
        except Exception as e:
            log(f"OSM: {u} failed: {e}")
    else:
        log("OSM unavailable: falling back to SLA major roads (major roads only)")
        (RAW / "osm_roads.geojson").unlink(missing_ok=True)
        fetch_datagovsg(only={"major_roads_sla"})
        return
    extract_osm_roads(pbf, RAW / "osm_roads.geojson")
    pbf.unlink()


def extract_osm_roads(pbf, dest):
    import osmium  # pyosmium

    keep = set(SOURCES["roads"]["primary"]["highwayTypes"])
    bbox = SOURCES["roads"]["primary"]["bbox"]
    feats = []
    fp = osmium.FileProcessor(str(pbf)).with_locations().with_filter(osmium.filter.KeyFilter("highway"))
    for o in fp:
        if not o.is_way():
            continue
        tags = o.tags
        hw = tags.get("highway")
        name = tags.get("name") or tags.get("official_name")
        if hw not in keep or not name:
            continue
        try:
            coords = [(n.lon, n.lat) for n in o.nodes]
        except osmium.InvalidLocationError:
            continue
        if len(coords) < 2:
            continue
        if not any(bbox[0] <= x <= bbox[2] and bbox[1] <= y <= bbox[3] for x, y in coords):
            continue
        feats.append({
            "type": "Feature",
            "geometry": {"type": "LineString", "coordinates": coords},
            "properties": {
                "osm_id": o.id, "name": name, "highway": hw,
                "name_zh": tags.get("name:zh"), "name_ms": tags.get("name:ms"),
                "name_ta": tags.get("name:ta"),
            },
        })
    write_json(dest, {"type": "FeatureCollection", "features": feats})
    log(f"OSM: {len(feats):,} named road ways")


def fetch_trails():
    """NParks' named long-distance routes: one map layer per route, each a set of polylines."""
    cfg = ARC.get("trailsService")
    if not cfg:
        return
    feats = []
    for layer in cfg["layers"]:
        url = f"{ARC['base']}/{cfg['path']}/{layer}"
        meta = http_json(url, {"f": "json"})
        d = http_json(url + "/query", {"where": "1=1", "outFields": "pcn,pcn_loop", "returnGeometry": "true",
                                       "outSR": 4326, "geometryPrecision": 7, "f": "geojson"})
        if "error" in d:
            raise RuntimeError(f"trail layer {layer}: {d['error']}")
        for f in d["features"]:
            f["properties"] = {"route": meta["name"]}
            feats.append(f)
        log(f"trails: {meta['name']}: {len(d['features'])} segments")
    write_json(RAW / "arcgis_trails.geojson", {"type": "FeatureCollection", "features": feats})


def fetch_species_reference():
    """Kew's World Checklist of Vascular Plants: fills species family/origin gaps (see pipeline/enrich.py)."""
    from .enrich import WCVP_ZIP, WCVP_URL
    try:
        data = http(WCVP_URL, timeout=900)
    except Exception as e:
        # Kew's checklist changes a few times a year; the copy kept from a previous run (the data workflow
        # caches it) is good enough for a week, and far better than stopping the whole update.
        if WCVP_ZIP.exists() and WCVP_ZIP.stat().st_size > 10_000_000:
            log(f"WCVP: download failed ({e}); using the copy from a previous run")
            return
        raise
    WCVP_ZIP.write_bytes(data)
    log(f"WCVP: {WCVP_ZIP.stat().st_size / 1e6:.0f} MB")


def fetch_wood_density():
    """Global Wood Density Database: per-species wood density for the carbon estimate (see pipeline/wood.py)."""
    from . import wood
    wood.fetch()


def main(argv):
    what = argv[1] if len(argv) > 1 else "all"
    RAW.mkdir(parents=True, exist_ok=True)
    steps = {"trees": fetch_trees, "tables": fetch_tables,
             "datagovsg": fetch_datagovsg, "roads": fetch_roads, "wcvp": fetch_species_reference,
             "wood": fetch_wood_density, "trails": fetch_trails}
    for name, fn in steps.items():
        if what in (name, "all"):
            fn()
    log("fetch done; disk:", shutil.disk_usage(RAW).free // 1_000_000, "MB free")


if __name__ == "__main__":
    main(sys.argv)

"""Build the nationwide Care Finder snapshot from CMS, HRSA and Census data."""
import csv
import datetime
import gzip
import hashlib
import io
import json
import math
import re
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen

CATALOG = "https://data.cms.gov/provider-data/api/1/metastore/schemas/dataset/items/xubh-q36u"
HRSA = "https://gisportal.hrsa.gov/server/rest/services/HealthCareFacilities/HealthCareFacilities/MapServer/1"
CENSUS = "https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2026_Gazetteer/2026_Gaz_zcta_national.zip"
DEST = Path(__file__).resolve().parents[1] / "server" / "data"
# These are additional hospital listings. Transplant program IDs may duplicate a host hospital.
ADDITIONAL_TYPES = {"Rehabilitation", "Long Term", "Psychiatric", "Short Term", "Critical Access Hospitals",
                    "Rural Emergency Hospital", "Medicaid Only Childrens Psychiatric", "Medicaid Only Psychiatric Hospitals"}


def download(url):
    with urlopen(url, timeout=90) as response:
        return response.read()


def hrsa_features():
    def query(params):
        data = json.loads(download(HRSA + "/query?" + urlencode(dict(params, f="json"))))
        if "error" in data:
            raise ValueError(data["error"])
        return data

    ids = sorted(query({"where": "1=1", "returnIdsOnly": "true"})["objectIds"])

    def batch(offset):
        keys = ids[offset:offset + 150]
        data = query({"objectIds": ",".join(map(str, keys)), "outFields": "*",
                      "returnGeometry": "true", "outSR": "4326"})["features"]
        if {row["attributes"]["OBJECTID"] for row in data} != set(keys):
            raise ValueError("Incomplete HRSA batch")
        return data

    with ThreadPoolExecutor(4) as pool:
        return [row for group in pool.map(batch, range(0, len(ids), 150)) for row in group]


def cms_rows(raw):
    rows = {}
    fields = {"provider_id": "Facility ID", "hospital_name": "Facility Name", "address": "Address",
              "city": "City/Town", "state": "State", "zip_code": "ZIP Code", "county_name": "County/Parish",
              "hospital_type": "Hospital Type", "hospital_ownership": "Hospital Ownership"}
    for row in csv.DictReader(io.StringIO(raw.decode("utf-8-sig"))):
        record = {key: row[col].strip() for key, col in fields.items()}
        key = record["provider_id"]
        if key in rows or not re.fullmatch(r"[A-Z0-9]{6}", key):
            raise ValueError(f"Unexpected facility ID {key!r}")
        record["phone_number"] = re.sub(r"\D", "", row["Telephone Number"])
        record["emergency_services"] = {"Yes": True, "No": False}[row["Emergency Services"].strip()]
        rating = row["Hospital overall rating"].strip()
        record["overall_rating"] = None if rating == "Not Available" else int(rating)
        if record["overall_rating"] not in (None, 1, 2, 3, 4, 5):
            raise ValueError(f"Unexpected CMS rating for {key}")
        record["birthing_friendly"] = {"Y": True, "": None}[row["Meets criteria for birthing friendly designation"].strip()]
        record["cms_listed"] = True
        rows[key] = record
    return rows


def street_key(address):
    words = {"street": "st", "avenue": "ave", "boulevard": "blvd", "road": "rd", "drive": "dr",
             "lane": "ln", "highway": "hwy", "parkway": "pkwy", "place": "pl", "plaza": "plz",
             "north": "n", "south": "s", "east": "e", "west": "w", "one": "1"}
    return tuple(words.get(word, word) for word in re.findall(r"[a-z0-9]+", (address or "").lower()))


def write_archive(name, data):
    payload = json.dumps(data, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()
    (DEST / name).write_bytes(gzip.compress(payload, mtime=0))
    return hashlib.sha256(payload).hexdigest()


def build(metadata, url, raw, features, census):
    rows = cms_rows(raw)
    cms_count = len(rows)
    with zipfile.ZipFile(io.BytesIO(census)) as archive:
        with archive.open(archive.namelist()[0]) as f:
            zips = {r["GEOID"]: [float(r["INTPTLONG"]), float(r["INTPTLAT"])]
                    for r in csv.DictReader(io.TextIOWrapper(f), delimiter="|")}
    if not cms_count or not features or not zips:
        raise ValueError("Incomplete source download")
    seen = set()
    for feature in features:
        a = feature["attributes"]
        key = a["CMS_PROVIDER_NUM"]
        if key in seen or not re.fullmatch(r"[A-Z0-9]{6}", key):
            raise ValueError(f"Unexpected HRSA provider ID {key!r}")
        seen.add(key)
        state, zipcode = a["CMS_PROVIDER_STATE_ABBR"], a["CMS_PROVIDER_ZIP_CD"][:5]
        subtype = a["CMS_PROVIDER_CAT_SUB_TYP_DESC"]
        if key not in rows:
            if subtype not in ADDITIONAL_TYPES:
                continue
            phone = re.sub(r"\D", "", a["PHONE_NUM"] or "")
            rows[key] = dict(provider_id=key, hospital_name=a["FACILITY_NM"], address=a["CMS_PROVIDER_ADDRESS"],
                             city=a["CMS_PROVIDER_CITY"], state=state, zip_code=zipcode, county_name="",
                             phone_number=phone if re.fullmatch(r"[2-9]\d{2}[2-9]\d{6}", phone) and phone[3:6] != "555" else "",
                             hospital_type=subtype, hospital_ownership="", emergency_services=None,
                             overall_rating=None, birthing_friendly=None, cms_listed=False)
        row = rows[key]
        if state != row["state"]:
            continue
        row["reported_beds"] = a["TOT_BED_CT"] or None
        row["certified_beds"] = a["CERTIFIED_BED_CT"] or None
        address = a["CMS_PROVIDER_ADDRESS"] or ""
        street = street_key(address)
        listed_street = street_key(row["address"])
        same_address = bool(street and street == listed_street)
        same_city = a["CMS_PROVIDER_CITY"].casefold() == row["city"].casefold()
        numbered_match = (street and listed_street and street[0].isdigit() and street[0] == listed_street[0]
                          and set(street[1:]).intersection(listed_street[1:]))
        matches = (same_address and (same_city or zipcode == row["zip_code"])) or (numbered_match and zipcode == row["zip_code"])
        point = feature.get("geometry") or {}
        if matches and all(isinstance(point.get(k), (float, int)) and math.isfinite(point[k])
                           and abs(point[k]) <= limit for k, limit in (("x", 180), ("y", 90))) and (point["x"], point["y"]) != (0, 0):
            row["location"] = {"longitude": round(point["x"], 6), "latitude": round(point["y"], 6)}
            row["location_source"] = "hrsa"
    for row in rows.values():
        if "location" not in row:
            point = zips.get(row["zip_code"])
            row["location"] = {"longitude": point[0] if point else None, "latitude": point[1] if point else None}
            row["location_source"] = "zip" if point else None
        row.setdefault("reported_beds", None)
        row.setdefault("certified_beds", None)

    directory_hash = write_archive("hospitals.json.gz", [rows[key] for key in sorted(rows)])
    zip_hash = write_archive("zip-areas.json.gz", zips)
    manifest = {"dataset": "Hospital General Information", "identifier": metadata["identifier"],
                "modified": metadata["modified"], "source": url, "source_sha256": hashlib.sha256(raw).hexdigest(),
                "cms_records": cms_count, "records": len(rows), "additional_records": len(rows) - cms_count,
                "hrsa_source": HRSA, "hrsa_retrieved_utc": datetime.datetime.now(datetime.timezone.utc).date().isoformat(),
                "census_source": CENSUS, "zip_areas": len(zips), "zip_sha256": zip_hash,
                "mapped": sum(bool(row["location_source"]) for row in rows.values()),
                "area_estimates": sum(row["location_source"] == "zip" for row in rows.values()),
                "directory_sha256": directory_hash}
    (DEST / "source.json").write_text(json.dumps(manifest, indent=2) + "\n")
    print(json.dumps(manifest, indent=2))


if __name__ == "__main__":
    meta = json.loads(download(CATALOG))
    source = next(item["downloadURL"] for item in meta["distribution"] if item["mediaType"] == "text/csv")
    build(meta, source, download(source), hrsa_features(), download(CENSUS))

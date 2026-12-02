"""Prepare Care Finder's bundled directory from the official CMS catalog (Python 3)."""
import csv
import gzip
import hashlib
import io
import json
import re
from pathlib import Path
from urllib.request import urlopen

CATALOG = "https://data.cms.gov/provider-data/api/1/metastore/schemas/dataset/items/xubh-q36u"
DEST = Path(__file__).resolve().parents[1] / "server" / "data"
COLUMNS = ("Facility ID", "Facility Name", "Address", "City/Town", "State", "ZIP Code",
           "County/Parish", "Telephone Number", "Hospital Type", "Hospital Ownership", "Emergency Services")
FIELDS = ("provider_id", "hospital_name", "address", "city", "state", "zip_code",
          "county_name", "phone_number", "hospital_type", "hospital_ownership", "emergency_services")


def main():
    with urlopen(CATALOG, timeout=30) as response:
        metadata = json.load(response)
    url = next(item["downloadURL"] for item in metadata["distribution"] if item["mediaType"] == "text/csv")
    with urlopen(url, timeout=60) as response:
        raw = response.read()
    rows = {}
    for row in csv.DictReader(io.StringIO(raw.decode("utf-8-sig"))):
        record = {f: row[c].strip() for f, c in zip(FIELDS, COLUMNS)}
        key = record["provider_id"]
        if key in rows or not re.fullmatch(r"[A-Z0-9]{6}", key):
            raise ValueError(f"Unexpected facility ID {key!r}")
        record["phone_number"] = re.sub(r"\D", "", record["phone_number"])
        record["emergency_services"] = {"Yes": True, "No": False}[record["emergency_services"]]
        rating = row["Hospital overall rating"].strip()
        record["overall_rating"] = None if rating == "Not Available" else int(rating)
        if record["overall_rating"] not in (None, 1, 2, 3, 4, 5):
            raise ValueError(f"Unexpected CMS star rating for {key}")
        record["birthing_friendly"] = {"Y": True, "": None}[row["Meets criteria for birthing friendly designation"].strip()]
        rows[key] = record
    if not rows:
        raise ValueError("CMS returned an empty directory")
    manifest = {"dataset": "Hospital General Information", "identifier": metadata["identifier"],
                "modified": metadata["modified"], "source": url, "records": len(rows),
                "source_sha256": hashlib.sha256(raw).hexdigest()}
    content = json.dumps([rows[k] for k in sorted(rows)], separators=(",", ":"), ensure_ascii=False).encode()
    (DEST / "hospitals.json.gz").write_bytes(gzip.compress(content, mtime=0))
    (DEST / "source.json").write_text(json.dumps(manifest, indent=2) + "\n")
    print(f"Prepared {len(rows)} CMS facilities, release {metadata['modified']}")


if __name__ == "__main__":
    main()

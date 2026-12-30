CREATE TABLE IF NOT EXISTS cf_source (
  id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  manifest JSON NOT NULL,
  loaded_at DATETIME(3) NOT NULL,
  CHECK (id=1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS cf_zip_areas (
  zip_code CHAR(5) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  latitude DOUBLE NOT NULL, longitude DOUBLE NOT NULL,
  CHECK (latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS cf_hospitals (
  provider_id VARCHAR(16) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  legacy_id CHAR(24) CHARACTER SET ascii NULL UNIQUE,
  hospital_name VARCHAR(250) NOT NULL,
  address VARCHAR(250) NOT NULL,
  city VARCHAR(250) NOT NULL,
  state CHAR(2) CHARACTER SET ascii NOT NULL,
  zip_code VARCHAR(10) CHARACTER SET ascii NOT NULL,
  county_name VARCHAR(250) NOT NULL,
  phone_number VARCHAR(32) NOT NULL,
  hospital_type VARCHAR(250) NOT NULL, hospital_ownership VARCHAR(250) NOT NULL,
  emergency_services TINYINT NULL,
  latitude DOUBLE NULL, longitude DOUBLE NULL,
  location_source VARCHAR(32) NULL, facts JSON NOT NULL,
  source_date DATE NOT NULL, source_hash CHAR(64) CHARACTER SET ascii NOT NULL,
  edited TINYINT(1) NOT NULL DEFAULT 0, deleted TINYINT(1) NOT NULL DEFAULT 0,
  revision BIGINT UNSIGNED NOT NULL,
  KEY cf_state_city (state,city), KEY cf_city (city), KEY cf_county (county_name),
  KEY cf_zip (zip_code), KEY cf_lat (latitude),
  KEY cf_name (deleted,hospital_name,provider_id),
  CHECK (revision>0),
  CHECK ((latitude IS NULL AND longitude IS NULL) OR (latitude IS NOT NULL AND longitude IS NOT NULL
      AND latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

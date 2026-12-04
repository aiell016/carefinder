<script setup>
import source from '../../server/data/source.json'
</script>
<template><section class="panel prose"><h1>About Care Finder</h1>
  <p>Tony Aiello’s directory brings together {{ source.records.toLocaleString('en-US') }} hospital listings across the United States.</p>
  <h2>Hospital information</h2>
  <p>CMS Care Compare supplies {{ source.cms_records.toLocaleString('en-US') }} listings from its {{ source.modified }} release, including reported emergency services, ownership, overall star ratings, and Birthing-Friendly designations. <a href="https://data.cms.gov/provider-data/dataset/xubh-q36u">CMS Hospital General Information</a></p>
  <p>The Health Resources and Services Administration (HRSA) adds {{ source.additional_records }} hospital listings, including rehabilitation and long-term care hospitals. Its hospital map supplies facility locations and reported bed counts where available. Counts describe reported capacity. Call the facility for current availability. <a :href="source.hrsa_source">HRSA hospital data</a></p>
  <h2>How nearby search works</h2>
  <p>Choose “Use my location” to share your location for a search, or enter a ZIP code. Results are ordered by straight-line distance. Road distances and travel times can differ.</p>
  <p>ZIP searches start from a Census ZIP Code Tabulation Area reference point. When a facility can only be mapped by its ZIP, its distance is labeled as an estimate. Facilities without a mapped location are still available through the directory. <a href="https://www.census.gov/geographies/reference-files/time-series/geo/gazetteer-files.2026.html">U.S. Census Gazetteer</a></p>
</section></template>

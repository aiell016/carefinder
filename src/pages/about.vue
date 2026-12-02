<script setup>
import source from '../../server/data/source.json'
</script>
<template><section class="panel prose"><h1>About Care Finder</h1>
  <p>Care Finder is Tony Aiello’s hospital directory. Search facilities by city, county, state, name, facility ID, hospital type, or emergency services.</p>
  <h2>Where the data comes from</h2>
  <p>The directory starts with {{ source.records.toLocaleString('en-US') }} facilities from the CMS Hospital General Information release dated {{ source.modified }}. Facility IDs and ZIP codes retain their leading zeros. Administrators can correct a local entry.</p>
  <p>CMS supplies the overall hospital star rating and the Birthing-Friendly designation where available. Emergency services describes what the facility reported in that release. For current availability, call the facility.</p>
  <a href="https://data.cms.gov/provider-data/dataset/xubh-q36u">View the CMS dataset</a>
</section></template>

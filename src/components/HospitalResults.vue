<script setup>
import { useRoute } from 'vue-router'
import { account } from './http.js'
defineProps({ rows: Array, total: Number, page: Number, size: Number, nearby: Boolean })
defineEmits(['page'])
const route = useRoute()
function phone(value) { return value.replace(/^(\d{3})(\d{3})(\d{4})$/, '($1) $2-$3') }
</script>

<template>
  <h2>{{ total.toLocaleString('en-US') }} {{ total === 1 ? 'hospital' : 'hospitals' }}</h2>
  <p v-if="!total">{{ nearby ? 'Try a wider radius or a different ZIP code.' : 'Try a different search term or location.' }}</p>
  <p v-else-if="nearby">Closest first by estimated straight-line distance.</p>
  <details v-for="h in rows" :key="h.provider_id">
    <summary><strong>{{ h.hospital_name }}</strong><span>{{ h.city }}, {{ h.state }}<template v-if="nearby"> · {{ h.distance_miles.toFixed(1) }} mi<span v-if="h.location_source === 'zip'" class="inline-note"> (ZIP-area estimate)</span></template></span></summary>
    <div class="details">
      <address><template v-if="h.address">{{ h.address }}<br></template>{{ h.city }}, {{ h.state }} {{ h.zip_code }}</address>
      <a v-if="h.phone_number" :href="'tel:+1' + h.phone_number">{{ phone(h.phone_number) }}</a>
      <dl>
        <dt>Facility ID</dt><dd>{{ h.provider_id }}</dd>
        <dt v-if="h.county_name">County</dt><dd v-if="h.county_name">{{ h.county_name }}</dd>
        <dt>Hospital type</dt><dd>{{ h.hospital_type }}</dd>
        <dt>Ownership</dt><dd>{{ h.hospital_ownership || 'Not reported' }}</dd>
        <dt>Emergency services</dt><dd>{{ h.emergency_services === true ? 'Yes' : h.emergency_services === false ? 'No' : 'Not reported' }}</dd>
        <dt>Reported beds</dt><dd>{{ h.reported_beds ?? 'Not reported' }}</dd>
        <dt>Certified beds</dt><dd>{{ h.certified_beds ?? 'Not reported' }}</dd>
        <template v-if="h.cms_listed">
          <dt>CMS overall rating</dt><dd>{{ h.overall_rating ? h.overall_rating + ' of 5 stars' : 'Not available' }}</dd>
          <dt>CMS Birthing-Friendly designation</dt><dd>{{ h.birthing_friendly ? 'Designated' : 'Not listed' }}</dd>
        </template>
      </dl>
      <small>{{ h.cms_listed ? 'CMS Care Compare · ' + h.source_date : 'HRSA hospital directory' }}<template v-if="h.reported_beds || h.certified_beds"> · Bed counts from HRSA</template><template v-if="h.edited"> · Locally edited</template> · <RouterLink to="/about">Data sources</RouterLink></small>
      <div v-if="account?.admin" class="admin-controls">
        <RouterLink :to="{ path: '/edit/' + h.provider_id, query: { back: route.fullPath } }">Edit hospital</RouterLink>
        <details><summary>View JSON</summary><pre>{{ JSON.stringify(h, null, 2) }}</pre></details>
      </div>
    </div>
  </details>
  <div v-if="total > size || page > 1" class="actions pager">
    <button :disabled="page <= 1" @click="$emit('page', page - 1)">Previous</button><span>Page {{ page }}</span>
    <button :disabled="page * size >= total" @click="$emit('page', page + 1)">Next</button>
  </div>
</template>

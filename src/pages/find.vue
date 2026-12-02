<script setup>
import { ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { account, request } from '../components/http.js'
const props = defineProps({ list: Boolean })
const route = useRoute(), router = useRouter()
const labels = { city: 'City', county: 'County', state: 'State', city_state: 'City and state', type: 'Hospital type', id: 'Facility ID', name: 'Hospital name', emergency: 'Emergency services' }
const mode = ref('city'), term = ref(''), state = ref('WI'), emergency = ref('true')
const rows = ref([]), total = ref(0), page = ref(1), busy = ref(false), searched = ref(false), error = ref('')
const size = 25
function search() {
  const query = { mode: mode.value }
  if (mode.value === 'emergency') query.q = emergency.value
  else query.q = term.value.trim()
  if (mode.value === 'city_state') query.state = state.value.trim().toUpperCase()
  router.push({ path: '/find', query })
}
function changePage(n) { router.push({ path: route.path, query: { ...route.query, page: n } }) }
function phone(value) { return value.replace(/^(\d{3})(\d{3})(\d{4})$/, '($1) $2-$3') }

watch(() => [route.fullPath, props.list], async (_, __, cleanup) => {
  if (!['/find', '/list'].includes(route.path)) return
  const abort = new AbortController(); cleanup(() => abort.abort())
  const q = route.query
  mode.value = typeof q.mode === 'string' && Object.hasOwn(labels, q.mode) ? q.mode : 'city'
  term.value = typeof q.q === 'string' ? q.q : ''
  state.value = typeof q.state === 'string' ? q.state : 'WI'
  emergency.value = q.q === 'false' ? 'false' : 'true'
  page.value = /^\d{1,5}$/.test(q.page || '') ? Math.max(1, Number(q.page)) : 1
  const kind = props.list ? 'state' : mode.value
  const value = props.list ? state.value : term.value
  rows.value = []; total.value = 0; error.value = ''; busy.value = false
  searched.value = Boolean(value)
  if (!searched.value) return
  busy.value = true
  const parts = [kind, value]
  if (kind === 'city_state') parts.push(state.value)
  try {
    const result = await request('/hospitals/' + parts.map(encodeURIComponent).join('/') + '?limit=' + size + '&offset=' + ((page.value - 1) * size), { signal: abort.signal })
    if (!abort.signal.aborted) { rows.value = result.data; total.value = result.total }
  } catch (e) { if (!abort.signal.aborted) error.value = e.message }
  finally { if (!abort.signal.aborted) busy.value = false }
}, { immediate: true })
</script>
<template>
  <section class="panel">
    <h1>{{ list ? 'State hospital lists' : 'Find care' }}</h1>
    <div v-if="list" class="choices">
      <RouterLink to="/list?state=WI" :aria-current="state === 'WI' ? 'page' : undefined">Wisconsin</RouterLink>
      <RouterLink to="/list?state=IL" :aria-current="state === 'IL' ? 'page' : undefined">Illinois</RouterLink>
    </div>
    <form v-else class="search" @submit.prevent="search">
      <label>Search by<select v-model="mode"><option v-for="(label, key) in labels" :key="key" :value="key">{{ label }}</option></select></label>
      <label v-if="mode === 'emergency'">Emergency services<select v-model="emergency"><option value="true">Reported</option><option value="false">Not reported as offered</option></select></label>
      <label v-else>{{ mode === 'city_state' ? 'City' : labels[mode] }}<input v-model="term" required maxlength="160" :placeholder="mode === 'city' || mode === 'city_state' ? 'e.g. Kenosha' : mode === 'state' ? 'e.g. WI' : ''"></label>
      <label v-if="mode === 'city_state'">State abbreviation<input v-model="state" minlength="2" maxlength="2" required></label>
      <button class="primary">Search</button>
    </form>
  </section>
  <section v-if="searched" class="panel results" aria-label="Search results">
    <p v-if="busy" role="status">Searching…</p><p v-else-if="error" role="alert">{{ error }}</p>
    <template v-else>
      <h2>{{ total.toLocaleString('en-US') }} {{ total === 1 ? 'hospital' : 'hospitals' }}</h2>
      <p v-if="!total">Try a different search term or location.</p>
      <details v-for="h in rows" :key="h.provider_id">
        <summary><strong>{{ h.hospital_name }}</strong><span>{{ h.city }}, {{ h.state }}</span></summary>
        <div class="details"><address>{{ h.address }}<br>{{ h.city }}, {{ h.state }} {{ h.zip_code }}</address>
          <a :href="'tel:+1' + h.phone_number">{{ phone(h.phone_number) }}</a>
          <dl><dt>Facility ID</dt><dd>{{ h.provider_id }}</dd><dt>County</dt><dd>{{ h.county_name }}</dd>
            <dt>Hospital type</dt><dd>{{ h.hospital_type }}</dd><dt>Ownership</dt><dd>{{ h.hospital_ownership }}</dd>
            <dt>Emergency services</dt><dd>{{ h.emergency_services ? 'Yes' : 'No' }}</dd>
            <dt>CMS overall rating</dt><dd>{{ h.overall_rating ? h.overall_rating + ' of 5 stars' : 'Not available' }}</dd>
            <dt>CMS Birthing-Friendly designation</dt><dd>{{ h.birthing_friendly ? 'Designated' : 'Not listed' }}</dd>
          </dl><small>CMS release {{ h.source_date }}{{ h.edited ? ' · Locally edited' : '' }}</small>
          <div v-if="account?.admin" class="admin-controls">
            <RouterLink :to="{ path: '/edit/' + h.provider_id, query: { back: route.fullPath } }">Edit hospital</RouterLink>
            <details><summary>View JSON</summary><pre>{{ JSON.stringify(h, null, 2) }}</pre></details>
          </div>
        </div>
      </details>
      <div v-if="total > size || page > 1" class="actions pager">
        <button :disabled="page <= 1" @click="changePage(page - 1)">Previous</button><span>Page {{ page }}</span>
        <button :disabled="page * size >= total" @click="changePage(page + 1)">Next</button>
      </div>
    </template>
  </section>
</template>

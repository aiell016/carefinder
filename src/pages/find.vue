<script setup>
import { ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { states } from '../states.js'
import HospitalResults from '../components/HospitalResults.vue'
import { request } from '../components/http.js'
const props = defineProps({ list: Boolean })
const route = useRoute(), router = useRouter()
const labels = { city: 'City', zip: 'Exact ZIP code', county: 'County', state: 'State', city_state: 'City and state', type: 'Hospital type', id: 'Facility ID', name: 'Hospital name', emergency: 'Emergency services' }
const mode = ref('city'), term = ref(''), state = ref(''), emergency = ref('true')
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
watch(() => [route.fullPath, props.list], async (_, __, cleanup) => {
  if (!['/find', '/list'].includes(route.path)) return
  const abort = new AbortController(); cleanup(() => abort.abort())
  const q = route.query
  mode.value = typeof q.mode === 'string' && Object.hasOwn(labels, q.mode) ? q.mode : 'city'
  term.value = typeof q.q === 'string' ? q.q : ''
  state.value = typeof q.state === 'string' ? q.state : ''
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
    <div v-if="list" class="search">
      <label>State or territory<select :value="state" @change="router.push({ path: '/list', query: { state: $event.target.value } })">
        <option disabled value="">Choose a state or territory</option><option v-for="(name, code) in states" :key="code" :value="code">{{ name }}</option>
      </select></label>
    </div>
    <p v-else><RouterLink to="/nearby">Find hospitals near me or near a ZIP code</RouterLink></p>
    <form v-if="!list" class="search" @submit.prevent="search">
      <label>Search by<select v-model="mode"><option v-for="(label, key) in labels" :key="key" :value="key">{{ label }}</option></select></label>
      <label v-if="mode === 'emergency'">Emergency services<select v-model="emergency"><option value="true">Reported</option><option value="false">Not reported as offered</option></select></label>
      <label v-else-if="mode === 'state'">State or territory<select v-model="term" required>
        <option disabled value="">Choose a state or territory</option><option v-for="(name, code) in states" :key="code" :value="code">{{ name }}</option>
      </select></label>
      <label v-else>{{ mode === 'city_state' ? 'City' : labels[mode] }}<input v-model="term" required maxlength="160" :placeholder="mode === 'city' || mode === 'city_state' ? 'e.g. Kenosha' : mode === 'state' ? 'e.g. WI' : ''"></label>
      <label v-if="mode === 'city_state'">State or territory<select v-model="state" required>
        <option disabled value="">Choose a state or territory</option><option v-for="(name, code) in states" :key="code" :value="code">{{ name }}</option>
      </select></label>
      <button class="primary">Search</button>
    </form>
  </section>
  <section v-if="searched" class="panel results" aria-label="Search results">
    <p v-if="busy" role="status">Searching…</p><p v-else-if="error" role="alert">{{ error }}</p>
    <HospitalResults v-else :rows="rows" :total="total" :page="page" :size="size" @page="changePage" />
  </section>
</template>

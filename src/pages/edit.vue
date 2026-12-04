<script setup>
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { request } from '../components/http.js'
import { directoryReturn } from '../router/index.js'
const route = useRoute(), router = useRouter()
const fields = { hospital_name: 'Hospital name', address: 'Address', city: 'City', state: 'State abbreviation', zip_code: 'ZIP code', county_name: 'County', phone_number: 'Telephone number', hospital_type: 'Hospital type', hospital_ownership: 'Ownership' }
const hospital = ref(null), error = ref(''), busy = ref(false), deleting = ref(false)
const back = computed(() => directoryReturn(route.query.back))
watch(() => route.params.id, async (id, _, cleanup) => {
  const abort = new AbortController(); cleanup(() => abort.abort())
  hospital.value = null; error.value = ''; deleting.value = false
  if (!id) { error.value = 'Choose a hospital in the directory to edit.'; return }
  try {
    const { data } = await request('/hospitals/id/' + encodeURIComponent(id), { signal: abort.signal })
    if (abort.signal.aborted) return
    if (!data[0]) throw new Error('Hospital no longer listed.')
    hospital.value = data[0]
  } catch (e) { if (!abort.signal.aborted) error.value = e.message }
}, { immediate: true })
async function save(remove = false) {
  error.value = ''; busy.value = true
  try {
    const h = hospital.value
    const body = remove ? { revision: h.revision } : { ...h, location: {
      latitude: h.location.latitude === '' ? null : h.location.latitude,
      longitude: h.location.longitude === '' ? null : h.location.longitude } }
    await request('/hospitals/id/' + encodeURIComponent(h.provider_id), { method: remove ? 'DELETE' : 'PUT', body })
    await router.replace(back.value)
  } catch (e) { error.value = e.message }
  finally { busy.value = false }
}
</script>
<template><section class="panel editor">
  <RouterLink :to="back">Back to directory</RouterLink><h1>Edit hospital</h1>
  <p v-if="error" role="alert">{{ error }}</p>
  <form v-if="hospital" @submit.prevent="save(false)">
    <p>Facility ID {{ hospital.provider_id }}</p>
    <div class="field-grid">
      <label v-for="(label, key) in fields" :key="key">{{ label }}<input v-model="hospital[key]" :maxlength="key === 'state' ? 2 : 250" :required="['hospital_name', 'city', 'state', 'zip_code', 'hospital_type'].includes(key)"></label>
      <label>Emergency services<select v-model="hospital.emergency_services"><option :value="null">Not reported</option><option :value="true">Yes</option><option :value="false">No</option></select></label>
      <label>Latitude<input v-model.number="hospital.location.latitude" type="number" step="any" min="-90" max="90"></label>
      <label>Longitude<input v-model.number="hospital.location.longitude" type="number" step="any" min="-180" max="180"></label>
    </div>
    <div class="actions"><button class="primary" :disabled="busy">Save changes</button><RouterLink :to="back">Cancel</RouterLink></div>
  </form>
  <div v-if="hospital" class="remove">
    <button v-if="!deleting" class="link danger" @click="deleting = true">Remove from directory</button>
    <template v-else><p>Remove {{ hospital.hospital_name }} from search results?</p><div class="actions"><button :disabled="busy" @click="save(true)">Confirm removal</button><button :disabled="busy" @click="deleting = false">Keep hospital</button></div></template>
  </div>
</section></template>

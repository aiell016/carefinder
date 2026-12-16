<script setup>
import { onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { request } from '../components/http.js'
import HospitalResults from '../components/HospitalResults.vue'

const zip = ref(''), radius = ref(25), origin = shallowRef(null)
const phase = ref(''), error = ref(''), rows = ref([]), total = ref(0), page = ref(1)
const size = 25
let sequence = 0, controller

function clearResults() {
  controller?.abort()
  sequence++
  rows.value = []
  error.value = ''
  phase.value = ''
}
onBeforeUnmount(clearResults)

async function lookup(point, newPage = 1) {
  clearResults()
  origin.value = point
  const ticket = sequence
  controller = new AbortController()
  page.value = newPage
  phase.value = 'searching'
  try {
    const result = await request('/hospitals/nearby', { method: 'POST', signal: controller.signal,
      body: { ...point, radius: radius.value, limit: size, offset: (newPage - 1) * size } })
    if (ticket !== sequence) return
    rows.value = result.data
    total.value = result.total
    phase.value = 'done'
  } catch (e) {
    if (ticket === sequence) { error.value = e.message; phase.value = '' }
  }
}

function locate() {
  clearResults()
  origin.value = null
  if (!navigator.geolocation) { error.value = 'Location is unavailable in this browser. Enter a ZIP code below.'; return }
  phase.value = 'locating'
  const ticket = sequence
  navigator.geolocation.getCurrentPosition(({ coords }) => {
    if (ticket !== sequence) return
    lookup({ latitude: Number(coords.latitude.toFixed(4)), longitude: Number(coords.longitude.toFixed(4)) })
  }, (e) => {
    if (ticket !== sequence) return
    error.value = e.code === 1 ? 'Location access is off. Enter a ZIP code to search nearby, or enable location access in your browser settings and try again.' : 'Your location could not be found. Enter a ZIP code to search nearby.'
    phase.value = ''
  }, { maximumAge: 60000, timeout: 12000 })
}
// Geolocation uses the browser’s own permission prompt and respects denial.
onMounted(locate)
</script>

<template>
  <section class="panel near-panel">
    <h1>Hospitals near you</h1>
    <p>CareFinder searches near your location when permitted. You can also enter a U.S. ZIP code.</p>
    <label class="radius">Search radius<select v-model.number="radius" @change="origin && lookup(origin)">
      <option v-for="miles in [10, 25, 50, 100, 250]" :key="miles" :value="miles">{{ miles }} miles</option>
    </select></label>
    <div class="near-origins">
      <button class="primary" type="button" @click="locate">Use my location</button>
      <span>or</span>
      <form class="zip-search" @submit.prevent="lookup({ zip })">
        <label>ZIP code<input v-model.trim="zip" required inputmode="numeric" enterkeyhint="search" autocomplete="postal-code" pattern="[0-9]{5}" maxlength="5" placeholder="e.g. 53140"></label>
        <button type="submit">Search by ZIP</button>
      </form>
    </div>
    <p><RouterLink to="/find">Search by city, name, or services</RouterLink> · <RouterLink to="/home">About the directory</RouterLink></p>
  </section>
  <p v-if="phase === 'locating'" role="status">Finding your location…</p>
  <p v-if="phase === 'searching'" role="status">Searching for nearby hospitals…</p>
  <p v-if="error" role="alert">{{ error }}</p>
  <section v-if="phase === 'done'" class="panel" aria-label="Nearby results">
    <p class="result-origin">Within {{ radius }} miles of {{ origin.zip ? 'ZIP ' + origin.zip : 'your location' }}</p>
    <HospitalResults nearby :rows="rows" :total="total" :page="page" :size="size" @page="n => lookup(origin, n)" />
  </section>
</template>

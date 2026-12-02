<script setup>
import source from '../../server/data/source.json'
import mark from '../assets/doctor.png'
</script>
<template>
  <section class="hero">
    <div><h1>Find a hospital</h1>
      <p>Search {{ source.records.toLocaleString('en-US') }} U.S. hospital listings by location, name, or services. Each listing includes contact information and the details reported by Medicare.</p>
      <RouterLink class="primary" to="/find">Search hospitals</RouterLink>
    </div>
    <img :src="mark" alt="" width="150" height="150">
  </section>
  <section class="panel"><h2>Browse by state</h2>
    <div class="choices"><RouterLink to="/list?state=WI">Wisconsin hospitals</RouterLink><RouterLink to="/list?state=IL">Illinois hospitals</RouterLink></div>
  </section>
</template>

<script setup>
import source from '../../server/data/source.json'
import mark from '../assets/doctor.png'
</script>
<template>
  <section class="hero">
    <div><h1>Find a hospital</h1>
      <p>Search {{ source.records.toLocaleString('en-US') }} U.S. hospital listings by location, name, or services. See which hospitals are closest, compare reported services, and find contact details.</p>
      <div class="actions"><RouterLink class="primary" to="/nearby">Find hospitals near me</RouterLink><RouterLink to="/find">Search hospitals</RouterLink></div>
    </div>
    <img :src="mark" alt="" width="150" height="150">
  </section>
  <section class="panel"><h2>Browse by state</h2>
    <p>Browse hospital listings across all 50 states, the District of Columbia, and U.S. territories.</p>
    <RouterLink to="/list">Choose a state or territory</RouterLink>
  </section>
</template>

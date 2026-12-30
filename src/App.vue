<script setup>
import { ref, watch } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { account, request } from './components/http.js'
import mark from './assets/doctor.png'
const router = useRouter(), route = useRoute()
const error = ref('')
watch(account, user => {
  if (!user && route.meta.auth) router.replace({ path: '/login', query: { next: route.fullPath } })
})
async function logout() {
  try {
    await request('/users/logout', { method: 'POST', body: {} })
    await router.replace('/home')
    account.value = null
    error.value = ''
  } catch (e) { error.value = e.message }
}
</script>

<template>
  <a class="skip" href="#content" @click.prevent="$refs.main.focus()">Skip to content</a>
  <header><div class="bar">
    <RouterLink class="brand" to="/home"><img :src="mark" alt="">Care Finder</RouterLink>
    <nav aria-label="Main navigation">
      <RouterLink to="/nearby">Nearby</RouterLink>
      <RouterLink to="/find">Find care</RouterLink>
      <RouterLink to="/list">State lists</RouterLink>
      <RouterLink to="/about">About</RouterLink>
      <button v-if="account" class="sign" @click="logout">Sign out</button>
      <RouterLink v-else class="sign" to="/login">Sign in</RouterLink>
    </nav>
  </div></header>
  <main id="content" ref="main" tabindex="-1">
    <p role="status">This copy is available for searches. For new accounts and the current directory,
      <a href="https://carefinder.aiello.io/#/nearby">visit Care Finder at its new address</a>.</p>
    <p v-if="error" role="alert">{{ error }}</p><RouterView />
  </main>
  <footer>Care Finder · <a href="https://aiello.io/">Aiello.io</a></footer>
</template>

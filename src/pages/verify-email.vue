<script setup>
import { ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { request } from '../components/http.js'
const route = useRoute(), router = useRouter(), busy = ref(false), error = ref(''), done = ref(false)
const token = typeof route.query.token === 'string' ? route.query.token : ''
async function verify() {
  busy.value = true; error.value = ''
  try {
    await request('/users/verify-email', { method: 'POST', body: { token } })
    done.value = true
    await router.replace('/verify-email')
  } catch (e) { error.value = e.message } finally { busy.value = false }
}
</script>
<template>
  <section class="panel form-panel">
    <h1>Verify your email</h1>
    <p v-if="done" role="status">Your email is verified. You can sign in now.</p>
    <p v-else-if="!token">This verification link is incomplete. Request a new one from the sign-in page.</p>
    <p v-else>Confirm that this email address belongs to you.</p>
    <p v-if="error" role="alert">{{ error }}</p>
    <div class="actions">
      <button v-if="token && !done" class="primary" :disabled="busy" @click="verify">Verify email</button>
      <RouterLink to="/login">{{ done ? 'Sign in' : 'Return to sign in' }}</RouterLink>
    </div>
  </section>
</template>

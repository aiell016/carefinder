<script setup>
import { reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { request, setAccount } from '../components/http.js'
import { directoryReturn } from '../router/index.js'
const route = useRoute(), router = useRouter()
const register = ref(false), busy = ref(false), error = ref(''), notice = ref('')
const form = reactive({ firstName: '', lastName: '', email: '', password: '' })
function toggle() { register.value = !register.value; error.value = ''; notice.value = ''; form.password = '' }
async function submit() {
  busy.value = true; error.value = ''; notice.value = ''
  try {
    const { data } = await request('/users/' + (register.value ? 'register' : 'login'), { method: 'POST', body: form })
    if (data.verificationRequired) { notice.value = data.message; register.value = false; form.password = ''; return }
    form.password = ''; setAccount(data)
    const next = route.query.next
    await router.replace(typeof next === 'string' && /^\/edit\/[a-z0-9]{6}$/i.test(next) && data.admin ? next : next === '/admin/users' && data.admin ? next : directoryReturn(next))
  } catch (e) { error.value = e.message }
  finally { busy.value = false }
}
async function resend() {
  busy.value = true; error.value = ''; notice.value = ''
  try {
    const { data } = await request('/users/resend-verification', { method: 'POST', body: { email: form.email, password: form.password } })
    notice.value = data.message
  } catch (e) { error.value = e.message } finally { busy.value = false }
}
</script>
<template><section class="panel form-panel">
  <h1>{{ register ? 'Create an account' : 'Sign in' }}</h1>
  <form @submit.prevent="submit">
    <template v-if="register"><label>First name<input v-model="form.firstName" autocomplete="given-name" maxlength="100" required></label>
      <label>Last name<input v-model="form.lastName" autocomplete="family-name" maxlength="100" required></label></template>
    <label>Email<input v-model="form.email" type="email" autocomplete="email" required></label>
    <label>Password<input v-model="form.password" type="password" :autocomplete="register ? 'new-password' : 'current-password'" :minlength="register ? 12 : 1" maxlength="128" required></label>
    <small v-if="register">Use at least 12 characters.</small>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-if="notice" role="status">{{ notice }}</p>
    <div class="actions"><button class="primary" :disabled="busy">{{ register ? 'Create account' : 'Sign in' }}</button>
      <button type="button" class="link" :disabled="busy" @click="toggle">{{ register ? 'Use an existing account' : 'Create an account' }}</button></div>
    <button v-if="!register" type="button" class="link" :disabled="busy || !form.email || !form.password" @click="resend">Resend verification email</button>
  </form>
</section></template>

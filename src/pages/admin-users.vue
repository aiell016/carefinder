<script setup>
import { ref, onMounted } from 'vue'
import { request } from '../components/http.js'

const users = ref([]), total = ref(0), offset = ref(0), q = ref(''), status = ref('all')
const filters = ref({ q: '', status: 'all' }), busy = ref(false), error = ref(''), notice = ref('')
const deleting = ref(null), confirmation = ref('')
const date = value => value ? new Date(value).toLocaleString() : 'Not recorded'
async function load(page = 0) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    const params = new URLSearchParams({ ...filters.value, offset: String(page) })
    const { data } = await request('/users/admin/accounts?' + params)
    users.value = data.users
    total.value = data.total
    offset.value = page
    deleting.value = null
    confirmation.value = ''
  } catch (e) { error.value = e.message } finally { busy.value = false }
}
function search() { filters.value = { q: q.value.trim(), status: status.value }; notice.value = ''; load() }
async function toggle(user) {
  if (busy.value) return
  busy.value = true; error.value = ''; notice.value = ''
  try {
    await request('/users/admin/accounts/' + user.id, { method: 'PATCH', body: { disabled: !user.disabled } })
    notice.value = user.email + (user.disabled ? ' reactivated.' : ' suspended and signed out.')
  } catch (e) { error.value = e.message; busy.value = false; return }
  busy.value = false
  await load(offset.value)
}
async function remove(user) {
  if (busy.value || confirmation.value !== user.email) return
  busy.value = true; error.value = ''; notice.value = ''
  try {
    await request('/users/admin/accounts/' + user.id, { method: 'DELETE', body: { confirmEmail: confirmation.value } })
    notice.value = 'Account deleted.'
  } catch (e) { error.value = e.message; busy.value = false; return }
  busy.value = false
  await load(users.value.length === 1 ? Math.max(0, offset.value - 50) : offset.value)
}
onMounted(() => load())
</script>

<template>
  <h1>User management</h1>
  <section class="panel" aria-label="Account directory">
    <form class="search" @submit.prevent="search">
      <label>Search by name or email <input v-model="q" maxlength="100" type="search"></label>
      <label>Account status
        <select v-model="status"><option value="all">All accounts</option><option value="active">Active</option><option value="suspended">Suspended</option></select>
      </label>
      <button class="primary" :disabled="busy">Search</button>
    </form>
    <p role="alert" v-if="error">{{ error }}</p>
    <p role="status">{{ busy ? 'Loading…' : notice || total + ' account(s)' }}</p>
    <div v-if="users.length" class="user-table">
      <table>
        <thead><tr><th scope="col">Account</th><th scope="col">Status</th><th scope="col">Created / last sign-in</th><th scope="col">Actions</th></tr></thead>
        <tbody>
          <tr v-for="user in users" :key="user.id">
            <td><strong>{{ user.firstName }} {{ user.lastName }}</strong><br>{{ user.email }}<br><small>{{ user.admin ? 'Administrator' : 'Reader' }}</small></td>
            <td>{{ user.disabled ? 'Suspended' : 'Active' }}<br><small>{{ user.emailVerifiedAt ? 'Email verified' : 'Email unverified' }}</small></td>
            <td><small>Created: {{ date(user.createdAt) }}<br>Last sign-in: {{ date(user.lastLoginAt) }}</small></td>
            <td>
              <small v-if="user.admin">Protected account</small>
              <template v-else>
                <div class="user-actions">
                  <button :disabled="busy" @click="toggle(user)">{{ user.disabled ? 'Reactivate' : 'Suspend' }}</button>
                  <button class="danger" :disabled="busy" @click="deleting = user.id; confirmation = ''">Delete</button>
                </div>
                <form v-if="deleting === user.id" class="delete-confirm" @submit.prevent="remove(user)">
                  <p>Delete permanently and revoke all sessions? Type the account email to confirm.</p>
                  <label>Confirm email <input v-model="confirmation" autocomplete="off" required></label>
                  <div class="user-actions"><button class="danger" :disabled="busy || confirmation !== user.email">Delete permanently</button><button type="button" @click="deleting = null; confirmation = ''">Cancel</button></div>
                </form>
              </template>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-else-if="!busy && !error">No accounts match.</p>
    <div v-if="total > 50" class="actions"><button :disabled="busy || !offset" @click="load(offset - 50)">Previous</button><span>{{ offset + 1 }}–{{ Math.min(offset + 50, total) }} of {{ total }}</span><button :disabled="busy || offset + 50 >= total" @click="load(offset + 50)">Next</button></div>
  </section>
</template>

<style scoped>
.user-table { overflow-x: auto; }
table { border-collapse: collapse; width: 100%; text-align: left; }
th, td { padding: .8rem .65rem; vertical-align: top; border-bottom: 1px solid var(--line); overflow-wrap: anywhere; }
th { color: var(--navy); }
.user-actions { display: flex; gap: .5rem; flex-wrap: wrap; }
.delete-confirm { margin-top: .75rem; border: 1px solid #902a23; padding: .7rem; border-radius: .4rem; min-width: 12rem; }
.delete-confirm .user-actions { margin-top: .5rem; }
.delete-confirm p { font-size: .9rem; margin: 0 0 .5rem; }
</style>

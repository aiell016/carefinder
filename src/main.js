import { createApp } from 'vue'
import App from './App.vue'
import router from './router/index.js'
import { request, setAccount } from './components/http.js'
import './style.css'

async function start() {
  try { setAccount((await request('/users/me')).data) } catch { /* The public directory works without a session. */ }
  createApp(App).use(router).mount('#app')
}
start()

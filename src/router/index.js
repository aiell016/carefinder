import { createRouter, createWebHashHistory } from 'vue-router'
import Home from '../pages/home.vue'
import Nearby from '../pages/nearby.vue'
import Find from '../pages/find.vue'
import About from '../pages/about.vue'
import Login from '../pages/login.vue'
import Edit from '../pages/edit.vue'
import Missing from '../pages/404.vue'
import AdminUsers from '../pages/admin-users.vue'
import VerifyEmail from '../pages/verify-email.vue'
import { account } from '../components/http.js'

const router = createRouter({ history: createWebHashHistory(), routes: [
  { path: '/', redirect: '/nearby' },
  { path: '/home', component: Home },
  { path: '/about', component: About },
  { path: '/login', component: Login },
  { path: '/verify-email', component: VerifyEmail },
  { path: '/nearby', component: Nearby },
  { path: '/find', component: Find },
  { path: '/list', component: Find, props: { list: true } },
  { path: '/wisconsin', redirect: { path: '/list', query: { state: 'WI' } } },
  { path: '/illinois', redirect: { path: '/list', query: { state: 'IL' } } },
  { path: '/admin/users', component: AdminUsers, meta: { auth: true, admin: true } },
  { path: '/edit/:id?', component: Edit, meta: { auth: true, admin: true } },
  { path: '/:pathMatch(.*)*', component: Missing }
] })
router.beforeEach(to => {
  if (to.meta.auth && !account.value) return { path: '/login', query: { next: to.fullPath } }
  if (to.meta.admin && !account.value?.admin) return '/find'
})
export function directoryReturn(value) {
  return typeof value === 'string' && /^\/(?:find|list|nearby)(?:\?|$)/.test(value) ? value : '/find'
}
export default router

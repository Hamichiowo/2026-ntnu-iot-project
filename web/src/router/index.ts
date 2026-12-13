import { createRouter, createWebHistory } from 'vue-router';
import { checkSession, useAuth } from '../composables/useAuth';
import { OPEN_ROUTES, useDevMode } from '../composables/useDevMode';

// Every page is its own chunk, loaded when first visited (Chart.js only comes with the pages that draw charts).
const routes = [
  { path: '/login', name: 'Login', component: () => import('../views/LoginView.vue'), meta: { public: true } },
  // 首頁（所有人）；其他頁面要開啟開發者模式（useDevMode.ts）
  { path: '/', name: 'Home', component: () => import('../views/HomeView.vue') },
  // 智慧衣夾
  { path: '/overview', name: 'Overview', component: () => import('../views/OverviewView.vue') },
  { path: '/start', name: 'StartFlow', component: () => import('../views/StartFlowView.vue') },
  { path: '/devices', name: 'Devices', component: () => import('../views/DevicesView.vue') },
  { path: '/clips/:id', name: 'ClipDetail', component: () => import('../views/ClipDetailView.vue') },
  // 衣物管理：衣物列表 → 衣物詳細；全部晾衣紀錄 → 單筆紀錄
  { path: '/garments', name: 'Garments', component: () => import('../views/GarmentsView.vue') },
  { path: '/garments/:id', name: 'GarmentDetail', component: () => import('../views/GarmentDetailView.vue') },
  { path: '/sessions', name: 'Sessions', component: () => import('../views/SessionsView.vue') },
  { path: '/sessions/:id', name: 'SessionDetail', component: () => import('../views/SessionDetailView.vue') },
  { path: '/sessions/:id/time', name: 'SessionTimeEdit', component: () => import('../views/SessionTimeEditView.vue') },
  { path: '/weather', name: 'Weather', component: () => import('../views/WeatherView.vue') },
  // 空氣盒子（MAPS）：清單併入設備狀況
  { path: '/devices/:id', name: 'DeviceDetail', component: () => import('../views/DeviceDetailView.vue') },
  { path: '/history', name: 'History', component: () => import('../views/HistoryView.vue') },
  { path: '/settings', name: 'Settings', component: () => import('../views/SettingsView.vue') },
  { path: '/training-candidates', name: 'TrainingCandidates', component: () => import('../views/TrainingCandidatesView.vue') },
  // 舊網址
  { path: '/air', redirect: '/devices' },
];

export const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior: (to, _from, saved) => saved ?? (to.hash ? { el: to.hash, behavior: 'smooth' } : { top: 0 }),
});

router.beforeEach(async (to) => {
  const { authenticated, checked } = useAuth();
  if (!checked.value) await checkSession();
  if (to.meta.public) {
    if (to.name === 'Login' && authenticated.value) return '/';
    return true;
  }
  if (!authenticated.value) return { name: 'Login', query: { redirect: to.fullPath } };
  if (!useDevMode().devMode.value && !OPEN_ROUTES.has(String(to.name))) return { name: 'Home' };
  return true;
});

import { createApp } from 'vue';
import { createRouter, createWebHistory } from 'vue-router';
import App from './App.vue';
import HostView from './views/HostView.vue';
import PlayView from './views/PlayView.vue';
import './style.css';

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', redirect: '/play' },
    { path: '/host', component: HostView },
    { path: '/play', component: PlayView },
    { path: '/:pathMatch(.*)*', redirect: '/play' },
  ],
});

// Never leak the track in the browser tab.
router.afterEach(() => {
  document.title = 'Blind Test';
});

createApp(App).use(router).mount('#app');

import { createApp } from 'vue';
import App from './App.vue';

let first, second;
const mount = () => { if (!first) { first = createApp(App); first.mount('#first'); } };
document.querySelector('#mount').addEventListener('click', mount);
document.querySelector('#unmount').addEventListener('click', () => { first?.unmount(); first = undefined; second?.unmount(); second = undefined; });
document.querySelector('#second').addEventListener('click', () => { if (!second) { second = createApp(App); second.mount('#another'); } });
mount();

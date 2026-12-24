// oxlint-disable-next-line import/no-unassigned-import -- Vite loads this stylesheet for its side effects.
import 'virtual:uno.css'
// oxlint-disable-next-line import/no-unassigned-import -- Vite loads this stylesheet for its side effects.
import './styles.css'
import { createApp } from 'vue'
import App from './App.vue'

createApp(App).mount('#app')

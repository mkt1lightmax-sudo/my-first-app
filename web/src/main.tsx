import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { registerServiceWorker } from './lib/push'
import { watchStaleBuild } from './lib/staleBuild'

watchStaleBuild()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// สำหรับแจ้งเตือนเด้ง (Web Push)
registerServiceWorker()

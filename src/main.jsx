import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import { initPerformance } from './lib/perf.js'
import { startTheme } from './lib/themeStore.js'

// Light / dark: the boot script in index.html already applied it; this keeps it live.
startTheme()

// Performance Monitoring: the hosted (production) dashboard only; a no-op on localhost.
initPerformance()

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

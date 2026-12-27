import { Buffer } from 'buffer'
import { createRoot } from 'react-dom/client'
import App from './App'
import './style.css'
Object.defineProperty(globalThis, 'Buffer', { value: Buffer, writable: true })
createRoot(document.getElementById('root')!).render(<App />)

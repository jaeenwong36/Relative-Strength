/**
 * vite.config.js  —  Frontend build tool configuration
 * ------------------------------------------------------
 * No proxy needed: the frontend calls the backend directly at
 * the URL defined by VITE_API_URL in .env (default: http://localhost:3000).
 * The backend handles CORS so browser cross-origin requests succeed.
 */
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
})

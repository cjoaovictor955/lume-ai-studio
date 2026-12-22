import { defineConfig } from 'vite'

export default defineConfig(({ mode }) => ({
  build: { license: mode === 'pages' ? { fileName: 'licenses.txt' } : false },
}))

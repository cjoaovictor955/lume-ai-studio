import { defineConfig } from 'vite'

export default defineConfig(({ mode }) => ({
  build: {
    // Existing tabs can still request lazy chunks from the previous release.
    emptyOutDir: mode !== 'pages',
    license: mode === 'pages' ? { fileName: 'licenses.txt' } : false,
  },
}))

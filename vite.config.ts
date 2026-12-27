import { defineConfig } from 'vite'

export default defineConfig(({ mode }) => ({
  // The site has one entry. Local Rust/Gradle outputs and older releases
  // contain entire file trees (including their own copies of index.html).
  optimizeDeps: { entries: ['index.html'] },
  server: { watch: { ignored: [
    '**/.cache/**', '**/.gradle/**', '**/target/**', '**/app/build/**', '**/output/**', '**/docs/**',
  ] } },
  build: {
    // Existing tabs can still request lazy chunks from the previous release.
    emptyOutDir: mode !== 'pages',
    license: mode === 'pages' ? { fileName: 'licenses.txt' } : false,
  },
}))

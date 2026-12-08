// Integration tests: start the built app (.output) and call it over HTTP. `npm run test:integration`
// builds first. Files run one at a time, since each starts its own copy of the app.
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    include: ['test/integration/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
})

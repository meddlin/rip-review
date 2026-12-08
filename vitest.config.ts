// Unit tests run without the TanStack Start and nitro plugins: they only import plain
// modules from src/lib and src/server, so they don't need the app build.
// The integration tests (test/integration, which need the build) have their own config: vitest.integration.config.ts.
import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    include: ['test/**/*.test.ts'],
    exclude: [...configDefaults.exclude, 'test/integration/**'],
    // undo vi.stubEnv / vi.stubGlobal after every test
    unstubEnvs: true,
    unstubGlobals: true,
  },
})

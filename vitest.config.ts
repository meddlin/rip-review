// Unit tests run without the TanStack Start and nitro plugins: they only import plain
// modules from src/lib and src/server, so they don't need the app build.
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    include: ['test/**/*.test.ts'],
    // undo vi.stubEnv / vi.stubGlobal after every test
    unstubEnvs: true,
    unstubGlobals: true,
  },
})

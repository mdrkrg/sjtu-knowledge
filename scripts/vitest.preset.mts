/**
 * Test defaults shared by the deployable apps. Extend this object instead of
 * repeating the same `test` block in every `vitest.config.ts`.
 */
export const vitestPreset = {
  environment: "jsdom",
  fileParallelism: false,
  testTimeout: process.env.CI ? 30_000 : 5_000,
  retry: 0,
} as const;

import { defineConfig } from 'tsup';

// @blankcheck/core is bundled in, so the published package has one runtime dependency set.
export default defineConfig({
  entry: { cli: 'src/cli.ts', index: 'src/index.ts' },
  format: ['esm'],
  target: 'node20',
  platform: 'node',
  dts: { entry: { index: 'src/index.ts' } },
  clean: true,
  noExternal: ['@blankcheck/core'],
  banner: ({ format }) => (format === 'esm' ? { js: '' } : {}),
});

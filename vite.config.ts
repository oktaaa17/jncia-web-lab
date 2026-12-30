import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'vendor-react',
              test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
            },
            {
              name: 'chunk-junos-cli',
              test: /[\\/]src[\\/](schema[\\/]|engine[\\/](cliSession|pipes|renderers|commitManager|lineEditor|configLoaders|configValidators|configCliOps)\.ts)/,
              includeDependenciesRecursively: false,
            },
            {
              name: 'chunk-lab-presets',
              test: /[\\/]src[\\/]labs[\\/]presets\.ts/,
              includeDependenciesRecursively: false,
            },
          ],
        },
      },
    },
  },
  test: {
    environment: 'node',
    isolate: false,
    include: ['tests/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts', 'src/**/*.tsx'],
      exclude: ['src/main.tsx'],
    },
  },
});

import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.spec.ts'],
    globals: true,
    environment: 'node',
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: [
        '**/*.spec.ts',
        '**/main.ts',
        // Infrastructure: not unit-testable
        'src/database/migrations/**',
        'src/database/seeds/**',
        'src/database/data-source.ts',
        'src/database/typeorm-config.service.ts',
        // NestJS module wiring (DI registration only)
        'src/**/*.module.ts',
        // TypeORM entities (decorator-only classes)
        'src/**/entities/*.entity.ts',
        // Mappers (simple field assignment)
        'src/**/mappers/*.mapper.ts',
        // Config registration (env variable mapping)
        'src/**/config/*.config.ts',
        'src/config/app.config.ts',
        'src/config/file.config.ts',
        // Pure type definitions (no runtime code)
        'src/**/config/*-config.type.ts',
        'src/config/config.type.ts',
        'src/utils/types/**',
        'src/social/**',
      ],
      reportsDirectory: './coverage',
    },
    root: './',
  },
  plugins: [swc.vite()],
});

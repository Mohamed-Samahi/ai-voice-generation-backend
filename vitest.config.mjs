import { defineConfig } from 'vitest/config';

export default defineConfig({
    // Prevent Vite from loading development .env files.
    envDir: false,

    test: {
        environment: 'node',

        include: [
            'tests/**/*.test.mjs',
        ],

        setupFiles: [
            './tests/setup.mjs',
        ],

        isolate: true,

        fileParallelism: false,

        testTimeout: 30_000,

        hookTimeout: 180_000,

        restoreMocks: true,

        clearMocks: true,

        reporters: ['verbose'],
    },
});
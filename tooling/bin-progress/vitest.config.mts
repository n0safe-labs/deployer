/// <reference types="vitest" />
import { defineConfig } from 'vitest/config'

/**
 * Its own config, like `@deployer/pkg-build`: the tests cover the renderer, and
 * this keeps them from inheriting the root workspace `projects` glob.
 */
export default defineConfig({
    test: {
        environment: 'node',
        include: ['src/**/*.{test,spec}.ts'],
    },
})

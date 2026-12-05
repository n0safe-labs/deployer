import { defineConfig } from 'vitest/config'

/**
 * The SDK's own test project.
 *
 * `globals: true` matches every other package in this repo, so a spec does not
 * import `describe`/`it`/`expect`. `environment: 'node'` is enough: the SDK only
 * needs the standard web platform globals (`fetch`, `Response`,
 * `ReadableStream`, `AbortController`), which Node provides.
 */
export default defineConfig({
    test: {
        globals: true,
        environment: 'node',
        include: ['src/**/*.{test,spec}.{ts,tsx}'],
    },
})

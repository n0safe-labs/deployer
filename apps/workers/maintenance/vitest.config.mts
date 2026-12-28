import { fileURLToPath } from 'node:url'

import { createServiceTestConfig } from '@deployer/config-vitest/service'

/**
 * The maintenance worker app's test config. Everything shared lives in
 * `@deployer/config-vitest/service`; this file is only what is specific to
 * the maintenance worker.
 */
export default createServiceTestConfig({
    service: 'maintenance-worker',
    src: fileURLToPath(new URL('./src', import.meta.url)),
})

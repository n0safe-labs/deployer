import { fileURLToPath } from 'node:url'

import { createServiceTestConfig } from '@deployer/config-vitest/service'

/**
 * The delivery worker app's test config. Everything shared lives in
 * `@deployer/config-vitest/service`; this file is only what is specific to
 * the delivery worker.
 */
export default createServiceTestConfig({
    service: 'delivery-worker',
    src: fileURLToPath(new URL('./src', import.meta.url)),
})

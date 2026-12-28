import { fileURLToPath } from 'node:url'

import { createServiceTestConfig } from '@deployer/config-vitest/service'

/**
 * The execution worker app's test config. Everything shared lives in
 * `@deployer/config-vitest/service`; this file is only what is specific to
 * the execution worker.
 */
export default createServiceTestConfig({
    service: 'execution-worker',
    src: fileURLToPath(new URL('./src', import.meta.url)),
})

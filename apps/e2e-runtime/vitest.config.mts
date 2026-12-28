import * as path from 'node:path'
import { createServiceTestConfig } from '@deployer/config-vitest/service'

/**
 * The real-process runtime suite. The shared config supplies the SWC legacy
 * decorator transform (Nest needs `emitDecoratorMetadata`), the `@deployer/*`
 * source aliases and the `src/**` spec project.
 *
 * Every spec starts a real node agent on the fixed port 3106 and real Unix
 * sockets, so files must not run in parallel.
 */
export default createServiceTestConfig({
    service: 'e2e-runtime',
    src: path.join(import.meta.dirname, 'src'),
    fileParallelism: false,
})

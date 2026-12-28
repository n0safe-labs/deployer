import * as path from 'node:path'
import { createServiceTestConfig } from '@deployer/config-vitest/service'

/**
 * This example's tests. The shared config supplies the SWC legacy-decorator
 * transform (Nest needs `emitDecoratorMetadata`), the `@deployer/*` source
 * aliases and the unit/e2e project split.
 *
 * `fileParallelism: false` is the helper's own passthrough option
 * (`ServiceTestConfigOptions.fileParallelism`), not a spread override: the
 * socket tests bind real Unix sockets, so parallel files would race for the
 * same path.
 *
 * `service` names the vitest projects (`example-nest-runtime-unit`, …);
 * like relay, this config is run from this app directory, so the helper's
 * `src/` candidate resolves here.
 */
export default createServiceTestConfig({
    service: 'example-nest-runtime',
    // The directory is `nest-runtime`, not the service name, so the default candidates miss it.
    src: path.join(import.meta.dirname, 'src'),
    fileParallelism: false,
})

import { createServiceTestConfig } from '@deployer/config-vitest/service'

/**
 * The relay's tests. The shared config supplies the SWC legacy-decorator
 * transform (Nest needs `emitDecoratorMetadata`), the `@deployer/*` source
 * aliases and the unit/e2e project split.
 *
 * It is run from this app directory, so its `src/` candidate resolves here.
 */
export default createServiceTestConfig({ service: 'relay' })

import { Context } from 'effect'

import type { MeteringRepositoryShape } from './metering.types'

/**
 * The metering store as the collector and readers see it. A tag so a spec can
 * provide a fake without the global database, and so the module can bind the
 * Drizzle repository once.
 */
export class MeteringRepositoryPort extends Context.Service<
    MeteringRepositoryPort,
    MeteringRepositoryShape
>()('runtime/MeteringRepositoryPort') {}

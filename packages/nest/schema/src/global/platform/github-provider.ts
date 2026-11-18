import { pgEnum } from 'drizzle-orm/pg-core'

import { cacheStrategySchema } from '@deployer/contracts-common'
import { zodEnumToPgEnumValues } from '@deployer/nest-schema/global/utils/zod-enum'

export const cacheStrategyEnum = pgEnum('cache_strategy', [
    ...zodEnumToPgEnumValues(cacheStrategySchema),
])

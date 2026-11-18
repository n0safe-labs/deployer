import { pgEnum } from 'drizzle-orm/pg-core'

import { sourceTypeSchema } from '@deployer/contracts-common'
import { zodEnumToPgEnumValues } from '@deployer/nest-schema/global/utils/zod-enum'

export const sourceTypeEnum = pgEnum('source_type', [
    ...zodEnumToPgEnumValues(sourceTypeSchema),
])

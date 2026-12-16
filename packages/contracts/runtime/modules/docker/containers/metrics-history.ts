import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import {
    dockerContainerMetricHistoryQuerySchema,
    dockerContainerMetricHistorySchema,
} from './shared'

const dockerContainerMetricHistoryOps = standard.zod(
    dockerContainerMetricHistorySchema,
    'dockerContainerMetricHistory'
)

export const dockerContainerMetricHistoryContract =
    dockerContainerMetricHistoryOps
        .list()
        .path('/metrics/history')
        .input((b) => b.query(dockerContainerMetricHistoryQuerySchema))
        .output((b) => b.body(dockerContainerMetricHistorySchema))
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

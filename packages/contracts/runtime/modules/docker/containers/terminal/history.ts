import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import {
    dockerContainerTerminalHistoryQuerySchema,
    dockerContainerTerminalHistorySchema,
} from '../shared'

const dockerContainerTerminalHistoryOps = standard.zod(
    dockerContainerTerminalHistorySchema,
    'dockerContainerTerminalHistory'
)

export const dockerContainerTerminalHistoryContract =
    dockerContainerTerminalHistoryOps
        .list()
        .path('/history')
        .input((b) => b.query(dockerContainerTerminalHistoryQuerySchema))
        .output((b) => b.body(dockerContainerTerminalHistorySchema))
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

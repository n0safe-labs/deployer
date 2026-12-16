import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import {
    dockerContainerTerminalSessionsQuerySchema,
    dockerContainerTerminalSessionsSchema,
} from '../shared'

const dockerContainerTerminalSessionsOps = standard.zod(
    dockerContainerTerminalSessionsSchema,
    'dockerContainerTerminalSessions'
)

export const dockerContainerTerminalSessionsContract =
    dockerContainerTerminalSessionsOps
        .list()
        .path('/sessions')
        .input((b) => b.query(dockerContainerTerminalSessionsQuerySchema))
        .output((b) => b.body(dockerContainerTerminalSessionsSchema))
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import {
    dockerContainerTerminalMutationAckSchema,
    dockerContainerTerminalResizeBodySchema,
} from '../shared'

const dockerContainerTerminalResizeOps = standard.zod(
    dockerContainerTerminalMutationAckSchema,
    'dockerContainerTerminalResize'
)

export const dockerContainerTerminalResizeContract =
    dockerContainerTerminalResizeOps
        .create()
        .path('/resize')
        .input((b) => b.body(dockerContainerTerminalResizeBodySchema))
        .output((b) => b.body(dockerContainerTerminalMutationAckSchema))
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

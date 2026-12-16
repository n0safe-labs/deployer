import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import {
    dockerContainerProcessSignalAckSchema,
    dockerContainerProcessSignalBodySchema,
} from '../shared'

const dockerContainerProcessSignalOps = standard.zod(
    dockerContainerProcessSignalAckSchema,
    'dockerContainerProcessSignal'
)

export const dockerContainerProcessSignalContract =
    dockerContainerProcessSignalOps
        .create()
        .path('/signal')
        .input((b) => b.body(dockerContainerProcessSignalBodySchema))
        .output((b) => b.body(dockerContainerProcessSignalAckSchema))
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

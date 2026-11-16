import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

export const orchestratorPhaseSchema = z.enum([
    'inactive',
    'collecting',
    'clustering',
    'launching',
    'ready',
    'running',
    'recovering',
    'failed',
])

export const orchestratorStatusSchema = z.object({
    mode: z.enum(['compose', 'swarm']),
    phase: orchestratorPhaseSchema,
    setupState: z.string(),
    detail: z.string().nullable().optional(),
})

export const orchestratorGateInputSchema = z.object({
    service: z.string().min(1),
})

export const orchestratorGateOutputSchema = z.object({
    allowed: z.boolean(),
    phase: orchestratorPhaseSchema,
    reason: z.string().optional(),
})

const statusOps = standard.zod(orchestratorStatusSchema, 'orchestratorStatus')
const gateOps = standard.zod(orchestratorGateOutputSchema, 'orchestratorGate')

export const orchestratorStatusContract = statusOps
    .list()
    .path('/orchestrator/status')
    .input(z.object({}))
    .output(orchestratorStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const orchestratorGateContract = gateOps
    .list()
    .path('/orchestrator/gate')
    .input((b) => b.query(orchestratorGateInputSchema))
    .output(orchestratorGateOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const orchestratorBootContract = statusOps
    .create()
    .path('/orchestrator/boot')
    .input(z.object({}))
    .output(orchestratorStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const orchestratorHandoverContract = statusOps
    .create()
    .path('/orchestrator/handover')
    .input(
        z.object({
            setupState: z
                .enum(['not_started', 'setup_in_progress', 'setup_done'])
                .optional(),
        })
    )
    .output(orchestratorStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const orchestratorAdvanceContract = statusOps
    .create()
    .path('/orchestrator/phase')
    .input(
        z.object({
            phase: orchestratorPhaseSchema,
            detail: z.string().optional(),
        })
    )
    .output(orchestratorStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const orchestratorContract = oc.router({
    status: orchestratorStatusContract,
    gate: orchestratorGateContract,
    boot: orchestratorBootContract,
    handover: orchestratorHandoverContract,
    advance: orchestratorAdvanceContract,
})

export type OrchestratorContract = typeof orchestratorContract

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

const managedWebSchema = z.boolean().nullable().optional()

export const orchestratorProvisionInputSchema = z.object({
    /** The operator's dashboard answer, when the wizard collected one. */
    managedWeb: managedWebSchema,
})

export const orchestratorProvisionOutputSchema = z.object({
    /** Where the BFF answers on the platform overlay. */
    apiUrl: z.string(),
    /** Every app the tier converged, in schedule order. */
    services: z.array(z.string()),
})

export const orchestratorGateOutputSchema = z.object({
    allowed: z.boolean(),
    phase: orchestratorPhaseSchema,
    reason: z.string().optional(),
    code: z
        .enum([
            'unconfigured',
            'failed',
            'recovering',
            'unknown-resource',
            'not-yet',
            'already-configured',
        ])
        .optional(),
})

const statusOps = standard.zod(orchestratorStatusSchema, 'orchestratorStatus')
const gateOps = standard.zod(orchestratorGateOutputSchema, 'orchestratorGate')
const provisionOps = standard.zod(
    orchestratorProvisionOutputSchema,
    'orchestratorProvision'
)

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
            /** Carried through to provisioning; `null` means the wizard never asked. */
            managedWeb: managedWebSchema,
        })
    )
    .output(orchestratorStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const orchestratorProvisionContract = provisionOps
    .create()
    .path('/orchestrator/provision')
    .input(orchestratorProvisionInputSchema)
    .output(orchestratorProvisionOutputSchema)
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
    provision: orchestratorProvisionContract,
    advance: orchestratorAdvanceContract,
})

export type OrchestratorContract = typeof orchestratorContract

import z from 'zod/v4'

/**
 * The setup UI's OWN environment contract.
 *
 * Setup is now a VIEW host: it renders the wizard, serves its assets, and
 * forwards `/setup/*` to the orchestrator. The wizard state, the gate, the
 * stream, the cluster and the handover all live in the orchestrator, so their
 * keys moved to `apiEnvSchema` (`packages/config/env/src/index.ts`) and are
 * deliberately NOT repeated here.
 *
 * This file is the reason `@deployer/environment` takes a schema instead of shipping
 * one: the mechanism is shared, the contract is not.
 */
export const setupEnvSchema = z.object({
    /**
     * The boot authority that now hosts the wizard's server surface.
     *
     * Unset means there is nothing to forward to: the proxy answers 503 naming
     * this key, rather than pretending the orchestrator is absent.
     */
    ORCHESTRATOR_URL: z.url().optional(),

    NODE_ENV: z
        .enum(['development', 'production', 'test'])
        .default('development'),
})

export type SetupEnv = z.infer<typeof setupEnvSchema>

import z from 'zod/v4'

/**
 * The setup UI's OWN environment contract.
 *
 * Setup is a VIEW host: it renders the wizard, serves its assets, and forwards
 * `/setup/*` to the orchestrator. The wizard state, the gate, the stream, the
 * cluster and the handover all live in the orchestrator, so their keys live in
 * `apiEnvSchema` (`packages/config/env/src/index.ts`) and are deliberately NOT
 * repeated here.
 *
 * This file is the reason `@deployer/environment` takes a schema instead of shipping
 * one: the mechanism is shared, the contract is not.
 *
 * EVERY KEY IS REQUIRED. There is no local fallback for any of them, so a
 * missing value fails at boot with the schema's message instead of serving a
 * UI that silently cannot reach the thing behind it.
 */
export const setupEnvSchema = z.object({
    /**
     * The boot authority that hosts the wizard's server surface.
     *
     * Required: an unset value means the proxy has nowhere to forward to, and
     * answering 503 for every request would describe a misconfiguration as a
     * transient outage.
     */
    ORCHESTRATOR_URL: z.url(),

    /**
     * The port this process binds. Compose sets it explicitly — the
     * orchestrator's ingress writes `setup`'s backend URL with the same port.
     */
    APP_PORT: z.coerce.number().int().min(1).max(65535),

    /**
     * The full API the wizard's `/api/auth/*` sign-in reaches (see
     * `app.config.ts`). Required for the same reason as `ORCHESTRATOR_URL`: the
     * proxy is built from it, and an empty value would 404 the operator's final
     * step instead of failing here.
     */
    SETUP_API_URL: z.url(),

    /**
     * The one-time operator claim token (SETUP-003).
     *
     * OPTIONAL by design: the installer writes a generated value into `.env` and
     * prints the claim URL, but a dev boot with no value must still work. When it
     * is absent (or empty, which compose passes for "unset") the app generates
     * one and logs the claim URL, so no run is ever claim-less.
     *
     * The length floor is the issuance check; `setup-claim.ts` refuses a shorter
     * value rather than silently accepting a weak one.
     */
    SETUP_CLAIM_TOKEN: z.preprocess(
        (value) => (value === '' ? undefined : value),
        z.string().min(16).optional()
    ),

    NODE_ENV: z.enum(['development', 'production', 'test']),
})

export type SetupEnv = z.infer<typeof setupEnvSchema>

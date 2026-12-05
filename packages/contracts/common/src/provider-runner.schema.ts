import z from 'zod'

export const serviceProviderTypeSchema = z.enum([
    'github',
    'gitlab',
    'gitea',
    'bitbucket',
    'container-registry',
    'artifact-bundle',
    'manual',
])
export type ServiceProviderType = z.infer<typeof serviceProviderTypeSchema>
export const SERVICE_PROVIDER_TYPES = Object.freeze([
    ...serviceProviderTypeSchema.options,
])

/**
 * SERVICE TYPE — the kind of deployable unit. Dokploy-style: each type has
 * its own config shape + deploy semantics.
 *
 *  - `application`:   a single container (built from source or prebuilt image).
 *  - `compose`:       ONE docker-compose stack managed as a single unit —
 *                     `docker compose up/down/logs` on the whole stack; the
 *                     service behaves as one service even though the compose
 *                     file may declare many services. Individual services can
 *                     still be updated (image/env) via the compose file, but
 *                     there is no per-service lifecycle control.
 *  - `sub-services`:  an ORCHESTRATOR — each service inside the manifest is a
 *                     first-class, individually-managed unit with its own
 *                     lifecycle, networking, and a dependency graph. Selected
 *                     explicitly OR prompted when auto-detection finds a
 *                     compose file with multiple services.
 *  - `database`:      a managed database (postgres / mysql / redis / …).
 *  - `static`:        static files (SPA / JAMstack output).
 *  - `worker`:        a queue worker (N concurrent consumers).
 *  - `kubernetes`:    a Kubernetes manifest / workload (Deployment).
 *  - `nomad`:         a Nomad job on the cluster.
 */
export const serviceTypeSchema = z.enum([
    'application',
    'compose',
    'sub-services',
    'database',
    'static',
    'worker',
    'kubernetes',
    'nomad',
])
export type ServiceType = z.infer<typeof serviceTypeSchema>
export const SERVICE_TYPES = Object.freeze([...serviceTypeSchema.options])

export const serviceRunnerTypeSchema = z.enum([
    'manual',
    'compose',
    'orchestrator',
    'kubernetes',
    'nomad',
    'static',
    'worker-runtime',
    'mock',
])
export type ServiceRunnerType = z.infer<typeof serviceRunnerTypeSchema>
export const SERVICE_RUNNER_TYPES = Object.freeze([
    ...serviceRunnerTypeSchema.options,
])

export const serviceRunnerStrategySchema = z.enum([
    'rolling',
    'recreate',
    'blue-green',
    'canary',
])
export type ServiceRunnerStrategy = z.infer<typeof serviceRunnerStrategySchema>

export const runnerNetworkModeSchema = z.enum(['bridge', 'host', 'overlay'])
export type RunnerNetworkMode = z.infer<typeof runnerNetworkModeSchema>

/**
 * PER-ENVIRONMENT DEPLOYMENT STRATEGY.
 * Every environment (production / staging / preview / development) may carry
 * its own rollout strategy. When deploying to an environment, the strategy
 * for THAT environment is followed (falling back to the service default).
 */
export const perEnvironmentStrategySchema = z
    .object({
        production: serviceRunnerStrategySchema.optional(),
        staging: serviceRunnerStrategySchema.optional(),
        preview: serviceRunnerStrategySchema.optional(),
        development: serviceRunnerStrategySchema.optional(),
    })
    .catchall(serviceRunnerStrategySchema)
export type PerEnvironmentStrategy = z.infer<
    typeof perEnvironmentStrategySchema
>

/** A local clock time in 24-hour `HH:MM` form. */
export const AUTO_SLEEP_CLOCK_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/

/**
 * True when `value` names an IANA time zone the host's `Intl` understands.
 * `Intl` is the same source the sweeper evaluates the window with, so a zone
 * this accepts is a zone the sweep can read.
 */
export function isValidAutoSleepTimeZone(value: string): boolean {
    if (value.trim() === '') return false
    try {
        new Intl.DateTimeFormat('en-US', { timeZone: value })
        return true
    } catch {
        return false
    }
}

/**
 * AUTO-SLEEP SCHEDULE — an optional local-time window for the idle sweeper.
 *
 * The window is a SLEEP window: while the preview's local clock is inside it,
 * the sweeper sleeps the preview on its next pass even if it was recently
 * visited. Outside the window the regular `idleSeconds` timeout applies
 * unchanged. `start === end` is the whole day. When `start > end` the window
 * spans midnight; `days` names the local day the window STARTS on, so
 * `days: [1]` with `start: '22:00'`, `end: '06:00'` runs Monday 22:00 through
 * Tuesday 06:00.
 *
 * `days` are ISO-8601 weekdays: 1 = Monday … 7 = Sunday. Absent means every
 * day. An invalid zone or clock value makes the schedule ineligible (the
 * sweeper falls back to the regular idle timeout) rather than stopping the
 * deployment.
 */
export const autoSleepScheduleSchema = z
    .object({
        /** IANA zone, such as `Europe/Paris` or `UTC`. */
        timezone: z.string().trim().min(1).refine(isValidAutoSleepTimeZone, {
            message:
                'timezone must be an IANA time zone name such as Europe/Paris or UTC',
        }),
        /** Local start of the sleep window, inclusive (`HH:MM`, 24-hour). */
        start: z.string().regex(AUTO_SLEEP_CLOCK_PATTERN, {
            message: 'start must be a local HH:MM time (00:00-23:59)',
        }),
        /** Local end of the sleep window, exclusive (`HH:MM`, 24-hour). */
        end: z.string().regex(AUTO_SLEEP_CLOCK_PATTERN, {
            message: 'end must be a local HH:MM time (00:00-23:59)',
        }),
        /**
         * ISO-8601 weekdays the window starts on: 1 = Monday … 7 = Sunday.
         * Absent means every day.
         */
        days: z.array(z.int().min(1).max(7)).min(1).max(7).optional(),
    })
    .strict()
export type AutoSleepSchedule = z.infer<typeof autoSleepScheduleSchema>

/**
 * Where an auto-sleep policy applies. `previews` (the default) keeps the
 * platform's original behaviour: only branch previews scale to zero.
 * `all` opts every environment (production, staging, …) into the same idle
 * sweep, which is what makes a stable release scale to zero.
 */
export const autoSleepApplyToSchema = z.enum(['previews', 'all'])
export type AutoSleepApplyTo = z.infer<typeof autoSleepApplyToSchema>

/**
 * AUTO-SLEEP POLICY.
 * A workload can be scaled to zero after it has been idle for `idleSeconds`.
 * `enabled` defaults to true because previews are expected to sleep; a service
 * that must stay warm declares `enabled: false`. `idleSeconds` absent means the
 * platform default (the runtime's `PREVIEW_IDLE_TIMEOUT_SECONDS`). `schedule`
 * adds an optional sleep window; absent keeps the plain idle timeout. `applyTo`
 * defaults to `previews`; `all` lets the sweeper sleep a stable environment's
 * newest successful deployment too.
 */
export const autoSleepPolicySchema = z
    .object({
        enabled: z.boolean().default(true),
        idleSeconds: z.int().positive().max(604_800).optional(),
        schedule: autoSleepScheduleSchema.optional(),
        applyTo: autoSleepApplyToSchema.default('previews'),
    })
    .strict()
export type AutoSleepPolicy = z.infer<typeof autoSleepPolicySchema>

/**
 * An environment override. It is the same policy minus the `applyTo` default:
 * an override that does not name a scope must inherit the service's, not
 * silently become `previews` when the owner re-reads the stored row.
 */
export const autoSleepOverrideSchema = autoSleepPolicySchema.extend({
    applyTo: autoSleepApplyToSchema.optional(),
})
export type AutoSleepOverride = z.infer<typeof autoSleepOverrideSchema>

/** Per-environment auto-sleep override; the target environment wins. */
export const perEnvironmentAutoSleepSchema = z
    .object({
        production: autoSleepOverrideSchema.optional(),
        staging: autoSleepOverrideSchema.optional(),
        preview: autoSleepOverrideSchema.optional(),
        development: autoSleepOverrideSchema.optional(),
    })
    .catchall(autoSleepOverrideSchema)
export type PerEnvironmentAutoSleep = z.infer<
    typeof perEnvironmentAutoSleepSchema
>

/**
 * SERVICE AUTOSCALING POLICY.
 *
 * Horizontal scaling is a service-level intention: the runtime samples every
 * running task of the newest successful release and moves the desired replica
 * count within `[minReplicas, maxReplicas]`. `targetCpuPercent` and
 * `targetMemoryPercent` are percentages of one task's limit (memory) or one
 * core (CPU); at least one target is normally set, and the autoscaler holds
 * rather than guessing when its configured metrics are missing. `cooldownSeconds`
 * is the minimum time between two scale actions.
 *
 * The runtime only implements this on an active swarm; a plain Docker, static,
 * compose or unsupported runner stores the policy but reports it unsupported.
 */
export const autoscalingPolicySchema = z
    .object({
        enabled: z.boolean().default(false),
        minReplicas: z.int().min(0).max(100).default(1),
        maxReplicas: z.int().min(1).max(100).default(10),
        targetCpuPercent: z.number().positive().max(100).optional(),
        targetMemoryPercent: z.number().positive().max(100).optional(),
        cooldownSeconds: z.int().nonnegative().max(86_400).default(300),
    })
    .strict()
    .refine((policy) => policy.minReplicas <= policy.maxReplicas, {
        message: 'minReplicas must be less than or equal to maxReplicas',
        path: ['maxReplicas'],
    })
export type AutoscalingPolicy = z.infer<typeof autoscalingPolicySchema>

export const serviceDeploymentProfileSchema = z.enum([
    'standard',
    'isolated-group',
    'high-availability',
])
export type ServiceDeploymentProfile = z.infer<
    typeof serviceDeploymentProfileSchema
>

export const dnsProviderTypeSchema = z.enum([
    'cloudflare',
    'route53',
    'google-dns',
    'digitalocean',
    'other',
])
export type DnsProviderType = z.infer<typeof dnsProviderTypeSchema>
export const DNS_PROVIDER_TYPES = Object.freeze([
    ...dnsProviderTypeSchema.options,
])

export const dnsRecordTypeSchema = z.enum([
    'A',
    'AAAA',
    'CNAME',
    'TXT',
    'MX',
    'NS',
    'SRV',
    'CAA',
])
export type DnsRecordType = z.infer<typeof dnsRecordTypeSchema>
export const DNS_RECORD_TYPES = Object.freeze([...dnsRecordTypeSchema.options])

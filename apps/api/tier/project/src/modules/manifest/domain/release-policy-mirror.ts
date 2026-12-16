import {
    releaseLifecycleCommands,
    type ReleasePolicy,
} from '@deployer/project-contracts'

/**
 * The service-setting keys the release policy mirrors for the deploy path.
 *
 * The runtime never reads `service_release_policies`: it resolves
 * `service_settings` scoped to the service (env_kind null). These keys are the
 * one contract between the save path and the deploy gates:
 *
 *   - `releases.freezeWindows` — consumed by `deployment-freeze.policy.ts`
 *   - `releases.approvals` / `releases.approvers` — consumed by
 *     `deployment-approval.policy.ts`
 *   - `releases.rollback` — the rollback queue gate
 *   - `releases.mode` — the trigger gate's mode (also mirrored per provider)
 *   - `releases.concurrency` — allow | queue | cancel, enforced by the deployment queue
 */
export const RELEASE_POLICY_SETTING_KEYS = {
    freezeWindows: 'releases.freezeWindows',
    approvals: 'releases.approvals',
    approvers: 'releases.approvers',
    rollback: 'releases.rollback',
    mode: 'releases.mode',
    concurrency: 'releases.concurrency',
} as const

export type ReleasePolicySettingKey =
    (typeof RELEASE_POLICY_SETTING_KEYS)[keyof typeof RELEASE_POLICY_SETTING_KEYS]

/**
 * What one saved policy mirrors onto the service row.
 *
 * `providerConfig` is merged into the existing provider config (it stays flat
 * and JSON-safe so an older reader ignores the new keys). `builderConfig` is
 * the two hook commands the execution workflow already consumes. `settings`
 * is keyed by `RELEASE_POLICY_SETTING_KEYS` and written as `service_settings`
 * rows with `env_kind = null`, so they apply to every environment.
 */
export type ReleasePolicyMirror = {
    readonly providerConfig: Record<string, unknown>
    readonly builderConfig: {
        readonly preDeployCommand: string | null
        readonly postDeployCommand: string | null
    }
    readonly settings: Readonly<Record<ReleasePolicySettingKey, unknown>>
}

/**
 * The tag glob the webhook sources gate on.
 *
 * The policy's own `tag` wins; a rules-mode policy without one falls back to
 * the first enabled tag/release rule. Null means "no pattern" (every tag),
 * which is the historical reading of the mirrored key.
 */
function tagPatternOf(policy: ReleasePolicy): string | null {
    const tag = policy.tag.trim()
    if (tag !== '') return tag
    for (const rule of policy.rules) {
        if (!rule.enabled) continue
        if (rule.event !== 'tag' && rule.event !== 'release') continue
        const pattern = rule.tag.trim()
        if (pattern !== '') return pattern
    }
    return null
}

/**
 * Project one saved release policy onto the three places the runtime reads.
 *
 * Pure: the repository merges the result inside its own transaction, and a
 * spec can assert the mirror without a database. Hook commands keep today's
 * behaviour (an empty script removes the key's value with `null`), while
 * `tagPattern`/`releasePattern` keep the exact shape existing trigger sources
 * already read.
 */
export function releasePolicyMirror(
    policy: ReleasePolicy
): ReleasePolicyMirror {
    const tagPattern = tagPatternOf(policy)
    const lifecycle = releaseLifecycleCommands(policy)
    return {
        providerConfig: {
            releaseMode: policy.mode,
            releaseBranch: policy.branch,
            releaseTag: policy.tag,
            releaseRules: policy.rules,
            releaseFallback: policy.fallback,
            releaseSchedule: policy.schedule,
            releaseTimezone: policy.timezone,
            releaseCatchUp: policy.catchUp,
            // Backward compatibility: existing sources read these two.
            tagPattern,
            releasePattern: tagPattern,
        },
        builderConfig: {
            preDeployCommand: lifecycle.preDeployCommand,
            postDeployCommand: lifecycle.postDeployCommand,
        },
        settings: {
            [RELEASE_POLICY_SETTING_KEYS.freezeWindows]: JSON.stringify(
                policy.windows
            ),
            [RELEASE_POLICY_SETTING_KEYS.approvals]: policy.requireApproval,
            [RELEASE_POLICY_SETTING_KEYS.approvers]: policy.approvalsRequired,
            [RELEASE_POLICY_SETTING_KEYS.rollback]: policy.rollback,
            [RELEASE_POLICY_SETTING_KEYS.mode]: policy.mode,
            [RELEASE_POLICY_SETTING_KEYS.concurrency]: policy.concurrency,
        },
    }
}

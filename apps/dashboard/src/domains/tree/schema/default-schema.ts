import { keyDef } from '../core/catalog'

import type {
    Condition,
    Control,
    SchemaOption,
    SettingSpec,
    SettingsPage,
    SettingsSchema,
} from './types'

/**
 * The schema the dashboard ships with until the platform serves its own. Labels, hints, modes and
 * sections come from the catalog; this file adds what makes a form strict: the control, the
 * choices, and the rules that decide when a setting applies.
 */

const opt = (value: string, label: string, hint?: string): SchemaOption =>
    hint === undefined ? { value, label } : { value, label, hint }
const fixed = (options: readonly SchemaOption[]): Control => ({
    type: 'select',
    source: { kind: 'static', options },
})

const domainSet: Condition = { op: 'set', scope: 'self', key: 'domains.domain' }
const isBoundary: Condition = {
    op: 'eq',
    scope: 'self',
    key: 'network.boundary',
    value: true,
}
const previewsOn: Condition = {
    op: 'eq',
    scope: 'self',
    key: 'previews.enabled',
    value: true,
}

function spec(
    key: string,
    rest: Pick<SettingSpec, 'control'> &
        Partial<
            Omit<
                SettingSpec,
                'key' | 'section' | 'label' | 'hint' | 'mode' | 'control'
            >
        >
): SettingSpec {
    const def = keyDef(key)
    if (def === undefined)
        throw new Error(
            `The schema names a setting the catalog does not have: ${key}`
        )
    return {
        key,
        section: def.section,
        label: def.label,
        hint: def.hint,
        mode: def.mode,
        ...rest,
    }
}

/** The pages the settings screen shows, until the platform serves its own. */
export const BUNDLED_PAGES: readonly SettingsPage[] = [
    {
        id: 'domains',
        label: 'Domains and DNS',
        description:
            'The names things are reached by, and who answers for them.',
        keys: ['domains.domain', 'domains.dnsProvider', 'domains.issuer'],
    },
    {
        id: 'build',
        label: 'Build and source',
        description: 'Where code and images come from, and how they are built.',
        keys: [
            'providers.gitHost',
            'providers.registry',
            'source.trigger',
            'source.builder',
        ],
    },
    {
        id: 'runtime',
        label: 'Runtime and security',
        description: 'How things run, and the limits they run under.',
        keys: [
            'runner.engine',
            'runner.restart',
            'runner.nonRoot',
            'runner.readOnlyRoot',
            'placement.regions',
        ],
    },
    {
        id: 'network',
        label: 'Network and routing',
        description:
            'What can reach what, and what every request passes through.',
        keys: [
            'network.boundary',
            'network.stance',
            'network.mutualTls',
            'network.range',
            'network.dnsSuffix',
            'network.egress',
            'routing.middlewares',
        ],
    },
    {
        id: 'releases',
        label: 'Deployments and approvals',
        description: 'How a new version goes live, and who has to agree.',
        keys: ['releases.rollout', 'releases.approvals'],
    },
    {
        id: 'variables',
        label: 'Variables and secrets',
        description:
            'Values every service below receives, and where secrets live.',
        keys: ['variables.vars', 'providers.secretManager'],
    },
    {
        id: 'operations',
        label: 'Operations and ownership',
        description: 'Who owns it, how much it matters, and how it is watched.',
        keys: [
            'ownership.owner',
            'ownership.tier',
            'operations.backups',
            'operations.alertChannel',
        ],
    },
]

export const BUNDLED_SCHEMA: SettingsSchema = {
    version: 2,
    pages: BUNDLED_PAGES,
    specs: [
        spec('domains.domain', {
            control: {
                type: 'text',
                format: 'domain',
                placeholder: 'example.com',
                maxLength: 253,
            },
        }),
        spec('domains.dnsProvider', {
            control: {
                type: 'select',
                source: { kind: 'provider', provider: 'dns' },
            },
            requires: domainSet,
            requiresReason:
                'Set the domain first. The DNS provider writes records for it.',
        }),
        spec('domains.issuer', {
            control: fixed([
                opt(
                    'automatic',
                    'Automatic',
                    'Certificates are requested and renewed for you.'
                ),
                opt(
                    'private-ca',
                    'Private authority',
                    'Signed by a certificate authority you connected.'
                ),
                opt(
                    'bring-your-own',
                    'Bring your own',
                    'You upload certificates.'
                ),
            ]),
            requires: domainSet,
            requiresReason:
                'Set the domain first. Certificates are issued for its names.',
            optionRules: [
                {
                    value: 'private-ca',
                    availableWhen: {
                        op: 'has-provider',
                        provider: 'certificate',
                    },
                    reason: 'Add a certificate authority first.',
                },
            ],
        }),

        spec('providers.allow.dns', {
            control: {
                type: 'multiselect',
                source: { kind: 'provider', provider: 'dns' },
            },
            sensitive: true,
        }),
        spec('providers.allow.registry', {
            control: {
                type: 'multiselect',
                source: { kind: 'provider', provider: 'registry' },
            },
            sensitive: true,
        }),
        spec('providers.allow.git', {
            control: {
                type: 'multiselect',
                source: { kind: 'provider', provider: 'git' },
            },
            sensitive: true,
        }),
        spec('providers.allow.secrets', {
            control: {
                type: 'multiselect',
                source: { kind: 'provider', provider: 'secrets' },
            },
            sensitive: true,
        }),
        spec('providers.allow.notification', {
            control: {
                type: 'multiselect',
                source: { kind: 'provider', provider: 'notification' },
            },
            sensitive: true,
        }),
        spec('providers.gitHost', {
            control: {
                type: 'select',
                source: { kind: 'provider', provider: 'git' },
            },
        }),
        spec('providers.registry', {
            control: {
                type: 'select',
                source: { kind: 'provider', provider: 'registry' },
            },
        }),
        spec('providers.secretManager', {
            control: {
                type: 'select',
                source: { kind: 'provider', provider: 'secrets' },
            },
        }),

        spec('source.trigger', {
            control: fixed([
                opt('push', 'A push', 'Every push to the watched branch.'),
                opt('tag', 'A tag', 'A new version tag.'),
                opt('new-image', 'A new image', 'A new image in the registry.'),
                opt(
                    'upstream',
                    'An upstream deployment',
                    'When the service it builds on deploys.'
                ),
                opt('manual', 'Only when asked'),
            ]),
        }),
        spec('source.builder', {
            control: fixed([
                opt('auto', 'Detect it'),
                opt('dockerfile', 'Dockerfile'),
                opt('nixpacks', 'Nixpacks'),
                opt('railpack', 'Railpack'),
                opt('buildpacks', 'Buildpacks'),
                opt('static', 'Static files'),
            ]),
        }),

        spec('runner.engine', {
            control: fixed([
                opt('auto', 'Let the platform choose'),
                opt('docker', 'Docker'),
                opt('swarm', 'Swarm'),
            ]),
        }),
        spec('runner.restart', {
            control: fixed([
                opt('on-failure', 'When it fails'),
                opt('always', 'Always'),
                opt('never', 'Never'),
            ]),
        }),
        spec('runner.nonRoot', {
            control: {
                type: 'toggle',
                onLabel: 'Refuse root',
                offLabel: 'Allow root',
            },
        }),
        spec('runner.readOnlyRoot', {
            control: {
                type: 'toggle',
                onLabel: 'Read-only',
                offLabel: 'Writable',
            },
        }),

        spec('network.boundary', {
            control: {
                type: 'toggle',
                onLabel: 'A boundary',
                offLabel: 'Not a boundary',
            },
            appliesTo: ['group'],
            sensitive: true,
        }),
        spec('network.stance', {
            control: fixed([
                opt(
                    'allow-inside',
                    'Allow inside',
                    'Services in the boundary reach each other; outside traffic is checked.'
                ),
                opt(
                    'deny-all',
                    'Deny all',
                    'Nothing crosses unless it is allowed.'
                ),
            ]),
            appliesTo: ['group'],
            requires: isBoundary,
            requiresReason:
                'Only a boundary has a stance. Make this group, or one above it, a boundary first.',
            sensitive: true,
        }),
        spec('network.mutualTls', {
            control: {
                type: 'toggle',
                onLabel: 'Required',
                offLabel: 'Not required',
            },
            appliesTo: ['group'],
            requires: isBoundary,
            requiresReason:
                'Mutual TLS protects traffic that crosses a boundary. Make this group, or one above it, a boundary first.',
        }),
        spec('network.range', {
            control: {
                type: 'text',
                format: 'cidr',
                placeholder: '10.20.0.0/16',
            },
            appliesTo: ['group'],
            requires: isBoundary,
            requiresReason: 'Only a boundary has a network range.',
        }),
        spec('network.dnsSuffix', {
            control: {
                type: 'text',
                format: 'hostname',
                placeholder: 'partners.internal',
            },
            appliesTo: ['group'],
            requires: isBoundary,
            requiresReason: 'Only a boundary has a DNS suffix.',
        }),
        spec('network.egress', {
            control: fixed([
                opt('platform', 'Platform addresses'),
                opt('static', 'Named static addresses'),
                opt('none', 'No egress'),
            ]),
            appliesTo: ['group'],
            requires: isBoundary,
            requiresReason: 'Only a boundary decides how traffic leaves.',
        }),

        spec('routing.middlewares', {
            control: {
                type: 'multiselect',
                source: {
                    kind: 'static',
                    options: [
                        opt('security-headers', 'Security headers'),
                        opt('compress', 'Compression'),
                        opt('rate-limit', 'Rate limit'),
                        opt('cors', 'Cross-origin rules'),
                        opt('ip-allowlist', 'Address allow list'),
                        opt('basic-auth', 'Basic sign-in'),
                    ],
                },
            },
        }),
        spec('variables.vars', {
            control: {
                type: 'map',
                keyFormat: 'env-var',
                valueKind: 'text',
                max: 200,
            },
        }),
        spec('placement.regions', {
            control: { type: 'multiselect', source: { kind: 'regions' } },
        }),

        spec('releases.rollout', {
            control: fixed([
                opt('rolling', 'Rolling', 'Replace copies one at a time.'),
                opt(
                    'recreate',
                    'Recreate',
                    'Stop the old version, then start the new one.'
                ),
                opt(
                    'blue-green',
                    'Blue and green',
                    'Start the new version beside the old, then switch.'
                ),
                opt(
                    'canary',
                    'Canary',
                    'Send a small share of traffic to the new version first.'
                ),
            ]),
            sensitive: true,
        }),
        spec('releases.approvals', {
            control: {
                type: 'toggle',
                onLabel: 'Needed',
                offLabel: 'Not needed',
            },
            sensitive: true,
        }),

        spec('previews.enabled', {
            control: { type: 'toggle', onLabel: 'Allowed', offLabel: 'Off' },
        }),
        spec('previews.baseline', {
            control: { type: 'select', source: { kind: 'preview-baselines' } },
            requires: previewsOn,
            requiresReason: 'Turn previews on first.',
            optionRules: [],
        }),
        spec('previews.ttl', {
            control: fixed([
                opt('6h', '6 hours'),
                opt('24h', '24 hours'),
                opt('3d', '3 days'),
                opt('7d', '7 days'),
                opt('merged', 'Until the change is merged'),
            ]),
            requires: previewsOn,
            requiresReason: 'Turn previews on first.',
        }),
        spec('previews.urlPattern', {
            control: {
                type: 'text',
                format: 'url-pattern',
                placeholder: 'pr-{number}.{service}.{domain}',
                maxLength: 120,
            },
            requires: previewsOn,
            requiresReason: 'Turn previews on first.',
        }),
        spec('previews.maxConcurrent', {
            control: {
                type: 'number',
                min: 1,
                max: 100,
                step: 1,
                unit: 'previews',
            },
            requires: previewsOn,
            requiresReason: 'Turn previews on first.',
        }),
        spec('previews.protection', {
            control: fixed([
                opt('none', 'Anyone with the link'),
                opt('sign-in', 'People who sign in'),
                opt('token', 'People with a link token'),
            ]),
            requires: previewsOn,
            requiresReason: 'Turn previews on first.',
        }),
        spec('previews.approval', {
            control: {
                type: 'toggle',
                onLabel: 'Needed',
                offLabel: 'Not needed',
            },
            requires: previewsOn,
            requiresReason: 'Turn previews on first.',
        }),
        spec('previews.dependencies', {
            control: fixed([
                opt('read-only', 'Read only'),
                opt(
                    'namespaced',
                    'Own partition',
                    'Writes go to a partition only the preview sees.'
                ),
                opt('read-write', 'Read and write'),
            ]),
            requires: previewsOn,
            requiresReason: 'Turn previews on first.',
            optionRules: [
                {
                    value: 'read-write',
                    availableWhen: {
                        not: {
                            op: 'eq',
                            scope: 'self',
                            key: 'previews.baseline',
                            value: 'production',
                        },
                    },
                    reason: 'A preview must not write to production. Borrow from staging, or choose a partition.',
                },
            ],
        }),
        spec('previews.secrets', {
            control: fixed([
                opt('preview-scoped', 'Preview-only secrets'),
                opt('inherit-baseline', 'The borrowed environment’s secrets'),
                opt('none', 'No secrets'),
            ]),
            requires: previewsOn,
            requiresReason: 'Turn previews on first.',
            optionRules: [
                {
                    value: 'inherit-baseline',
                    availableWhen: {
                        not: {
                            op: 'eq',
                            scope: 'self',
                            key: 'previews.baseline',
                            value: 'production',
                        },
                    },
                    reason: 'Production secrets must not reach a preview.',
                },
            ],
        }),
        // The two JSON documents are edited beside the policy on the group Previews tab, not on
        // a settings page. The control exists so every catalog key has a spec; the custom editor
        // owns the document shape and the JSON validation.
        spec('previews.secretInheritance', {
            control: {
                type: 'text',
                format: 'text',
                placeholder: '{"mode":"allow-list","allowKeys":["API_KEY"]}',
            },
            narrowable: false,
            requires: previewsOn,
            requiresReason: 'Turn previews on first.',
        }),
        spec('previews.secretClassification', {
            control: {
                type: 'text',
                format: 'text',
                placeholder: '{"API_KEY":"secret"}',
            },
            narrowable: false,
            requires: previewsOn,
            requiresReason: 'Turn previews on first.',
        }),
        spec('previews.triggers', {
            control: { type: 'select', source: { kind: 'preview-baselines' } },
            narrowable: false,
        }),
        spec('previews.provides', {
            control: { type: 'select', source: { kind: 'preview-baselines' } },
            narrowable: false,
        }),

        // Roles live on the Access tab: who may do what is not a value to cascade, it is a grant.
        spec('access.roles', {
            control: { type: 'map', keyFormat: 'label', valueKind: 'text' },
            appliesTo: [],
        }),

        spec('operations.backups', {
            control: fixed([
                opt('off', 'Off'),
                opt('weekly', 'Weekly'),
                opt('daily', 'Daily'),
                opt('hourly', 'Hourly'),
            ]),
        }),
        spec('operations.alertChannel', {
            control: {
                type: 'select',
                source: { kind: 'provider', provider: 'notification' },
            },
        }),

        spec('ownership.owner', {
            control: { type: 'select', source: { kind: 'owners' } },
        }),
        spec('ownership.tier', {
            control: fixed([
                opt('critical', 'Critical', 'Wakes someone up.'),
                opt('standard', 'Standard'),
                opt('best-effort', 'Best effort'),
            ]),
        }),

        // The public status page. Read from the ROOT group only; the dedicated Settings page is
        // the one place to change it. Unpaged on the generic editor for that reason.
        spec('statusPage.enabled', {
            control: {
                type: 'toggle',
                onLabel: 'Published',
                offLabel: 'Private',
            },
            appliesTo: ['group'],
        }),
        spec('statusPage.slug', {
            control: {
                type: 'text',
                format: 'slug',
                placeholder: 'status',
                maxLength: 63,
            },
            appliesTo: ['group'],
        }),
        spec('statusPage.title', {
            control: {
                type: 'text',
                format: 'text',
                placeholder: 'Acme status',
                maxLength: 80,
            },
            appliesTo: ['group'],
        }),
        spec('statusPage.message', {
            control: {
                type: 'text',
                format: 'text',
                placeholder: 'We are watching the platform.',
                maxLength: 500,
            },
            appliesTo: ['group'],
        }),
    ],
}

export function specOf(
    key: string,
    schema: SettingsSchema = BUNDLED_SCHEMA
): SettingSpec | undefined {
    return schema.specs.find((entry) => entry.key === key)
}

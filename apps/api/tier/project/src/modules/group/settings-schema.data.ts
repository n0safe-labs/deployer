import type { SettingControl } from '@deployer/capabilities'
import { SETTING_SPECS } from '@deployer/contracts-entities'
import type {
    SchemaOptionView,
    SettingConditionView,
    SettingControlView,
    SettingKeyMode,
    SettingSectionId,
    SettingSpecView,
    SettingsPageView,
    SettingsSchemaView,
} from '@deployer/project-contracts'

/**
 * The authoritative settings schema. Ported from the dashboard's `BUNDLED_SCHEMA`
 * (`apps/dashboard/src/domains/tree/schema/default-schema.ts`) with the label, hint, mode and section of each key
 * inlined from the dashboard catalog (`domains/tree/catalog.ts`), because the service has no catalog. Keys are
 * identical to the dashboard's. Static data: no database.
 */

const opt = (value: string, label: string, hint?: string): SchemaOptionView =>
    hint === undefined ? { value, label } : { value, label, hint }
const fixed = (options: SchemaOptionView[]): SettingControlView => ({
    type: 'select',
    source: { kind: 'static', options },
})

const domainSet: SettingConditionView = {
    op: 'set',
    scope: 'self',
    key: 'domains.domain',
}
const isBoundary: SettingConditionView = {
    op: 'eq',
    scope: 'self',
    key: 'network.boundary',
    value: true,
}
const previewsOn: SettingConditionView = {
    op: 'eq',
    scope: 'self',
    key: 'previews.enabled',
    value: true,
}

type Rest = Pick<SettingSpecView, 'control'> &
    Partial<
        Omit<
            SettingSpecView,
            'key' | 'section' | 'label' | 'hint' | 'mode' | 'control'
        >
    >

function spec(
    key: string,
    section: SettingSectionId,
    label: string,
    hint: string,
    mode: SettingKeyMode,
    rest: Rest
): SettingSpecView {
    return { key, section, label, hint, mode, ...rest }
}

/**
 * The pages of the settings screen, ported from `BUNDLED_PAGES` in the dashboard. Settings that live on other tabs
 * (`previews.*`, `providers.allow.*`, `access.roles`) are on no page.
 */
export const SETTINGS_PAGES: SettingsPageView[] = [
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
        label: 'Releases and approvals',
        description: 'How a new version goes live, and who has to agree.',
        keys: [
            'releases.rollout',
            'releases.approvals',
            'releases.approvers',
            'releases.environmentApprovers',
            'releases.approvalDelegations',
            'releases.freezeWindows',
        ],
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

const BASE_SETTINGS_SCHEMA: SettingsSchemaView = {
    version: 2,
    pages: SETTINGS_PAGES,
    specs: [
        spec(
            'domains.domain',
            'domains',
            'Domain',
            'The domain this group owns. Services below get a host name under it.',
            'override',
            {
                control: {
                    type: 'text',
                    format: 'domain',
                    placeholder: 'example.com',
                    maxLength: 253,
                },
                narrowable: false,
            }
        ),
        spec(
            'domains.dnsProvider',
            'domains',
            'DNS provider',
            'Where records for the domain are written.',
            'override',
            {
                control: {
                    type: 'select',
                    source: { kind: 'provider', provider: 'dns' },
                },
                requires: domainSet,
                requiresReason:
                    'Set the domain first. The DNS provider writes records for it.',
            }
        ),
        spec(
            'domains.issuer',
            'domains',
            'Certificate issuer',
            'Who signs certificates for names under the domain.',
            'override',
            {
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
            }
        ),

        spec(
            'providers.allow.dns',
            'providers',
            'DNS providers allowed below',
            'Restricts which DNS providers groups and services below may choose.',
            'override',
            {
                control: {
                    type: 'multiselect',
                    source: { kind: 'provider', provider: 'dns' },
                },
                sensitive: true,
            }
        ),
        spec(
            'providers.allow.registry',
            'providers',
            'Registries allowed below',
            'Restricts which container registries groups and services below may choose.',
            'override',
            {
                control: {
                    type: 'multiselect',
                    source: { kind: 'provider', provider: 'registry' },
                },
                sensitive: true,
            }
        ),
        spec(
            'providers.allow.git',
            'providers',
            'Git hosts allowed below',
            'Restricts which git hosts groups and services below may read code from.',
            'override',
            {
                control: {
                    type: 'multiselect',
                    source: { kind: 'provider', provider: 'git' },
                },
                sensitive: true,
            }
        ),
        spec(
            'providers.allow.secrets',
            'providers',
            'Secret managers allowed below',
            'Restricts which secret managers groups and services below may use.',
            'override',
            {
                control: {
                    type: 'multiselect',
                    source: { kind: 'provider', provider: 'secrets' },
                },
                sensitive: true,
            }
        ),
        spec(
            'providers.allow.notification',
            'providers',
            'Alert channels allowed below',
            'Restricts which alert channels groups and services below may send to.',
            'override',
            {
                control: {
                    type: 'multiselect',
                    source: { kind: 'provider', provider: 'notification' },
                },
                sensitive: true,
            }
        ),
        spec(
            'providers.gitHost',
            'providers',
            'Git host',
            'The connected account new services read code from.',
            'default',
            {
                control: {
                    type: 'select',
                    source: { kind: 'provider', provider: 'git' },
                },
            }
        ),
        spec(
            'providers.registry',
            'providers',
            'Registry',
            'The registry new services pull images from.',
            'default',
            {
                control: {
                    type: 'select',
                    source: { kind: 'provider', provider: 'registry' },
                },
            }
        ),
        spec(
            'providers.secretManager',
            'providers',
            'Secret manager',
            'Where variables may refer to secrets.',
            'default',
            {
                control: {
                    type: 'select',
                    source: { kind: 'provider', provider: 'secrets' },
                },
            }
        ),

        spec(
            'source.trigger',
            'source',
            'Release trigger',
            'What starts a release.',
            'default',
            {
                control: fixed([
                    opt('push', 'A push', 'Every push to the watched branch.'),
                    opt('tag', 'A tag', 'A new version tag.'),
                    opt(
                        'new-image',
                        'A new image',
                        'A new image in the registry.'
                    ),
                    opt(
                        'upstream',
                        'An upstream release',
                        'When the service it builds on releases.'
                    ),
                    opt('manual', 'Only when asked'),
                ]),
            }
        ),
        spec(
            'source.builder',
            'source',
            'Builder',
            'What turns code into an image.',
            'default',
            {
                control: fixed([
                    opt('auto', 'Detect it'),
                    opt('dockerfile', 'Dockerfile'),
                    opt('nixpacks', 'Nixpacks'),
                    opt('railpack', 'Railpack'),
                    opt('buildpacks', 'Buildpacks'),
                    opt('static', 'Static files'),
                ]),
            }
        ),

        spec(
            'runner.engine',
            'runner',
            'Engine',
            'Where runners execute.',
            'default',
            {
                control: fixed([
                    opt('auto', 'Let the platform choose'),
                    opt('docker', 'Docker'),
                    opt('swarm', 'Swarm'),
                ]),
            }
        ),
        spec(
            'runner.restart',
            'runner',
            'Restart policy',
            'What happens when a process exits.',
            'default',
            {
                control: fixed([
                    opt('on-failure', 'When it fails'),
                    opt('always', 'Always'),
                    opt('never', 'Never'),
                ]),
            }
        ),
        spec(
            'runner.nonRoot',
            'runner',
            'Refuse to run as root',
            'Fails the start when the image would run as user 0.',
            'default',
            {
                control: {
                    type: 'toggle',
                    onLabel: 'Refuse root',
                    offLabel: 'Allow root',
                },
                narrowable: false,
            }
        ),
        spec(
            'runner.readOnlyRoot',
            'runner',
            'Read-only root filesystem',
            'Only volumes and temporary folders are writable.',
            'default',
            {
                control: {
                    type: 'toggle',
                    onLabel: 'Read-only',
                    offLabel: 'Writable',
                },
                narrowable: false,
            }
        ),

        spec(
            'network.boundary',
            'network',
            'Is a boundary',
            'Inside it services reach each other by exposure; across it nothing passes unless allowed.',
            'override',
            {
                control: {
                    type: 'toggle',
                    onLabel: 'A boundary',
                    offLabel: 'Not a boundary',
                },
                narrowable: false,
                appliesTo: ['group'],
                sensitive: true,
            }
        ),
        spec(
            'network.stance',
            'network',
            'Default stance',
            'What happens to traffic nothing else decided.',
            'default',
            {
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
            }
        ),
        spec(
            'network.mutualTls',
            'network',
            'Mutual TLS',
            'Each side of a call proves who it is.',
            'default',
            {
                control: {
                    type: 'toggle',
                    onLabel: 'Required',
                    offLabel: 'Not required',
                },
                narrowable: false,
                appliesTo: ['group'],
                requires: isBoundary,
                requiresReason:
                    'Mutual TLS protects traffic that crosses a boundary. Make this group, or one above it, a boundary first.',
            }
        ),
        spec(
            'network.range',
            'network',
            'Range',
            'The private address range of the boundary network, such as 10.20.0.0/16.',
            'default',
            {
                control: {
                    type: 'text',
                    format: 'cidr',
                    placeholder: '10.20.0.0/16',
                },
                narrowable: false,
                appliesTo: ['group'],
                requires: isBoundary,
                requiresReason: 'Only a boundary has a network range.',
            }
        ),
        spec(
            'network.dnsSuffix',
            'network',
            'DNS suffix',
            'What names inside the boundary end with.',
            'default',
            {
                control: {
                    type: 'text',
                    format: 'hostname',
                    placeholder: 'partners.internal',
                },
                narrowable: false,
                appliesTo: ['group'],
                requires: isBoundary,
                requiresReason: 'Only a boundary has a DNS suffix.',
            }
        ),
        spec(
            'network.egress',
            'network',
            'Egress',
            'How traffic leaves the boundary: platform addresses, named static addresses, or none.',
            'default',
            {
                control: fixed([
                    opt('platform', 'Platform addresses'),
                    opt('static', 'Named static addresses'),
                    opt('none', 'No egress'),
                ]),
                appliesTo: ['group'],
                requires: isBoundary,
                requiresReason: 'Only a boundary decides how traffic leaves.',
            }
        ),

        spec(
            'routing.middlewares',
            'routing',
            'Middlewares',
            'Applied to every route below, in order.',
            'merge',
            {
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
            }
        ),
        spec(
            'variables.vars',
            'variables',
            'Variables',
            'Names and values every service below receives.',
            'merge',
            {
                control: {
                    type: 'map',
                    keyFormat: 'env-var',
                    valueKind: 'text',
                    max: 200,
                },
                narrowable: false,
            }
        ),
        spec(
            'placement.regions',
            'placement',
            'Regions',
            'Where copies may run.',
            'merge',
            {
                control: { type: 'multiselect', source: { kind: 'regions' } },
            }
        ),

        spec(
            'releases.rollout',
            'releases',
            'Rollout strategy',
            'How a new version replaces the old.',
            'default',
            {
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
            }
        ),
        spec(
            'releases.approvals',
            'releases',
            'Releases need approval',
            'A person must approve a release before it goes live. Approvers required says how many.',
            'default',
            {
                control: {
                    type: 'toggle',
                    onLabel: 'Needed',
                    offLabel: 'Not needed',
                },
                narrowable: false,
                sensitive: true,
            }
        ),
        spec(
            'releases.approvers',
            'releases',
            'Approvers required',
            'How many distinct people must approve a release when approvals are on.',
            'default',
            {
                control: {
                    type: 'number',
                    min: 1,
                    max: 10,
                    step: 1,
                    unit: 'people',
                },
                default: 1,
                narrowable: false,
                sensitive: true,
            }
        ),
        spec(
            'releases.freezeWindows',
            'releases',
            'Release freeze windows',
            'Recurring windows when releases are blocked or queued. Stored as a JSON list of windows with name, days, from/to, timezone and action.',
            'default',
            {
                control: {
                    type: 'text',
                    format: 'text',
                    maxLength: 20000,
                },
                narrowable: false,
                sensitive: true,
            }
        ),
        spec(
            'releases.environmentApprovers',
            'releases',
            'Approvers per environment',
            'Optional JSON object keyed by environment name. Each value may be an allow-list array or an object with approvers, count, allowList and users. A value here narrows who may approve that environment; it never lowers the N-of-M count.',
            'default',
            {
                control: {
                    type: 'text',
                    format: 'text',
                    maxLength: 10000,
                },
                narrowable: false,
                sensitive: true,
            }
        ),
        spec(
            'releases.approvalDelegations',
            'releases',
            'Approval delegations',
            'Optional JSON object mapping a delegate to the approver or approvers they stand in for. Delegation only lets a named person vote; it never removes the N-of-M requirement.',
            'default',
            {
                control: {
                    type: 'text',
                    format: 'text',
                    maxLength: 10000,
                },
                narrowable: false,
                sensitive: true,
            }
        ),

        spec(
            'previews.enabled',
            'previews',
            'Previews allowed',
            'Whether a service below may get a preview for a change.',
            'default',
            {
                control: {
                    type: 'toggle',
                    onLabel: 'Allowed',
                    offLabel: 'Off',
                },
                narrowable: false,
            }
        ),
        spec(
            'previews.baseline',
            'previews',
            'Borrows from',
            'The environment a preview is cut from, and the rest of the system it talks to by default. Automatic picks a non-production one, or production in safe mode.',
            'default',
            {
                control: {
                    type: 'select',
                    source: { kind: 'preview-baselines' },
                },
                requires: previewsOn,
                requiresReason: 'Turn previews on first.',
                optionRules: [],
            }
        ),
        spec(
            'previews.ttl',
            'previews',
            'Lives for',
            'How long a preview stays after its last update.',
            'default',
            {
                control: fixed([
                    opt('6h', '6 hours'),
                    opt('24h', '24 hours'),
                    opt('3d', '3 days'),
                    opt('7d', '7 days'),
                    opt('merged', 'Until the change is merged'),
                ]),
                requires: previewsOn,
                requiresReason: 'Turn previews on first.',
            }
        ),
        spec(
            'previews.urlPattern',
            'previews',
            'Address pattern',
            'Where a preview is reachable. Use {number}, {service}, {branch} and {domain}.',
            'default',
            {
                control: {
                    type: 'text',
                    format: 'url-pattern',
                    placeholder: 'pr-{number}.{service}.{domain}',
                    maxLength: 120,
                },
                narrowable: false,
                requires: previewsOn,
                requiresReason: 'Turn previews on first.',
            }
        ),
        spec(
            'previews.maxConcurrent',
            'previews',
            'At most at once',
            'The most previews a service may run at the same time.',
            'default',
            {
                control: {
                    type: 'number',
                    min: 1,
                    max: 100,
                    step: 1,
                    unit: 'previews',
                },
                requires: previewsOn,
                requiresReason: 'Turn previews on first.',
            }
        ),
        spec(
            'previews.protection',
            'previews',
            'Who can open a preview',
            'Nobody extra, people who sign in, or people with a link token.',
            'default',
            {
                control: fixed([
                    opt('none', 'Anyone with the link'),
                    opt('sign-in', 'People who sign in'),
                    opt('token', 'People with a link token'),
                ]),
                requires: previewsOn,
                requiresReason: 'Turn previews on first.',
            }
        ),
        spec(
            'previews.approval',
            'previews',
            'A person approves first',
            'A preview waits for approval before it starts.',
            'default',
            {
                control: {
                    type: 'toggle',
                    onLabel: 'Needed',
                    offLabel: 'Not needed',
                },
                narrowable: false,
                requires: previewsOn,
                requiresReason: 'Turn previews on first.',
            }
        ),
        spec(
            'previews.dependencies',
            'previews',
            'Reach into shared systems',
            'What a preview may do to databases and queues it shares with its borrowed environment.',
            'default',
            {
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
            }
        ),
        spec(
            'previews.secrets',
            'previews',
            'Secrets',
            "Preview-only secrets, the borrowed environment's, or none.",
            'default',
            {
                control: fixed([
                    opt('preview-scoped', 'Preview-only secrets'),
                    opt(
                        'inherit-baseline',
                        'The borrowed environment’s secrets'
                    ),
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
            }
        ),
        // The dashboard owns the JSON shape of these two documents (see
        // `domains/previews/settings.ts`). They are text values, but the schema's text formats
        // describe domains and URLs; a dynamic select accepts their JSON without pretending the
        // value is a hostname. They are on no settings page and are edited beside the policy.
        spec(
            'previews.triggers',
            'previews',
            'Trigger rules',
            'The events and conditions that create, update, pause or destroy a preview, as JSON.',
            'default',
            {
                control: {
                    type: 'select',
                    source: { kind: 'preview-baselines' },
                },
                narrowable: false,
            }
        ),
        spec(
            'previews.provides',
            'previews',
            'What previews may use',
            'Whether another preview may use a service, take its own copy, or share an environment instance, as JSON.',
            'default',
            {
                control: {
                    type: 'select',
                    source: { kind: 'preview-baselines' },
                },
                narrowable: false,
            }
        ),

        // Roles live on the Access tab: who may do what is not a value to cascade, it is a grant.
        spec(
            'access.roles',
            'access',
            'Roles',
            'Who may do what, as name to role.',
            'merge',
            {
                control: { type: 'map', keyFormat: 'label', valueKind: 'text' },
                narrowable: false,
                appliesTo: [],
            }
        ),

        spec(
            'operations.backups',
            'operations',
            'Backups',
            'How often data components are backed up.',
            'default',
            {
                control: fixed([
                    opt('off', 'Off'),
                    opt('weekly', 'Weekly'),
                    opt('daily', 'Daily'),
                    opt('hourly', 'Hourly'),
                ]),
            }
        ),
        spec(
            'operations.alertChannel',
            'operations',
            'Alert channel',
            'Where alerts for services below go.',
            'default',
            {
                control: {
                    type: 'select',
                    source: { kind: 'provider', provider: 'notification' },
                },
            }
        ),

        spec(
            'ownership.owner',
            'ownership',
            'Owner',
            'The team or person to ask.',
            'default',
            {
                control: { type: 'select', source: { kind: 'owners' } },
            }
        ),
        spec(
            'ownership.tier',
            'ownership',
            'Tier',
            'How much a service matters.',
            'default',
            {
                control: fixed([
                    opt('critical', 'Critical', 'Wakes someone up.'),
                    opt('standard', 'Standard'),
                    opt('best-effort', 'Best effort'),
                ]),
            }
        ),

        // The public status page. Read from the ROOT group only; a child value is ignored by the
        // public read, so the dedicated Settings page is the one place to change it.
        spec(
            'statusPage.enabled',
            'statusPage',
            'Status page published',
            'Serves the public page at /status/<address>. Off keeps the address private.',
            'default',
            {
                control: {
                    type: 'toggle',
                    onLabel: 'Published',
                    offLabel: 'Private',
                },
                narrowable: false,
                appliesTo: ['group'],
            }
        ),
        spec(
            'statusPage.slug',
            'statusPage',
            'Address',
            'The path the public page answers on: /status/<address>. Lowercase letters, digits and dashes.',
            'default',
            {
                control: {
                    type: 'text',
                    format: 'slug',
                    placeholder: 'status',
                    maxLength: 63,
                },
                narrowable: false,
                appliesTo: ['group'],
            }
        ),
        spec(
            'statusPage.title',
            'statusPage',
            'Title',
            'The heading a visitor reads first.',
            'default',
            {
                control: {
                    type: 'text',
                    format: 'text',
                    placeholder: 'Acme status',
                    maxLength: 80,
                },
                narrowable: false,
                appliesTo: ['group'],
            }
        ),
        spec(
            'statusPage.message',
            'statusPage',
            'Message',
            'One sentence under the title. Empty shows only the components and incidents.',
            'default',
            {
                control: {
                    type: 'text',
                    format: 'text',
                    placeholder: 'We are watching the platform.',
                    maxLength: 500,
                },
                narrowable: false,
                appliesTo: ['group'],
            }
        ),
    ],
}

// ── service defaults a group may set ────────────────────────────────────────
/**
 * A group may set any SERVICE key as a default for the services below it (`20e`).
 *
 * The group control vocabulary is smaller than the service registry's (no rows/list/union), so
 * those keys are skipped until the editor supports them — silently dropping a controllable key
 * would be worse than not offering it yet.
 */
function toGroupControl(control: SettingControl): SettingControlView | null {
    switch (control.kind) {
        case 'boolean':
            return { type: 'toggle' }
        case 'number':
            return {
                type: 'number',
                ...(control.min === undefined ? {} : { min: control.min }),
                ...(control.max === undefined ? {} : { max: control.max }),
                ...(control.step === undefined ? {} : { step: control.step }),
                ...(control.unit === undefined ? {} : { unit: control.unit }),
            }
        case 'quantity':
            return {
                type: 'number',
                min: 0,
                unit: control.unit,
            }
        case 'select':
            return {
                type: 'select',
                source: {
                    kind: 'static',
                    options: control.options.map((option) => ({
                        value: option.value,
                        label: option.label ?? option.value,
                    })),
                },
            }
        case 'multiselect':
            return {
                type: 'multiselect',
                source: {
                    kind: 'static',
                    options: control.options.map((option) => ({
                        value: option.value,
                        label: option.label ?? option.value,
                    })),
                },
            }
        case 'text':
        case 'secret':
            return {
                type: 'text',
                format: 'label',
                ...(control.kind === 'text' && control.placeholder !== undefined
                    ? { placeholder: control.placeholder }
                    : {}),
            }
        case 'map':
            return { type: 'map', keyFormat: 'label', valueKind: 'text' }
        case 'list':
        case 'rows':
        case 'union':
            return null
    }
}

const SERVICE_DEFAULT_SPECS: SettingSpecView[] = SETTING_SPECS.flatMap(
    (serviceSpec) => {
        const control = toGroupControl(serviceSpec.control)
        if (control === null) return []
        const defaultValue = serviceSpec.default
        const safeDefault =
            defaultValue === undefined ||
            typeof defaultValue === 'string' ||
            typeof defaultValue === 'number' ||
            typeof defaultValue === 'boolean' ||
            (Array.isArray(defaultValue) &&
                defaultValue.every((entry) => typeof entry === 'string')) ||
            (defaultValue !== null &&
                typeof defaultValue === 'object' &&
                !Array.isArray(defaultValue) &&
                Object.values(defaultValue).every(
                    (entry) => typeof entry === 'string'
                ))
                ? defaultValue
                : undefined
        return [
            {
                key: serviceSpec.key,
                section: 'runner',
                label: serviceSpec.label,
                hint: serviceSpec.hint ?? '',
                mode:
                    serviceSpec.mode === 'merge'
                        ? 'merge'
                        : serviceSpec.mode === 'default'
                          ? 'default'
                          : 'override',
                control,
                ...(safeDefault === undefined
                    ? {}
                    : {
                          default: safeDefault as SettingSpecView['default'],
                      }),
                appliesTo: ['group', 'service'],
                ...(serviceSpec.secret === true ? { sensitive: true } : {}),
            },
        ]
    }
)

const SERVICE_DEFAULTS_PAGE: SettingsPageView = {
    id: 'service-defaults',
    label: 'Service defaults',
    description:
        'Values every service below starts with. A service can override them unless the group locks the value.',
    keys: SERVICE_DEFAULT_SPECS.map((spec) => spec.key),
}

/** The group schema, plus the service keys a group may set as defaults. */
export const SETTINGS_SCHEMA: SettingsSchemaView = {
    ...BASE_SETTINGS_SCHEMA,
    pages: [...(BASE_SETTINGS_SCHEMA.pages ?? []), SERVICE_DEFAULTS_PAGE],
    specs: [...BASE_SETTINGS_SCHEMA.specs, ...SERVICE_DEFAULT_SPECS],
}

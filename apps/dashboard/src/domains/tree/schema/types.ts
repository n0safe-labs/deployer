import type { EnvKind, KeyMode, SectionId, SettingValue } from '../core/types'

/**
 * The settings schema: what each setting IS, how it is edited, when it applies, and where its
 * choices come from. It is plain JSON-serialisable data on purpose: the platform serves it (so a
 * new setting, a new provider kind or a new rule needs no dashboard release), and the dashboard
 * bundles a default copy only so the screens work before the platform answers.
 *
 * Forms are built from it. Nothing here asks for a raw string where a choice exists: a setting
 * that names a provider, a team, a region or an environment kind is a select fed by an option
 * source, and free text appears only where the value is inherently free (a domain, a pattern),
 * with a format that is checked strictly.
 */

export interface SchemaOption {
    value: string
    label: string
    hint?: string
}

/** Where the choices of a select come from. */
export type OptionSource =
    | { kind: 'static'; options: readonly SchemaOption[] }
    /** A connected provider of one kind: DNS, container registry, git host, secret manager, notification channel. */
    | { kind: 'provider'; provider: ProviderKind }
    /** The environment kinds that exist for this node (declared on it or above). */
    | { kind: 'environment-kinds' }
    /** Names of the environments visible to this node. */
    | { kind: 'environments' }
    /** What a preview may borrow: automatic, or one of the environments visible to this node. */
    | { kind: 'preview-baselines' }
    /** Regions the platform's nodes sit in. */
    | { kind: 'regions' }
    /** Teams and people who can be named as an owner. */
    | { kind: 'owners' }
    /** Roles that can be granted in a group. */
    | { kind: 'roles' }

export type ProviderKind =
    'dns' | 'registry' | 'git' | 'secrets' | 'notification' | 'certificate'

export const PROVIDER_KINDS: readonly {
    kind: ProviderKind
    label: string
    plural: string
    connectHint: string
}[] = [
    {
        kind: 'dns',
        label: 'DNS provider',
        plural: 'DNS providers',
        connectHint: 'Connect a DNS account in Network.',
    },
    {
        kind: 'registry',
        label: 'Container registry',
        plural: 'Container registries',
        connectHint: 'Add a registry in Settings.',
    },
    {
        kind: 'git',
        label: 'Git host',
        plural: 'Git hosts',
        connectHint: 'Connect a git account in Integrations.',
    },
    {
        kind: 'secrets',
        label: 'Secret manager',
        plural: 'Secret managers',
        connectHint: 'Connect a secret manager in Integrations.',
    },
    {
        kind: 'notification',
        label: 'Alert channel',
        plural: 'Alert channels',
        connectHint: 'Add a channel in Alerts.',
    },
    {
        kind: 'certificate',
        label: 'Certificate authority',
        plural: 'Certificate authorities',
        connectHint: 'Add a certificate issuer in Network.',
    },
]

/** Free text is allowed only with a format, and the format is enforced. */
export type TextFormat =
    | 'domain'
    | 'hostname'
    | 'url-pattern'
    | 'cidr'
    | 'email'
    | 'slug'
    | 'env-name'
    | 'label'
    | 'text'

export type Control =
    | { type: 'toggle'; onLabel?: string; offLabel?: string }
    | { type: 'select'; source: OptionSource }
    | { type: 'multiselect'; source: OptionSource; max?: number }
    | {
          type: 'number'
          min?: number
          max?: number
          step?: number
          unit?: string
      }
    | {
          type: 'duration'
          units: readonly ('m' | 'h' | 'd')[]
          min?: number
          max?: number
      }
    | {
          type: 'text'
          format: TextFormat
          placeholder?: string
          maxLength?: number
      }
    /** Names to values: variables, labels. The key format is strict; values are text or a secret reference. */
    | {
          type: 'map'
          keyFormat: TextFormat | 'env-var'
          valueKind: 'text' | 'secret-ref'
          max?: number
      }

/** What a condition reads. */
export type Subject =
    /** The value that applies to this node, after the cascade. */
    | { scope: 'self'; key: string }
    /** The value set on an ancestor group (any of them). */
    | { scope: 'ancestors'; key: string }
    /** The value set on any group or service below this node. */
    | { scope: 'descendants'; key: string }

export type Condition =
    | { all: readonly Condition[] }
    | { any: readonly Condition[] }
    | { not: Condition }
    | ({ op: 'set' | 'unset' } & Subject)
    | ({ op: 'eq' | 'ne'; value: SettingValue } & Subject)
    | ({ op: 'in'; values: readonly string[] } & Subject)
    /** The node can see at least one environment of this kind. */
    | { op: 'has-environment'; kind?: EnvKind }
    /** The node is a group (true) or a service (false). */
    | { op: 'is-group'; value: boolean }
    /** At least one provider of this kind is connected. */
    | { op: 'has-provider'; provider: ProviderKind }

/** A choice that is not available, and why. Evaluated per option. */
export interface OptionRule {
    value: string
    availableWhen: Condition
    reason: string
}

export interface SettingSpec {
    key: string
    section: SectionId
    label: string
    hint: string
    mode: KeyMode
    control: Control
    /** The value used when nothing in the tree sets one. Shown, never written. */
    default?: SettingValue
    /** Must hold for the setting to be editable. When it does not, the setting is shown disabled with `requiresReason`. */
    requires?: Condition
    requiresReason?: string
    /** When this holds the setting is not shown at all (it makes no sense here). */
    hideWhen?: Condition
    /** Options that are disabled while their condition does not hold. */
    optionRules?: readonly OptionRule[]
    /** Nodes that may carry it. Default: groups and services. */
    appliesTo?: readonly ('group' | 'service')[]
    /** The setting changes what runs, so a change asks for a second look first. */
    sensitive?: boolean
    /** Whether a group may narrow the choices below it. Default: true for select, multiselect, number and duration; a toggle is narrowed by locking it. */
    narrowable?: boolean
}

/**
 * A page of the settings screen: a small, task-shaped set of settings. The platform decides the
 * pages along with the settings, so a new setting lands on the right page without a dashboard
 * release. Settings that belong to another tab (environments, previews, access) are on no page.
 */
export interface SettingsPage {
    id: string
    label: string
    /** One plain sentence under the page title. */
    description: string
    /** Setting keys, in the order they are shown. */
    keys: readonly string[]
    /** Pages a service does not need are hidden from services (default: shown to both). */
    appliesTo?: readonly ('group' | 'service')[]
}

export interface SettingsSchema {
    version: number
    specs: readonly SettingSpec[]
    /** Absent in an older platform schema: the bundled pages are used. */
    pages?: readonly SettingsPage[]
}

/** What the screens know when they evaluate a schema. */
export interface SchemaContext {
    /** Options for each source that needs data the dashboard reads elsewhere. */
    providers: Readonly<Record<ProviderKind, readonly SchemaOption[]>>
    regions: readonly SchemaOption[]
    owners: readonly SchemaOption[]
    roles: readonly SchemaOption[]
    /**
     * The wildcard host the public lane answers on, without the `*.` (e.g. `deployer.example.com`).
     * A public service with no domain of its own gets an address under it, so the missing domain is
     * an advisory, not a blocker. Null when no public lane carries a hostname.
     */
    platformHost?: string | null
}

export const EMPTY_CONTEXT: SchemaContext = {
    providers: {
        dns: [],
        registry: [],
        git: [],
        secrets: [],
        notification: [],
        certificate: [],
    },
    regions: [],
    owners: [],
    roles: [],
    platformHost: null,
}

export type Availability =
    | { state: 'editable' }
    /** Shown, but cannot be changed here: an ancestor enforces it, or a precondition does not hold. */
    | {
          state: 'disabled'
          reason: string
          because: 'enforced' | 'requires' | 'descendants'
      }
    /** Not shown: it does not apply to this node. */
    | { state: 'hidden' }

export interface ResolvedOption extends SchemaOption {
    disabled: boolean
    reason: string | null
}

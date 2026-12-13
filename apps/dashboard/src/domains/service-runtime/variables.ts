/**
 * Pure helpers for the service Variables tab.
 *
 * The variables themselves come from the project service (`orpc.services.variables`);
 * nothing here stores a value. These are the shapes the screen edits, the `.env`
 * parser, the template checks the Save button obeys, and the scope labels.
 *
 * A row is either FIXED (a literal typed here) or DYNAMIC (a `${ … }` template the
 * server resolves at deploy time). A dynamic row's RESOLVED VALUE never reaches the
 * browser — it is the credential more often than not — so the read model carries the
 * template, the outcome and a display-only mask instead.
 */

// The `.env` grammar is owned by the project contracts (pure module, no
// framework imports) so the dashboard parser and the server preview apply
// can never disagree. The relative path is deliberate: this app does not
// declare `@deployer/project-contracts` (verified: the package specifier
// does not resolve here), so the E07 integration doc carries the dep
// addition + one-line swap for the primary.
import {
    classifyEnvImportItems,
    isEnvImportMask,
    parseEnvImport,
    type EnvImportItemState,
} from '../../../../../packages/contracts/project/modules/service/env-import'

export type VariableScope = 'runtime' | 'build' | 'both'

export type { EnvImportItemState }
export { isEnvImportMask }

/** Why a dynamic row failed, and what it read. Mirrors the contract's jsonb column. */
export interface VariableReference {
    type: 'project' | 'service' | 'environment' | 'database'
    id: string
    property: string
    path?: string
}

/** The outcome of the last resolution, as the project contract spells it. */
export type VariableResolutionStatus = 'pending' | 'resolved' | 'failed'

export interface ServiceVariable {
    id: string
    serviceId: string
    /** `service` rows are scoped to this service; `environment` rows are shared. */
    source: 'environment' | 'service'
    environmentId: string
    key: string
    /** The stored literal. Always empty for a dynamic row. */
    value: string
    secret: boolean
    scope: VariableScope
    updatedAt: string
    /** A dynamic row resolves `template` instead of using `value`. */
    dynamic: boolean
    /** The `${ … }` template; null for a fixed value. */
    template: string | null
    resolutionStatus: VariableResolutionStatus
    resolutionError: string | null
    /** ISO timestamp of the last successful resolution, null when never resolved. */
    lastResolved: string | null
    references: VariableReference[]
    /** Display-only placeholder for the resolved value; NEVER the value itself. */
    maskedResolved: string | null
    /** A resolved value exists, whether or not it may be read back. */
    hasResolvedValue: boolean
    /** The active credential generation (1 for a non-rotated secret). */
    secretVersion: number
    /** The retained generation, shown while the overlap is open. */
    previousVersion: number | null
    /** A previous generation is kept until the next successful redeploy. */
    hasPreviousValue: boolean
    rotationPending: boolean
    /** When the active generation replaced the previous one. */
    rotatedAt: string | null
    /** Credential shapes found in a non-secret legacy value (the value is withheld). */
    scanFindings: {
        provider: string
        label: string
        confidence: 'high' | 'medium' | 'low'
    }[]
    /** The stored literal matched a credential shape; it is not editable here. */
    valueRedacted: boolean
    /**
     * E07 feature 1: a whole-value `${{secrets.NAME}}` pointer on a fixed row.
     * Mirrors `projectVariableSchema.secretReference`; the badge component in
     * the variables view renders it. Absent on every other row.
     */
    secretReference?: SecretReferenceLike | undefined
}

/** `projectVariable.secretReference`, mirrored (this domain owns no contract import). */
export interface SecretReferenceLike {
    name: string
    resolvesTo: {
        environmentId: string
        environmentName: string | null
        variableKey: string
    } | null
    readRule: 'project-read'
    canRead?: boolean
}

export interface VariableDraft {
    key: string
    value: string
    secret: boolean
    scope: VariableScope
    dynamic: boolean
    template: string | null
}

export const SCOPE_LABEL: Record<VariableScope, string> = {
    runtime: 'Runtime',
    build: 'Build',
    both: 'Build and runtime',
}

const SECRET_KEY = /(PASSWORD|PASSWD|TOKEN|SECRET|KEY|CREDENTIAL|PRIVATE)/i

/** Keys that look sensitive default to secret. */
export function looksSecret(key: string): boolean {
    return SECRET_KEY.test(key)
}

const KEY_FORMAT = /^[A-Za-z_][A-Za-z0-9_]*$/
export function isValidKey(key: string): boolean {
    return KEY_FORMAT.test(key)
}

// ── dynamic templates ────────────────────────────────────────────────────────

const EMPTY_REFERENCE = /\$\{\{?\s*\}\}?/

/**
 * Whether every reference brace is closed, in BOTH accepted spellings:
 * `${ … }` (the env editor's form) and `${{ … }}` (the build-arg form the platform
 * also accepts). Double braces are scanned first so `${{` is not counted again as a
 * single `${`, and `}}` is not counted as two `}`. A closer with no opener is literal
 * text, which is why only a NON-ZERO count has to match.
 *
 * This is the BFF's own scan, copied rather than approximated: the editor must refuse
 * exactly what the write contract refuses, or the form enables Save for a template the
 * server answers with an error and no field to point at.
 */
function hasBalancedReferences(template: string): boolean {
    let doubleOpens = 0
    let doubleCloses = 0
    let singleOpens = 0
    let singleCloses = 0
    let index = 0
    while (index < template.length) {
        if (template.startsWith('${{', index)) {
            doubleOpens += 1
            index += 3
            continue
        }
        if (template.startsWith('${', index)) {
            singleOpens += 1
            index += 2
            continue
        }
        if (template.startsWith('}}', index)) {
            doubleCloses += 1
            index += 2
            continue
        }
        if (template[index] === '}') singleCloses += 1
        index += 1
    }
    return (
        (doubleOpens === 0 || doubleOpens === doubleCloses) &&
        (singleOpens === 0 || singleOpens === singleCloses)
    )
}

/**
 * `${{ … }}`/`${ … }` syntax problems, before a round trip. Mirrors the server rule.
 *
 * Only the two rules the write contract enforces are checked: balanced braces and a
 * non-empty reference. Token paths are deliberately NOT validated — `${deployer.PUBLIC_URL}`
 * and `${services.web.INTERNAL_URL}` are deploy-time builtins the resolver preserves
 * verbatim, so `a.b.c.d` is legal even though this editor cannot resolve it.
 */
export function templateProblems(template: string): string[] {
    if (!hasBalancedReferences(template)) {
        return [
            'a reference starts with ${ and ends with }, and one is unclosed',
        ]
    }
    if (EMPTY_REFERENCE.test(template)) return ['a reference cannot be empty']
    return []
}

/**
 * Everything wrong with a draft; empty = the Save button may submit.
 *
 * The order matches the form (name, then the value), so the sheet can show
 * `draftProblems(draft)[0]` and it is the message about the field the operator is
 * already looking at. The rules mirror `projectVariableCreateInputSchema`; an
 * unresolved reference is NOT a problem here — forward references are legal, and the
 * resolver reports a missing one on the row after a deploy.
 */
export function draftProblems(draft: VariableDraft): string[] {
    const problems: string[] = []
    const key = draft.key.trim()
    if (key === '') {
        problems.push('Enter a name, like DATABASE_URL')
    } else if (!isValidKey(key)) {
        problems.push(`${key} is not a valid variable name`)
    }

    // `null` and `''` both mean "no template"; only a fixed row's leftover text is
    // rejected, because the server treats any non-empty string as a real template.
    const template = draft.template ?? ''
    if (draft.dynamic) {
        if (template.trim() === '') {
            problems.push(
                'a dynamic variable needs a template, e.g. "${DATABASE_URL}"'
            )
        } else {
            problems.push(...templateProblems(template))
        }
    } else if (template !== '') {
        problems.push('a fixed value cannot carry a template')
    }
    return problems
}

/**
 * How the value column must render a row. The order is the decision order the
 * cell obeys, and it is a pure function so the rule is testable without React:
 *
 * - `withheld` wins: the stored literal matched a credential shape and the read
 *   model refuses to return it.
 * - `dynamic` next: the resolved value never reaches the browser, so the row
 *   shows the resolution outcome instead of a literal.
 * - `secret` next: a secret's literal is write-only. The API returns it as
 *   empty, so it must never be mistaken for an empty value or offered for copy.
 * - `empty` and `literal` only ever describe a non-secret fixed value.
 */
export type VariableValueKind =
    'withheld' | 'dynamic' | 'secret' | 'empty' | 'literal'

export function variableValueKind(
    row: Pick<ServiceVariable, 'valueRedacted' | 'dynamic' | 'secret' | 'value'>
): VariableValueKind {
    if (row.valueRedacted) return 'withheld'
    if (row.dynamic) return 'dynamic'
    if (row.secret) return 'secret'
    if (row.value === '') return 'empty'
    return 'literal'
}

const RESOLUTION_LABEL: Record<VariableResolutionStatus, string> = {
    pending: 'Pending',
    resolved: 'Resolved',
    failed: 'Unresolved',
}

/** `Resolved` / `Unresolved` / `Pending`, for the badge. */
export function resolutionLabel(
    status: ServiceVariable['resolutionStatus']
): string {
    return RESOLUTION_LABEL[status]
}

/**
 * A one-line human description of a reference, e.g. `service api → DATABASE_URL`.
 *
 * `path` is the normalised token (`project.KEY`, `<service>.KEY`, `dep.<service>.KEY`)
 * and is the only readable owner in the payload — `id` is a uuid. Its last segment is
 * the property, which the description already ends with, so it is dropped; a bare
 * property leaves nothing to name and falls back to the id.
 */
export function describeReference(reference: VariableReference): string {
    if (reference.type !== 'service') {
        return `${reference.type} → ${reference.property}`
    }
    const segments = reference.path?.split('.') ?? []
    segments.pop()
    const owner = segments.length > 0 ? segments.join('.') : reference.id
    return `service ${owner} → ${reference.property}`
}

// ── .env import ──────────────────────────────────────────────────────────────

export interface EnvImportItem extends VariableDraft {
    /** True when the key already exists in this environment (the import overwrites it). */
    exists: boolean
}

export interface EnvParseResult {
    items: Omit<EnvImportItem, 'exists'>[]
    invalid: { line: number; text: string; reason: string }[]
    duplicates: string[]
}

/**
 * Delegates to the shared grammar in `@deployer/project-contracts`' env-import
 * module: `export ` prefixes, single/double quotes, multiline double-quoted
 * values, escapes, trailing ` #` comments after unquoted values, CRLF/BOM,
 * empty values, and duplicates (last wins). Invalid lines are reported with
 * their 1-based line number, never silently dropped.
 *
 * An imported entry is always a fixed value: a `.env` file carries literals, and a
 * `${ … }` inside one is a shell or compose reference, not a template this platform
 * should start resolving behind the operator's back.
 */
export function parseEnv(text: string): EnvParseResult {
    const parsed = parseEnvImport(text)
    return {
        items: parsed.items.map((item) => ({
            key: item.key,
            value: item.value,
            secret: looksSecret(item.key),
            scope: 'runtime' as const,
            dynamic: false,
            template: null,
        })),
        invalid: parsed.invalid,
        duplicates: parsed.duplicates,
    }
}

/**
 * One `KEY="value"` line the shared grammar reads back as exactly `value`
 * (double-quote escapes only). Used to hand parsed items to the apply
 * endpoint, which re-parses the blob server-side.
 */
export function formatEnvImportLine(key: string, value: string): string {
    const escaped = value
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"')
        .replace(/\n/g, '\\n')
        .replace(/\r/g, '\\r')
        .replace(/\t/g, '\\t')
    return `${key}="${escaped}"`
}

export interface EnvImportDryRunItem extends Omit<EnvImportItem, 'exists'> {
    state: Exclude<EnvImportItemState, 'invalid'>
    line: number
    existingId: string | null
    existingScope: 'service' | 'environment' | null
}

export interface EnvImportDryRun {
    items: EnvImportDryRunItem[]
    invalid: EnvParseResult['invalid']
    duplicates: string[]
    summary: {
        new: number
        changed: number
        unchanged: number
        invalid: number
    }
}

/**
 * The client-side dry-run classification, before anything is written.
 *
 * A stored secret is masked on the wire (its `value` here is empty), so the
 * operator cannot compare plaintext locally: an incoming mask sentinel
 * (`***` / the bullet masks) counts as `unchanged`, and any other incoming
 * value for an existing secret counts as `changed` — provisionally. The
 * server preview (`previewVariablesImport`) compares the decrypted rows and
 * is authoritative; this classification only shapes the dialog.
 */
export function dryRunEnvImport(
    text: string,
    rows: readonly ServiceVariable[]
): EnvImportDryRun {
    const parsed = parseEnvImport(text)
    // Precedence for the classifier map (last row per key wins): shared
    // environment rows first, this service's overrides on top.
    const stored = [
        ...rows.filter((row) => row.source === 'environment'),
        ...rows.filter((row) => row.source === 'service'),
    ].map((row) => ({
        key: row.key,
        id: row.id,
        serviceId: row.source === 'service' ? row.serviceId : null,
        value: row.value,
        isSecret: row.secret,
        isDynamic: row.dynamic,
        template: row.template,
    }))
    const classified = classifyEnvImportItems(parsed.items, stored)
    const items: EnvImportDryRunItem[] = classified.map((item) => ({
        key: item.key,
        value: item.value,
        secret: item.isSecret,
        scope: 'runtime' as const,
        dynamic: false,
        template: null,
        state: item.state,
        line: item.line,
        existingId: item.existingId,
        existingScope: item.existingScope,
    }))
    return {
        items,
        invalid: parsed.invalid,
        duplicates: parsed.duplicates,
        summary: {
            new: items.filter((item) => item.state === 'new').length,
            changed: items.filter((item) => item.state === 'changed').length,
            unchanged: items.filter((item) => item.state === 'unchanged')
                .length,
            invalid: parsed.invalid.length,
        },
    }
}

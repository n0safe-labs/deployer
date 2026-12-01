/**
 * Pure helpers for the service Variables tab.
 *
 * The variables themselves come from the project service (`orpc.services.variables`);
 * nothing here stores a value. These are the shapes the screen edits, the `.env`
 * parser, and the scope labels.
 */

export type VariableScope = 'runtime' | 'build' | 'both'

export interface ServiceVariable {
    id: string
    serviceId: string
    /** `service` rows are scoped to this service; `environment` rows are shared. */
    source: 'environment' | 'service'
    environmentId: string
    key: string
    value: string
    secret: boolean
    scope: VariableScope
    updatedAt: string
}

export interface VariableDraft {
    key: string
    value: string
    secret: boolean
    scope: VariableScope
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

/** KEY=VALUE per line; `#` comments, `export ` prefix and surrounding quotes are understood. */
export function parseEnv(text: string): EnvParseResult {
    const byKey = new Map<string, Omit<EnvImportItem, 'exists'>>()
    const invalid: EnvParseResult['invalid'] = []
    const duplicates = new Set<string>()
    text.replace(/\r\n/g, '\n')
        .split('\n')
        .forEach((raw, index) => {
            const line = raw.trim()
            if (line === '' || line.startsWith('#')) return
            const body = line.replace(/^export\s+/, '')
            const eq = body.indexOf('=')
            if (eq <= 0) {
                invalid.push({
                    line: index + 1,
                    text: line,
                    reason: 'Missing "=" between key and value',
                })
                return
            }
            const key = body.slice(0, eq).trim()
            let value = body.slice(eq + 1).trim()
            if (!isValidKey(key)) {
                invalid.push({
                    line: index + 1,
                    text: line,
                    reason: `"${key}" is not a valid key`,
                })
                return
            }
            if (
                value.length >= 2 &&
                ((value.startsWith('"') && value.endsWith('"')) ||
                    (value.startsWith("'") && value.endsWith("'")))
            ) {
                value = value.slice(1, -1)
            }
            if (byKey.has(key)) duplicates.add(key)
            byKey.set(key, {
                key,
                value,
                secret: looksSecret(key),
                scope: 'runtime',
            })
        })
    return { items: [...byKey.values()], invalid, duplicates: [...duplicates] }
}

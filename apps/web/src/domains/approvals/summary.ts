/**
 * What an approval request actually asks for (WEB-045).
 *
 * The ledger stores a capability name plus a free-form scope. An approver needs
 * the sentence, not `deployment:trigger` on `{ serviceId: "…" }` — but a
 * capability with no mapping must still read correctly, so the raw name is the
 * fallback rather than a guessed verb.
 */
const ACTIONS: readonly { readonly prefix: string; readonly verb: string }[] = [
    { prefix: 'deployment:', verb: 'deploy or change a deployment of' },
    { prefix: 'service:', verb: 'change' },
    { prefix: 'project:', verb: 'change' },
    { prefix: 'user:', verb: 'change the account' },
    { prefix: 'role', verb: 'change a role' },
    { prefix: 'platform.secret:', verb: 'act on a platform secret for' },
]

const SCOPE_LABELS: Record<string, string> = {
    serviceId: 'service',
    projectId: 'project',
    environment: 'environment',
    userId: 'account',
    roleId: 'role',
    platform: 'platform',
}

export interface ApprovalFact {
    readonly label: string
    readonly value: string
}

/** The action in a sentence a second person can consent to. */
export function approvalAction(permission: string): string {
    const known = ACTIONS.find((entry) => permission.startsWith(entry.prefix))
    return known === undefined
        ? `use ${permission} on`
        : known.verb
}

/** Target facts, in a stable order, for the card body. */
export function approvalFacts(
    scope: Record<string, unknown>
): ApprovalFact[] {
    const known = Object.entries(SCOPE_LABELS)
        .filter(([key]) => scope[key] !== undefined && scope[key] !== null)
        .map(([key, label]) => ({
            label,
            value: String(scope[key]),
        }))
    const extra = Object.entries(scope)
        .filter(([key]) => SCOPE_LABELS[key] === undefined)
        .map(([key, value]) => ({ label: key, value: String(value) }))
    return [...known, ...extra]
}

/**
 * How long is left, in the unit an operator thinks in.
 *
 * The API already refuses an expired row; this is the label, so a negative value
 * says "expired" rather than "-2 min".
 */
export function expiresIn(
    expiresAt: Date | string,
    now: number = Date.now()
): string {
    const remainingMs = new Date(expiresAt).getTime() - now
    if (Number.isNaN(remainingMs)) return 'expiry unknown'
    if (remainingMs <= 0) return 'expired'
    const minutes = Math.floor(remainingMs / 60_000)
    if (minutes < 60) return `expires in ${String(minutes)} min`
    const hours = Math.floor(minutes / 60)
    if (hours < 48) return `expires in ${String(hours)} h`
    return `expires in ${String(Math.floor(hours / 24))} d`
}

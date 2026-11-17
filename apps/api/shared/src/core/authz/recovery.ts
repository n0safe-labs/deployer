/**
 * `deployer authz recover` (`SEC-081`): the host-only escape from a lock-out.
 *
 * Two pure pieces so the dangerous part is testable without a database: the argument parser and the decision the script
 * applies to the account it found. The script is the only writer; it requires the database credentials the host already
 * has, and it is deliberately not reachable over HTTP.
 */
export type AuthzRecoverArgs = {
    readonly command: 'recover'
    readonly email: string
    readonly databaseUrl: string | null
}

const USAGE =
    'usage: deployer authz recover --grant-owner <email> [--database-url <url>]'

/** Parse `authz recover --grant-owner <email>`; the leading `authz` is optional so `deployer authz recover` works. */
export function parseAuthzRecoverArgs(
    argv: readonly string[]
): AuthzRecoverArgs {
    const [command, ...rest] = argv[0] === 'authz' ? argv.slice(1) : argv
    if (command !== 'recover') throw new Error(USAGE)

    let email: string | null = null
    let databaseUrl: string | null = null
    for (let index = 0; index < rest.length; index += 1) {
        const flag = rest[index]
        const value = rest[index + 1]
        if (flag === '--grant-owner' && value !== undefined) {
            email = value.trim()
            index += 1
            continue
        }
        if (flag === '--database-url' && value !== undefined) {
            databaseUrl = value.trim()
            index += 1
            continue
        }
        throw new Error(`unknown argument: ${String(flag)}\n${USAGE}`)
    }

    if (email === null || email === '' || !email.includes('@')) {
        throw new Error(`--grant-owner needs an email address\n${USAGE}`)
    }

    return { command: 'recover', email, databaseUrl }
}

export type RecoveryAccount = {
    readonly id: string
    readonly email: string
    readonly role: string | null
    readonly banned: boolean
}

export type RecoveryPlan =
    | { readonly kind: 'missing' }
    | { readonly kind: 'already-owner'; readonly id: string }
    | {
          readonly kind: 'promote'
          readonly id: string
          readonly unban: boolean
      }

/**
 * What recovery will do to the account `email` names.
 *
 * An unknown email is NOT created: the operator must have an account first (the setup wizard or an invitation owns
 * account creation), so the CLI cannot mint a new identity. An existing owner is left untouched; a banned one is
 * unbanned, because a banned owner cannot sign in to use the grant.
 */
export function planOwnerRecovery(
    account: RecoveryAccount | null
): RecoveryPlan {
    if (account === null) return { kind: 'missing' }
    if (account.role === 'superAdmin' && !account.banned) {
        return { kind: 'already-owner', id: account.id }
    }
    return { kind: 'promote', id: account.id, unban: account.banned }
}

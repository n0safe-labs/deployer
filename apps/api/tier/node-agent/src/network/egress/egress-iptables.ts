/**
 * The iptables half of the egress executor: capability, argv construction and the read-back.
 *
 * Nothing here accepts an argv from a caller. The executor renders every argument from the
 * validated plan (`egress-rules.ts`) and this module only runs `iptables -w …` through the
 * host-command port, so a request can never smuggle a shell string or an extra rule.
 */

import { Effect } from 'effect'

import { isWorkloadEgressChain } from '@deployer/node-agent-contracts/node/egress-rules'

import { EgressUnavailable } from './egress.errors'

import type { CommandResult, HostCommands } from '../host-commands.port'

/** How long iptables may wait for the xtables lock; a concurrent Docker rule insert must not make ours fail. */
export const IPTABLES_WAIT_SECONDS = '5'

export type EgressIptables = HostCommands['Service']

/** One installed DOCKER-USER jump, as the kernel prints it. */
export type InstalledEgressJump = {
    readonly source: string
    readonly chain: string
}

/**
 * The agent runs with a read-only rootfs whose only writable tmpfs is `/tmp`.
 * iptables' default lock is `/run/xtables.lock`, which cannot be created there;
 * point it at the writable tmpfs once, before the process inherits the env.
 */
export function ensureIptablesLockfile(): void {
    process.env.XTABLES_LOCKFILE ??= '/tmp/xtables.lock'
}

/** Run iptables with the lock wait in front of every argument list. */
export function runIptables(
    host: EgressIptables,
    argv: readonly string[]
): Effect.Effect<CommandResult> {
    ensureIptablesLockfile()
    return host.run('iptables', ['-w', IPTABLES_WAIT_SECONDS, ...argv])
}

/** One actionable line from a failed invocation. */
export function iptablesFailureReason(result: CommandResult): string {
    const stderr = result.stderr.trim()
    const detail = stderr === '' ? `exit ${String(result.code)}` : stderr
    if (
        result.code === 127 ||
        /executable file not found|no such file or directory/i.test(detail)
    ) {
        return 'iptables is not installed on this host'
    }
    if (
        /permission denied|operation not permitted|must be root|you need to be root/i.test(
            detail
        )
    ) {
        return 'the node agent cannot change the host firewall (root/NET_ADMIN is required)'
    }
    if (/no chain\/target\/match by that name/i.test(detail)) {
        return 'the DOCKER-USER chain does not exist on this host'
    }
    return detail
}

/**
 * Prove the executor can enforce at all: the binary runs, this process may change the firewall,
 * and Docker's own `DOCKER-USER` chain is there to jump from. A missing piece is a typed
 * `EgressUnavailable`, never a silent "enforced".
 */
export function probeEgressCapability(
    host: EgressIptables
): Effect.Effect<
    { readonly dockerUserRules: readonly string[] },
    EgressUnavailable
> {
    return Effect.gen(function* () {
        const result = yield* runIptables(host, ['-S', 'DOCKER-USER'])
        if (result.code !== 0) {
            return yield* Effect.fail(
                new EgressUnavailable({
                    reason: `Workload egress cannot be enforced: ${iptablesFailureReason(result)}`,
                })
            )
        }
        return { dockerUserRules: result.stdout.split('\n') }
    })
}

/**
 * Parse `iptables -S DOCKER-USER` into the jumps that target one of our chains.
 *
 * The kernel prints rules as `-A DOCKER-USER -s <addr> -j DEPLOYER-EG-<hex>`; a rule that is
 * not exactly that shape (Docker's own rules, a comment, a multiport match) is ignored.
 */
export function parseEgressJumps(
    rules: readonly string[]
): readonly InstalledEgressJump[] {
    const jumps: InstalledEgressJump[] = []
    for (const line of rules) {
        const tokens = line.trim().split(/\s+/)
        if (tokens[0] !== '-A' || tokens[1] !== 'DOCKER-USER') continue
        let source: string | null = null
        let chain: string | null = null
        for (let index = 2; index < tokens.length; index += 1) {
            const token = tokens[index]
            const next = tokens[index + 1]
            if (
                (token === '-s' || token === '--source') &&
                next !== undefined
            ) {
                source = next
                index += 1
            } else if (
                (token === '-j' || token === '--jump') &&
                next !== undefined
            ) {
                chain = next
                index += 1
            }
        }
        if (source === null || chain === null) continue
        if (!isWorkloadEgressChain(chain)) continue
        jumps.push({ source, chain })
    }
    return jumps
}

/** The `-A <chain>` lines `iptables -S <chain>` printed. */
export function parseChainRules(
    chain: string,
    rules: readonly string[]
): readonly string[] {
    return rules
        .map((line) => line.trim())
        .filter((line) => line.startsWith(`-A ${chain} `))
}

/**
 * What iptables prints for a rule we inserted, in a comparable form.
 *
 * Conntrack states can be printed in a different order than they were written; whitespace is
 * normalised for the same reason. Everything else is compared verbatim, so a missing or altered
 * rule is detected instead of assumed.
 */
export function canonicalRule(line: string): string {
    return line
        .trim()
        .split(/\s+/)
        .map((token) => {
            if (!token.includes(',')) return token
            const states = token.split(',')
            if (!states.every((state) => /^[A-Z_]+$/.test(state))) return token
            return [...states].sort().join(',')
        })
        .join(' ')
}

/** The expected rules (`-A …`) the kernel does not have, in canonical form. */
export function missingRules(
    expected: readonly string[],
    installed: readonly string[]
): readonly string[] {
    const present = new Set(installed.map(canonicalRule))
    return expected.filter((rule) => !present.has(canonicalRule(rule)))
}

/** The source address without `/32`, for comparing kernel output with resolved task IPs. */
export function bareAddress(value: string): string {
    return value.endsWith('/32') ? value.slice(0, -3) : value
}

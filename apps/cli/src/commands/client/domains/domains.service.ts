import { Context, Effect } from 'effect'

import { BffClient } from '../../../client/bff-client'

import type { CredentialStore } from '../../../client/credential-store'
import type { CommandError } from '../../../runtime/command/effect-command'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'

export type DomainRow = {
    readonly id: string
    readonly domain: string
    readonly projectId: string
    readonly projectName: string | null
    readonly verification: 'pending' | 'verified' | 'failed'
    readonly verificationMethod: 'txt_record' | 'cname_record'
    readonly primary: boolean
    readonly verifiedAt: string | null
}

export type DomainListOptions = {
    readonly projectId?: string
}

export type DomainAddOptions = {
    readonly projectId: string
    readonly domain: string
    readonly verificationMethod?: 'txt_record' | 'cname_record'
    readonly primary?: boolean
}

export type DomainIdOptions = {
    readonly projectId: string
    readonly domainId: string
}

export type DomainAdded = {
    readonly id: string
    readonly domain: string
    readonly method: 'txt_record' | 'cname_record'
    readonly recordName: string
    readonly recordValue: string
    readonly instructions: string
}

export type DomainVerification = {
    readonly verified: boolean
    readonly message: string
}

export type DomainRemoval = {
    readonly ok: boolean
    readonly message: string | null
}

export type DomainsCommandServiceShape = {
    readonly list: (
        options: DomainListOptions
    ) => Effect.Effect<
        CommandResult<readonly DomainRow[]>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly add: (
        options: DomainAddOptions
    ) => Effect.Effect<
        CommandResult<DomainAdded>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly verify: (
        options: DomainIdOptions
    ) => Effect.Effect<
        CommandResult<DomainVerification>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly remove: (
        options: DomainIdOptions
    ) => Effect.Effect<
        CommandResult<DomainRemoval>,
        CommandError,
        BffClient | CredentialStore
    >
}

const PAGE_SIZE = 100
const DETAIL_WAVE = 4

class DomainsCommandServiceImpl implements DomainsCommandServiceShape {
    list(
        options: DomainListOptions
    ): ReturnType<DomainsCommandServiceShape['list']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()

            if (options.projectId !== undefined) {
                const detail = yield* client.projects.get({
                    params: { projectId: options.projectId },
                })
                return {
                    data: rowsOf(detail, null),
                    human: renderDomains(rowsOf(detail, null)),
                }
            }

            const page = yield* client.projects.list({
                query: { limit: PAGE_SIZE, offset: 0 },
            })
            const rows: DomainRow[] = []
            for (
                let index = 0;
                index < page.items.length;
                index += DETAIL_WAVE
            ) {
                const wave = page.items.slice(index, index + DETAIL_WAVE)
                const details: readonly (readonly DomainRow[])[] =
                    yield* Effect.forEach(wave, (project) =>
                        client.projects
                            .get({ params: { projectId: project.id } })
                            .pipe(
                                Effect.map((detail) =>
                                    rowsOf(detail, project.name)
                                ),
                                Effect.catch(() => Effect.succeed([]))
                            )
                    )
                for (const detailRows of details) rows.push(...detailRows)
            }
            return {
                data: rows,
                human: renderDomains(rows),
            }
        }).pipe(Effect.withSpan('cli.domains.list'))
    }

    add(
        options: DomainAddOptions
    ): ReturnType<DomainsCommandServiceShape['add']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const added = yield* client.projects.addDomain({
                params: { projectId: options.projectId },
                body: {
                    domain: options.domain,
                    verificationMethod:
                        options.verificationMethod ?? 'txt_record',
                    isPrimary: options.primary ?? false,
                },
            })
            return {
                data: added,
                human: [
                    `Added ${added.domain} (${added.id}).`,
                    `${added.method}: ${added.recordName} -> ${added.recordValue}`,
                    added.instructions,
                ].join('\n'),
            }
        }).pipe(Effect.withSpan('cli.domains.add'))
    }

    verify(
        options: DomainIdOptions
    ): ReturnType<DomainsCommandServiceShape['verify']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const result = yield* client.projects.verifyDomain({
                params: {
                    projectId: options.projectId,
                    domainId: options.domainId,
                },
            })
            return {
                data: result,
                human: result.verified
                    ? `Verified. ${result.message}`
                    : `Not verified yet. ${result.message}`,
            }
        }).pipe(Effect.withSpan('cli.domains.verify'))
    }

    remove(
        options: DomainIdOptions
    ): ReturnType<DomainsCommandServiceShape['remove']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const result = yield* client.projects.removeDomain({
                params: {
                    projectId: options.projectId,
                    domainId: options.domainId,
                },
            })
            return {
                data: result,
                human: result.message ?? `Removed domain ${options.domainId}.`,
            }
        }).pipe(Effect.withSpan('cli.domains.remove'))
    }
}

function rowsOf(
    detail: {
        readonly project: { readonly id: string; readonly name: string }
        readonly domains: readonly {
            readonly id: string
            readonly domain: string
            readonly verification: DomainRow['verification']
            readonly verificationMethod: DomainRow['verificationMethod']
            readonly primary: boolean
            readonly verifiedAt: string | null
        }[]
    },
    projectName: string | null
): readonly DomainRow[] {
    return detail.domains.map((domain) => ({
        id: domain.id,
        domain: domain.domain,
        projectId: detail.project.id,
        projectName,
        verification: domain.verification,
        verificationMethod: domain.verificationMethod,
        primary: domain.primary,
        verifiedAt: domain.verifiedAt,
    }))
}

export function renderDomains(rows: readonly DomainRow[]): string {
    if (rows.length === 0) return 'No domains.'
    return rows
        .map(
            (row) =>
                `${row.domain}  ${row.verification}  ${row.projectName ?? row.projectId}  ${row.primary ? 'primary' : ''}  ${row.id}`
        )
        .join('\n')
}

export class DomainsCommandService extends Context.Service<
    DomainsCommandService,
    DomainsCommandServiceShape
>()('cli/commands/DomainsCommandService') {
    static readonly live = DomainsCommandServiceImpl
}

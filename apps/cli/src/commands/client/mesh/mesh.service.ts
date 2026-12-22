import { chmod, mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { Context, Effect } from 'effect'

import type {
    FleetGuest,
    FleetIssuedToken,
    FleetMembership,
} from '@deployer/bff-contracts'

import { BffClient } from '../../../client/bff-client'
import { CredentialStore } from '../../../client/credential-store'
import { CliError } from '../../../runtime/output-errors/errors'

import type { CommandError } from '../../../runtime/command/effect-command'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'

export type MeshAdmissionView = {
    readonly overlay: FleetMembership['overlay']
    readonly membersError: string | null
    readonly notChecked: FleetMembership['notChecked']
}

export type MeshGuestsView = {
    readonly guests: readonly FleetGuest[]
    readonly guestEvents: FleetMembership['guestEvents']
    readonly notChecked: FleetMembership['notChecked']
    readonly generatedAt: string
}

export type MeshGuestIssueOptions = {
    readonly ttlHours?: number
    readonly scope?: readonly string[]
    readonly nodeId?: string
}

export type MeshConnectView = {
    readonly apiUrl: string
    readonly profilePath: string
    readonly address: string | null
    readonly admission: {
        readonly kind: 'node' | 'operator'
        readonly scope: readonly string[]
        readonly expiresAt: number
        readonly issuer: string
    }
}

export type MeshCommandServiceShape = {
    readonly admission: () => Effect.Effect<
        CommandResult<MeshAdmissionView>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly retryAdmission: () => Effect.Effect<
        CommandResult<MeshAdmissionView>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly listGuests: () => Effect.Effect<
        CommandResult<MeshGuestsView>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly issueGuest: (
        options: MeshGuestIssueOptions
    ) => Effect.Effect<
        CommandResult<FleetIssuedToken>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly revokeGuest: (
        nodeId: string
    ) => Effect.Effect<
        CommandResult<{ readonly ok: boolean }>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly connect: (input: {
        readonly token: string
        readonly apiUrl?: string
    }) => Effect.Effect<
        CommandResult<MeshConnectView>,
        CommandError,
        BffClient | CredentialStore
    >
}

class MeshCommandServiceImpl implements MeshCommandServiceShape {
    admission(): ReturnType<MeshCommandServiceShape['admission']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const membership = yield* client.fleet.membership({})
            const view = admissionOf(membership)
            return {
                data: view,
                human: renderAdmission(view, false),
            }
        }).pipe(Effect.withSpan('cli.mesh.admission'))
    }

    retryAdmission(): ReturnType<MeshCommandServiceShape['retryAdmission']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            yield* client.fleet.retryOverlay({})
            const membership = yield* client.fleet.membership({})
            const view = admissionOf(membership)
            return {
                data: view,
                human: renderAdmission(view, true),
            }
        }).pipe(Effect.withSpan('cli.mesh.retry-admission'))
    }

    listGuests(): ReturnType<MeshCommandServiceShape['listGuests']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const membership = yield* client.fleet.membership({})
            const view: MeshGuestsView = {
                guests: membership.guests,
                guestEvents: membership.guestEvents,
                notChecked: membership.notChecked,
                generatedAt: membership.generatedAt,
            }
            return {
                data: view,
                human: renderGuests(view),
            }
        }).pipe(Effect.withSpan('cli.mesh.guests.list'))
    }

    issueGuest(
        options: MeshGuestIssueOptions
    ): ReturnType<MeshCommandServiceShape['issueGuest']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const issued = yield* client.fleet.issueGuest({
                ...(options.ttlHours === undefined
                    ? {}
                    : { ttlHours: options.ttlHours }),
                ...(options.scope === undefined
                    ? {}
                    : { scope: [...options.scope] }),
                ...(options.nodeId === undefined
                    ? {}
                    : { nodeId: options.nodeId }),
            })
            return {
                data: issued,
                human: [
                    `Admission token (shown once): ${issued.token}`,
                    `Expires ${issued.expiresAt}`,
                    'Hand it to the guest; they run `deployer mesh connect <token>`.',
                ].join('\n'),
            }
        }).pipe(Effect.withSpan('cli.mesh.guests.issue'))
    }

    revokeGuest(
        nodeId: string
    ): ReturnType<MeshCommandServiceShape['revokeGuest']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const result = yield* client.fleet.revokeGuest({ nodeId })
            return {
                data: result,
                human: result.ok
                    ? `Revoked the guest admission for ${nodeId}.`
                    : `The platform did not confirm the revocation for ${nodeId}.`,
            }
        }).pipe(Effect.withSpan('cli.mesh.guests.revoke'))
    }

    connect(input: {
        readonly token: string
        readonly apiUrl?: string
    }): ReturnType<MeshCommandServiceShape['connect']> {
        return Effect.gen(function* () {
            const store = yield* CredentialStore
            const bff = yield* BffClient
            const connection = yield* bff.connect({
                requireCredential: false,
                ...(input.apiUrl === undefined ? {} : { apiUrl: input.apiUrl }),
            })
            const described = yield* connection.client.mesh.describe({
                token: input.token,
            })
            if (described.admission === null) {
                return yield* new CliError({
                    code: 'MESH_INVITE_INVALID',
                    exitCode: 1,
                    reason: 'This invite is not valid for that deployment.',
                    hint: 'It may have expired, been revoked or been mistyped.',
                })
            }
            if (described.admission.expiresAt <= Date.now()) {
                return yield* new CliError({
                    code: 'MESH_INVITE_EXPIRED',
                    exitCode: 1,
                    reason: 'This invite has expired.',
                    hint: 'Ask the operator for a fresh `mesh guests issue` token.',
                })
            }
            const profilePath = join(dirname(store.path), 'mesh.json')
            const view: MeshConnectView = {
                apiUrl: connection.apiUrl,
                profilePath,
                address: described.address,
                admission: described.admission,
            }
            yield* writeMeshProfile(profilePath, view)
            return {
                data: view,
                human: [
                    `Admitted: ${formatMeshAdmission(view.admission)}`,
                    view.address === null
                        ? 'No agent address in the invite; ask the operator for one.'
                        : `Agent: ${view.address}`,
                    `Wrote ${profilePath}. Start the userspace WireGuard sidecar against it (it is not started by this command).`,
                ].join('\n'),
            }
        }).pipe(Effect.withSpan('cli.mesh.connect'))
    }
}

function admissionOf(membership: FleetMembership): MeshAdmissionView {
    return {
        overlay: membership.overlay,
        membersError: membership.membersError,
        notChecked: membership.notChecked,
    }
}

function renderAdmission(view: MeshAdmissionView, retried: boolean): string {
    if (view.overlay === null) {
        return view.membersError === null
            ? 'No overlay admission to report: this node has no agent, or its agent predates the field.'
            : `No overlay admission to report: ${view.membersError}`
    }
    if (view.overlay.admitted) {
        return `${retried ? 'Retried. ' : ''}Admitted ${view.overlay.address} on salt ${String(view.overlay.salt)} after ${String(view.overlay.attempts)} attempt(s).`
    }
    return `${retried ? 'Retried. ' : ''}Not admitted: ${String(view.overlay.attempts)} salts are all held by a lower node id (kept ${view.overlay.address}). Run \`deployer mesh retry-admission\`.`
}

function renderGuests(view: MeshGuestsView): string {
    if (view.guests.length === 0) {
        const notChecked =
            view.notChecked.length === 0
                ? ''
                : ` Not checked: ${view.notChecked.join(', ')}.`
        return `No guest admissions.${notChecked}`
    }
    const lines = view.guests.map((guest) => {
        const scope =
            guest.scope.length === 0 ? '(default)' : guest.scope.join(', ')
        const expires = guest.expiresAt ?? 'never'
        return `${guest.nodeId}  ${guest.kind}  ${scope}  expires ${expires}  issuer ${guest.issuer}`
    })
    if (view.guestEvents.length > 0) {
        lines.push(`Recent events: ${String(view.guestEvents.length)}`)
    }
    return lines.join('\n')
}

function formatMeshAdmission(admission: MeshConnectView['admission']): string {
    const scope =
        admission.scope.length === 0 ? 'unscoped' : admission.scope.join(', ')
    const ms = admission.expiresAt - Date.now()
    const remaining =
        ms <= 0
            ? 'expired'
            : `${String(Math.floor(ms / 3_600_000))}h ${String(Math.floor((ms % 3_600_000) / 60_000))}m`
    return `${admission.kind} (${scope}) expires ${new Date(admission.expiresAt).toISOString()} — ${remaining} left`
}

function writeMeshProfile(
    path: string,
    view: MeshConnectView
): Effect.Effect<void, CommandError> {
    return Effect.tryPromise({
        try: async () => {
            await mkdir(dirname(path), { recursive: true, mode: 0o700 })
            await writeFile(
                path,
                `${JSON.stringify(
                    {
                        apiUrl: view.apiUrl,
                        address: view.address,
                        admission: view.admission,
                        connectedAt: new Date().toISOString(),
                    },
                    null,
                    2
                )}\n`,
                { encoding: 'utf8', mode: 0o600 }
            )
            await chmod(path, 0o600)
        },
        catch: (cause) =>
            new CliError({
                code: 'MESH_PROFILE_WRITE_FAILED',
                exitCode: 1,
                reason: `Could not write the mesh profile at ${path}.`,
                ...(cause instanceof Error ? { details: cause.message } : {}),
                cause,
            }),
    })
}

export class MeshCommandService extends Context.Service<
    MeshCommandService,
    MeshCommandServiceShape
>()('cli/commands/MeshCommandService') {
    static readonly live = MeshCommandServiceImpl
}

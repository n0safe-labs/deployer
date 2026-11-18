import '@orpc/effect/extensions/effect'

import { oc } from '@orpc/contract'
import { call } from '@orpc/server'
import { Context, Effect } from 'effect'
import { describe, expect, it } from 'vitest'
import z from 'zod/v4'

import { Actor as CoreActor, CurrentActor } from '@n0safe-labs/effect-core'

import {
    AccessPolicy,
    accessRequired,
    defineResource,
    procedure,
    ProjectScope,
    type AuthenticatedContext,
    type ScopeResolverShape,
} from '@deployer/nest-effect'

import { roleTableStore } from './access-policy'

/**
 * The stop condition for `AUTHZ_MODE=enforce`: can a project member exercise a project-scoped capability?
 *
 * `roleTableStore()` is the capability source the gate uses. It answers from the ROLES table for the platform scope
 * and, deliberately, from nothing for project scope (`SEC-059`): project membership lives in
 * `project_collaborators`, owned by the project service. A project requirement's lineage is `[project, platform]`, so
 * the only grant it can collect today is the caller's PLATFORM role. A project owner's platform role is the account
 * default (`user`, no bundles) — so under `enforce` the decision is a denial, and the project tier's 40 declared
 * requirements refuse every member who is not a platform superAdmin.
 *
 * These tests state that as a fact, through the real middleware, so nobody ships `enforce` without the membership
 * resolution landing first.
 */
const Project = defineResource('project', { scope: 'project', idKey: 'id' })

/** A project owner: the project role is in the owner/collaborator row, the platform account is the default (`user`). */
const owner = 'u-owner'

const resolvedProject: ScopeResolverShape = {
    kind: 'project',
    lineage: (id) => Effect.succeed([{ kind: 'project', id }]),
    facts: () => Effect.succeed({}),
}

type Ctx = AuthenticatedContext & {
    readonly 'effect/context'?: Context.Context<never>
}

const contract = oc.input(z.object({ id: z.string() }))

const readProject = () =>
    procedure<typeof contract, Ctx>(contract)
        .use(accessRequired(Project.can('read')))
        .effect(function* ({ context }) {
            yield* Effect.void
            const entry = context.access.project
            return { allowed: entry.allowed, via: entry.via }
        })

/** The request context `requireAuth()` would leave: an actor, the policy under test, and the project's own resolver. */
const contextFor = (mode: 'shadow' | 'enforce'): Ctx => ({
    auth: { isLoggedIn: true, user: { id: owner } },
    'effect/context': Context.make(AccessPolicy, {
        store: roleTableStore(),
        mode,
    }).pipe(
        Context.add(CurrentActor, CoreActor.user(owner, 'user')),
        Context.add(ProjectScope, resolvedProject)
    ),
})

const run = (mode: 'shadow' | 'enforce') =>
    call(readProject(), { id: 'p1' }, { context: contextFor(mode) })

describe('project scope resolution (the enforce blocker)', () => {
    it('the role table answers NOTHING for a project scope', async () => {
        await expect(
            roleTableStore().capabilities(
                { id: owner, role: 'user' },
                { kind: 'project', id: 'p1' }
            )
        ).resolves.toEqual({ permissions: [], sources: [] })
    })

    it('enforce DENIES a project owner, because there is no project grant to read', async () => {
        await expect(run('enforce')).rejects.toMatchObject({
            code: 'FORBIDDEN',
        })
    })

    it('shadow does not lock the same member out: it reports the would-deny instead', async () => {
        // A denial, not a pass — but no refusal. That is why `shadow` is the only safe default until project
        // membership resolves in the decision path: `enforce` here refuses every non-superAdmin project member.
        await expect(run('shadow')).resolves.toEqual({
            allowed: false,
            via: 'permission',
        })
    })
})

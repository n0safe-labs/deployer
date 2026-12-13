import { describe, expect, it } from 'vitest'

import { PERMISSIONS, capabilitiesOfRole } from '@deployer/auth/authz'
import {
    accessOfProcedure,
    auditController,
    authorizationMatrix,
    controllerDeclarations,
    matrixViolations,
} from '@deployer/nest-effect'

import { UserController } from '@identity/modules/user/controllers/user.controller'

import { RoleController } from './controllers/role.controller'

/**
 * The C01 access matrix (`SEC-038`, `SEC-065`).
 *
 * Every new route is mounted through `@Implement` + `requireAuth()` + `accessRequired`.
 * The matrix runs the REAL decision over the REAL catalog: a baseline role (`viewer`,
 * `user`) must not reach a mutating route, and a new declaration cannot appear without
 * a row. The negative fixture proves the audit sees an access-less procedure instead
 * of passing everything.
 */
const roleDeclarations = controllerDeclarations(new RoleController(), 'role')
const userDeclarations = controllerDeclarations(new UserController(), 'user')
const declared = [...roleDeclarations, ...userDeclarations]

describe('role access matrix', () => {
    it('mounts the C01 routes with an access declaration', () => {
        const paths = roleDeclarations.map((declaration) => declaration.path)

        expect(paths).toEqual(
            expect.arrayContaining([
                'role.templates',
                'role.templateDiff',
                'role.explain',
                'role.simulate',
                'role.decisions',
                'role.assign',
            ])
        )
        for (const path of [
            'role.templates',
            'role.templateDiff',
            'role.explain',
            'role.simulate',
            'role.decisions',
        ]) {
            const descriptor = roleDeclarations.find(
                (declaration) => declaration.path === path
            )?.descriptor
            expect(descriptor?.kind).toBe('required')
            expect(
                descriptor?.kind === 'required'
                    ? descriptor.requirements.map(
                          (requirement) => requirement.permission
                      )
                    : []
            ).toEqual(['role:read'])
        }
    })

    it('keeps the assignment route on role:assign', () => {
        const descriptor = roleDeclarations.find(
            (declaration) => declaration.path === 'role.assign'
        )?.descriptor

        expect(descriptor?.kind).toBe('required')
        expect(
            descriptor?.kind === 'required'
                ? descriptor.requirements.map(
                      (requirement) => requirement.permission
                  )
                : []
        ).toEqual(['role:assign'])
    })

    it('has no matrix violation: viewer and user reach no mutating route', () => {
        const rows = authorizationMatrix(declared)

        expect(rows.length).toBeGreaterThan(10)
        expect(matrixViolations(rows)).toEqual([])
    })

    it('marks the assignment row and refuses a baseline role', () => {
        const row = authorizationMatrix(declared).find(
            (entry) => entry.path === 'role.assign'
        )

        expect(row?.permissions).toEqual(['role:assign'])
        expect(row?.reachableBy).toEqual([])
    })

    it('viewer and user hold no mutating capability by construction', () => {
        expect(
            capabilitiesOfRole('viewer').filter(
                (permission) => PERMISSIONS[permission].risk !== 'read'
            )
        ).toEqual([])
        expect(capabilitiesOfRole('user')).toEqual([])
    })

    it('flags a procedure without access middleware instead of passing everything', () => {
        class UndeclaredController {
            ping() {
                return {
                    '~orpc': {
                        handler: () => undefined,
                        orderedMiddlewares: [],
                    },
                }
            }
        }

        const audit = auditController(new UndeclaredController(), 'fixture')
        expect(audit.undeclared).toEqual(['fixture.ping'])
        expect(audit.declared).toEqual([])
        expect(
            accessOfProcedure(new UndeclaredController().ping())
        ).toBeUndefined()
    })
})

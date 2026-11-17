import { describe, expect, it } from 'vitest'

import { accessOf } from '@deployer/auth/authz/meta'

import { projectServiceContract } from '../index'

// A contract procedure carries its definition under `~orpc`, with an `errorMap`; a router does not.
const isProcedure = (node: unknown): boolean =>
    typeof node === 'object' &&
    node !== null &&
    'errorMap' in ((node as { '~orpc'?: object })['~orpc'] ?? {})

/** Every procedure of the router, by dotted path. A router is any node that is not itself a procedure. */
function procedures(node: unknown, path: string[] = []): [string, unknown][] {
    if (isProcedure(node)) return [[path.join('.'), node]]
    if (node === null || typeof node !== 'object') return []
    return Object.entries(node).flatMap(([key, child]) =>
        procedures(child, [...path, key])
    )
}

const all = procedures(projectServiceContract)

describe('project contracts carry no access declarations (AUTHZ-012)', () => {
    it('walks the router and finds the procedures', () => {
        expect(all.length).toBeGreaterThanOrEqual(60)
    })

    it('declares access nowhere: every requirement lives in a controller', () => {
        expect(
            all
                .filter(([, procedure]) => accessOf(procedure) !== undefined)
                .map(([path]) => path)
        ).toEqual([])
    })
})

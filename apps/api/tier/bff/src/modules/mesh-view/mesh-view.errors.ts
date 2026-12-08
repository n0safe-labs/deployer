import { domainError } from '@n0safe-labs/effect-core'

/**
 * The mesh agent answered "not available", or did not answer at all.
 *
 * This is NOT an empty swarm: a screen that drew zero peers from it would claim the mesh is
 * empty when the fact is that nobody could be asked. The failure is typed (`dependency_missing`,
 * 424) so the screen can say which dependency is missing instead of showing a success.
 */
export class MeshViewUnavailable extends domainError(
    'MeshViewUnavailable',
    'dependency_missing'
)<{ readonly detail: string }>() {
    override publicMessage() {
        return 'The mesh agent did not answer, so the mesh cannot be shown.'
    }
}

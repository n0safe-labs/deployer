import { domainError } from '@n0safe-labs/effect-core'

/**
 * The id named a project the caller cannot read (it does not exist, or the
 * project service hides it from them). `not_found`: the screen answers 404
 * instead of drawing an empty project.
 */
export class ProjectNotFoundError extends domainError(
    'ProjectNotFoundError',
    'not_found'
)<{ readonly projectId: string }>() {
    override publicMessage() {
        return 'That project does not exist, or you cannot see it.'
    }
}

/**
 * The id named a service that is missing, or that belongs to another project.
 * Both read as "not here": the path says which project to look in.
 */
export class ProjectServiceNotFoundError extends domainError(
    'ProjectServiceNotFoundError',
    'not_found'
)<{ readonly projectId: string; readonly serviceId: string }>() {
    override publicMessage() {
        return 'That service is not part of this project.'
    }
}

/** The create form asked for a source without the field that source needs. */
export class ProjectServiceSourceError extends domainError(
    'ProjectServiceSourceError',
    'validation'
)<{ readonly source: 'git' | 'image' }>() {
    override publicMessage() {
        return 'Enter the repository URL (git) or the container image (image) to deploy from.'
    }
}

/**
 * The service Variables tab named an environment-wide row. Editing it there
 * would change every sibling service; a service override is a new, scoped row.
 */
export class ProjectVariableScopeError extends domainError(
    'ProjectVariableScopeError',
    'validation'
)<{ readonly variableId: string }>() {
    override publicMessage() {
        return 'That variable belongs to the whole environment. Add a service override instead of editing it here.'
    }
}

/** The upload is bounded at the edge before the owner ever sees it (FEAT-089). */
export class ProjectTransferOversizeError extends domainError(
    'ProjectTransferOversizeError',
    'validation'
)<{ readonly bytes: number; readonly limit: number }>() {
    override publicMessage() {
        return `The document is ${String(this.bytes)} bytes; the import limit is ${String(this.limit)}.`
    }
}

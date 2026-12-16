import { domainError } from '@n0safe-labs/effect-core'

/**
 * The saved-view errors.
 *
 * Most answers are deliberately indistinguishable from absence:
 * `SavedViewNotFoundError` covers a missing id, another person's user view, a
 * project the caller can no longer read and an organization view outside the
 * active tenant or without membership, and `SavedViewProjectNotFoundError`
 * covers a missing or unreadable project. A view list is a discovery surface;
 * neither answer may become an oracle for whose views or projects exist.
 * Creating an organization view without membership is a typed forbidden
 * answer because the active tenant is known to the caller.
 */

/** No view with this id answers to this caller. */
export class SavedViewNotFoundError extends domainError(
    'SavedViewNotFoundError',
    'not_found'
)<{ readonly id: string }>() {
    override publicMessage() {
        return 'That saved view does not exist. Reload the list and try again.'
    }
}

/** The project named by a project-scope write is not one the caller can read. */
export class SavedViewProjectNotFoundError extends domainError(
    'SavedViewProjectNotFoundError',
    'not_found'
)<{ readonly projectId: string | null }>() {
    override publicMessage() {
        return 'That project is not one you can read.'
    }
}

/** The caller is not a member of the active tenant an organization view needs. */
export class SavedViewOrganizationForbiddenError extends domainError(
    'SavedViewOrganizationForbiddenError',
    'forbidden'
)<{ readonly organizationId: string }>() {
    override publicMessage() {
        return 'You are not a member of the active organization.'
    }
}

/**
 * A rename would put two views under one name in one uniqueness scope.
 *
 * `conflict` (409): the name is well formed but taken. The POST create path
 * never answers this — it upserts — so only a rename can collide.
 */
export class SavedViewNameTakenError extends domainError(
    'SavedViewNameTakenError',
    'conflict'
)<{ readonly name: string; readonly screen: string }>() {
    override publicMessage() {
        return `A view named “${this.name}” already exists for this screen.`
    }
}

/** A write broke a rule the contract could not express (bad name, incoherent scope). */
export class SavedViewInvalidError extends domainError(
    'SavedViewInvalidError',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}

/** No recent with this id belongs to the caller. */
export class RecentResourceNotFoundError extends domainError(
    'RecentResourceNotFoundError',
    'not_found'
)<{ readonly id: string }>() {
    override publicMessage() {
        return 'That recent resource does not exist.'
    }
}

/** No favourite with this id belongs to the caller. */
export class FavouriteResourceNotFoundError extends domainError(
    'FavouriteResourceNotFoundError',
    'not_found'
)<{ readonly id: string }>() {
    override publicMessage() {
        return 'That favourite resource does not exist.'
    }
}

/** A shortcut write carried an out-of-bounds kind, id, name or path. */
export class ResourceShortcutInvalidError extends domainError(
    'ResourceShortcutInvalidError',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}

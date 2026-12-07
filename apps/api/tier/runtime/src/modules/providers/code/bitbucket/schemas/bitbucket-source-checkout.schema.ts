/**
 * The Bitbucket arm of `DeploymentSourceCheckoutContext`.
 *
 * The schema is owned by `@deployer/contracts-entities` (one SSOT for every
 * provider arm); this module re-exports it so the provider keeps its local
 * import path.
 */
export {
    bitbucketSourceCheckoutContextSchema,
    type BitbucketSourceCheckoutContext,
} from '@deployer/contracts-entities'

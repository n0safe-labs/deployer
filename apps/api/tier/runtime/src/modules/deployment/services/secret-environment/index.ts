/**
 * Directory entry point for deploy-time secret resolution.
 *
 * `deployment.service.ts` imports this module by directory
 * (`./secret-environment`), which only resolves with an index. The missing
 * index made the deployment service and its specs fail with
 * `Cannot find module` before anything ran. The E07 registry resolver lives in
 * its own file (`secret-reference-resolution`) and is imported explicitly; this
 * index only restores the pre-existing directory import.
 */
export * from './secret-environment'

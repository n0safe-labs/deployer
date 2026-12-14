/**
 * Directory entry point for the environment-secret policy.
 *
 * Several pre-existing importers (config-repo's revision repository, the
 * manifest diff) address this module by its DIRECTORY
 * (`@/modules/service/services/env-secrets`), which only resolves when the
 * directory has an index. The missing index made every spec that loads one of
 * those importers fail with `Cannot find package` before a single test ran
 * (E07: config-repo restore-preview spec). Re-exporting the one implementation
 * keeps a single copy of the policy.
 */
export * from './env-secrets'

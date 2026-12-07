import { defineResource } from '@deployer/nest-effect'

/**
 * The embedded registry's access vocabulary.
 *
 * `registry` is a platform resource in the permission catalogue: `platform-read` grants `read` to
 * every platform role, and `platform-operate` grants `write` to admins/operators. A registry
 * carries credentials and schedules a platform service, so the controller additionally requires an
 * operator platform role on every procedure (the same gate fleet's credential surface uses).
 */
export const Registry = defineResource('registry', { scope: 'platform' })

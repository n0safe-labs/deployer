import { defineResource } from '@deployer/nest-effect'

/**
 * The project service's access vocabulary.
 *
 * Each resource states the scope its permissions are checked in once, where the entity lives, so a controller names the
 * thing and the action and never repeats a role list or a scope kind. `service:create` is the one action checked on the
 * parent: the caller names a `projectId`, and the grant is held on that project (`AUTHZ-017`).
 */
export const Project = defineResource('project', { scope: 'project' })
export const Member = defineResource('member', { scope: 'project' })
export const EnvVar = defineResource('env.var', { scope: 'project' })
export const Template = defineResource('template', { scope: 'project' })
export const ProjectDomain = defineResource('domain', { scope: 'project' })
export const Settings = defineResource('settings', { scope: 'platform' })

export const Service = defineResource('service', {
    scope: 'service',
    actionScopes: { create: 'project' },
})
export const ServiceDomain = defineResource('domain', { scope: 'service' })
export const DnsRecord = defineResource('dns.record', { scope: 'service' })

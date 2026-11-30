import type { KeyDef, SectionId } from './types'

/**
 * The settings a group or a service can carry. Adding one is one entry here: the editor, the
 * resolver and the provenance display read this list.
 */

export const SECTIONS: readonly { id: SectionId; label: string; hint: string }[] = [
    { id: 'environments', label: 'Environments', hint: 'Which environments exist below, their kind and promotion order.' },
    { id: 'domains', label: 'Domains', hint: 'The zone a group owns and how services below are named.' },
    { id: 'providers', label: 'Providers', hint: 'Git hosts, registries, DNS and secret managers visible to everything below.' },
    { id: 'source', label: 'Source defaults', hint: 'Provider, trigger and builder a new service starts with.' },
    { id: 'runner', label: 'Runner defaults', hint: 'Engine, health, restart and security.' },
    { id: 'network', label: 'Network', hint: 'Whether the group is a boundary, its stance, mutual TLS and egress.' },
    { id: 'routing', label: 'Routing and edge', hint: 'Balancer defaults and middlewares.' },
    { id: 'variables', label: 'Variables and secrets', hint: 'Variables that merge down the tree.' },
    { id: 'placement', label: 'Placement', hint: 'Regions, clusters and node pools.' },
    { id: 'releases', label: 'Releases', hint: 'Rollout strategy, approvals, freeze windows and previews.' },
    { id: 'previews', label: 'Previews', hint: 'Temporary copies of a service for one change. Not environments: they borrow one.' },
    { id: 'access', label: 'Access', hint: 'Roles, limited by environment kind.' },
    { id: 'operations', label: 'Operations', hint: 'Alerts, objectives, backups and budgets.' },
    { id: 'ownership', label: 'Ownership', hint: 'Owner team and tier.' },
]

export const KEYS: readonly KeyDef[] = [
    { key: 'domains.domain', section: 'domains', label: 'Domain', hint: 'The domain this group owns. Services below get a host name under it.', type: 'string', mode: 'override' },
    { key: 'domains.dnsProvider', section: 'domains', label: 'DNS provider', hint: 'Where records for the domain are written.', type: 'string', mode: 'override' },
    { key: 'domains.issuer', section: 'domains', label: 'Certificate issuer', hint: 'Who signs certificates for names under the domain.', type: 'choice', mode: 'override', options: ['automatic', 'private-ca', 'bring-your-own'] },
    { key: 'providers.allow.dns', section: 'providers', label: 'DNS providers allowed below', hint: 'Restricts which DNS providers groups and services below may choose.', type: 'list', mode: 'override' },
    { key: 'providers.allow.registry', section: 'providers', label: 'Registries allowed below', hint: 'Restricts which container registries groups and services below may choose.', type: 'list', mode: 'override' },
    { key: 'providers.allow.git', section: 'providers', label: 'Git hosts allowed below', hint: 'Restricts which git hosts groups and services below may read code from.', type: 'list', mode: 'override' },
    { key: 'providers.allow.secrets', section: 'providers', label: 'Secret managers allowed below', hint: 'Restricts which secret managers groups and services below may use.', type: 'list', mode: 'override' },
    { key: 'providers.allow.notification', section: 'providers', label: 'Alert channels allowed below', hint: 'Restricts which alert channels groups and services below may send to.', type: 'list', mode: 'override' },
    { key: 'providers.gitHost', section: 'providers', label: 'Git host', hint: 'The connected account new services read code from.', type: 'string', mode: 'default' },
    { key: 'providers.registry', section: 'providers', label: 'Registry', hint: 'The registry new services pull images from.', type: 'string', mode: 'default' },
    { key: 'providers.secretManager', section: 'providers', label: 'Secret manager', hint: 'Where variables may refer to secrets.', type: 'string', mode: 'default' },
    { key: 'source.trigger', section: 'source', label: 'Release trigger', hint: 'What starts a release.', type: 'choice', mode: 'default', options: ['push', 'tag', 'new-image', 'upstream', 'manual'] },
    { key: 'source.builder', section: 'source', label: 'Builder', hint: 'What turns code into an image.', type: 'choice', mode: 'default', options: ['auto', 'dockerfile', 'nixpacks', 'railpack', 'buildpacks', 'static'] },
    { key: 'runner.engine', section: 'runner', label: 'Engine', hint: 'Where runners execute.', type: 'choice', mode: 'default', options: ['auto', 'docker', 'swarm'] },
    { key: 'runner.restart', section: 'runner', label: 'Restart policy', hint: 'What happens when a process exits.', type: 'choice', mode: 'default', options: ['on-failure', 'always', 'never'] },
    { key: 'runner.nonRoot', section: 'runner', label: 'Refuse to run as root', hint: 'Fails the start when the image would run as user 0.', type: 'boolean', mode: 'default', strictWhen: true },
    { key: 'runner.readOnlyRoot', section: 'runner', label: 'Read-only root filesystem', hint: 'Only volumes and temporary folders are writable.', type: 'boolean', mode: 'default', strictWhen: true },
    { key: 'network.boundary', section: 'network', label: 'Is a boundary', hint: 'Inside it services reach each other by exposure; across it nothing passes unless allowed.', type: 'boolean', mode: 'override' },
    { key: 'network.stance', section: 'network', label: 'Default stance', hint: 'What happens to traffic nothing else decided.', type: 'choice', mode: 'default', options: ['allow-inside', 'deny-all'], },
    { key: 'network.mutualTls', section: 'network', label: 'Mutual TLS', hint: 'Each side of a call proves who it is.', type: 'boolean', mode: 'default', strictWhen: true },
    { key: 'network.range', section: 'network', label: 'Range', hint: 'The private address range of the boundary network, such as 10.20.0.0/16.', type: 'string', mode: 'default' },
    { key: 'network.dnsSuffix', section: 'network', label: 'DNS suffix', hint: 'What names inside the boundary end with.', type: 'string', mode: 'default' },
    { key: 'network.egress', section: 'network', label: 'Egress', hint: 'How traffic leaves the boundary: platform addresses, named static addresses, or none.', type: 'choice', mode: 'default', options: ['platform', 'static', 'none'] },
    { key: 'routing.middlewares', section: 'routing', label: 'Middlewares', hint: 'Applied to every route below, in order.', type: 'list', mode: 'merge' },
    { key: 'variables.vars', section: 'variables', label: 'Variables', hint: 'Names and values every service below receives.', type: 'map', mode: 'merge' },
    { key: 'placement.regions', section: 'placement', label: 'Regions', hint: 'Where copies may run.', type: 'list', mode: 'merge' },
    { key: 'releases.rollout', section: 'releases', label: 'Rollout strategy', hint: 'How a new version replaces the old.', type: 'choice', mode: 'default', options: ['rolling', 'recreate', 'blue-green', 'canary'] },
    { key: 'releases.approvals', section: 'releases', label: 'Releases need approval', hint: 'A person must approve a release before it goes live.', type: 'boolean', mode: 'default', strictWhen: true },
    { key: 'previews.enabled', section: 'previews', label: 'Previews allowed', hint: 'Whether a service below may get a preview for a change.', type: 'boolean', mode: 'default' },
    { key: 'previews.baseline', section: 'previews', label: 'Borrows from', hint: 'The environment a preview is cut from, and the rest of the system it talks to by default. Automatic picks a non-production one, or production in safe mode.', type: 'string', mode: 'default' },
    { key: 'previews.ttl', section: 'previews', label: 'Lives for', hint: 'How long a preview stays after its last update.', type: 'choice', mode: 'default', options: ['6h', '24h', '3d', '7d', 'merged'] },
    { key: 'previews.urlPattern', section: 'previews', label: 'Address pattern', hint: 'Where a preview is reachable. Use {number}, {service}, {branch} and {domain}.', type: 'string', mode: 'default' },
    { key: 'previews.maxConcurrent', section: 'previews', label: 'At most at once', hint: 'The most previews a service may run at the same time.', type: 'number', mode: 'default' },
    { key: 'previews.protection', section: 'previews', label: 'Who can open a preview', hint: 'Nobody extra, people who sign in, or people with a link token.', type: 'choice', mode: 'default', options: ['none', 'sign-in', 'token'] },
    { key: 'previews.approval', section: 'previews', label: 'A person approves first', hint: 'A preview waits for approval before it starts.', type: 'boolean', mode: 'default', strictWhen: true },
    { key: 'previews.dependencies', section: 'previews', label: 'Reach into shared systems', hint: 'What a preview may do to databases and queues it shares with its borrowed environment.', type: 'choice', mode: 'default', options: ['read-only', 'namespaced', 'read-write'] },
    { key: 'previews.secrets', section: 'previews', label: 'Secrets', hint: 'Preview-only secrets, the borrowed environment\'s, or none.', type: 'choice', mode: 'default', options: ['preview-scoped', 'inherit-baseline', 'none'] },
    { key: 'access.roles', section: 'access', label: 'Roles', hint: 'Who may do what, as name to role.', type: 'map', mode: 'merge' },
    { key: 'operations.backups', section: 'operations', label: 'Backups', hint: 'How often data components are backed up.', type: 'choice', mode: 'default', options: ['off', 'weekly', 'daily', 'hourly'] },
    { key: 'operations.alertChannel', section: 'operations', label: 'Alert channel', hint: 'Where alerts for services below go.', type: 'string', mode: 'default' },
    { key: 'ownership.owner', section: 'ownership', label: 'Owner', hint: 'The team or person to ask.', type: 'string', mode: 'default' },
    { key: 'ownership.tier', section: 'ownership', label: 'Tier', hint: 'How much a service matters.', type: 'choice', mode: 'default', options: ['critical', 'standard', 'best-effort'] },
]

export function keyDef(key: string): KeyDef | undefined {
    return KEYS.find((entry) => entry.key === key)
}

export function keysOf(section: SectionId): KeyDef[] {
    return KEYS.filter((entry) => entry.section === section)
}

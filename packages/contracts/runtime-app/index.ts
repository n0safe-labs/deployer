// Public surface of `@deployer/runtime-app-contracts`.
//
// The app-facing runtime contract: identity, discovery and the procedures the
// node agent serves on the runtime socket. Internal contract packages are never
// composed into this surface.
export * from './modules/access-log'
export * from './modules/collectors'
export * from './modules/config'
export * from './modules/databases'
export * from './modules/discovery'
export * from './modules/domain'
export * from './modules/events'
export * from './modules/flags'
export * from './modules/health'
export * from './modules/jobs'
export * from './modules/logs'
export * from './modules/meta'
export * from './modules/metrics'
export * from './modules/peer'
export * from './modules/processes'
export * from './modules/schedules'
export * from './modules/secrets'
export * from './modules/storage'
export * from './modules/usage'
export * from './modules/volume-backups'
export * from './modules/platform-secret-bindings'
export * from './modules/volume-snapshots'
export * from './modules/cdn'
export * from './modules/gateway'
export * from './modules/network'
export * from './modules/sidecars'
export * from './modules/webhooks'

// Deliberately no combined root router: the SDK and the node agent compose
// what they serve — oc.router({ meta: runtimeMetaContract, discovery: runtimeDiscoveryContract }).

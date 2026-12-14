// Public surface of `@deployer/runtime-app-contracts`.
//
// The app-facing runtime contract: identity, discovery and the procedures the
// node agent serves on the runtime socket. Internal contract packages are never
// composed into this surface.
export * from './modules/discovery'
export * from './modules/logs'
export * from './modules/meta'

// Deliberately no combined root router: the SDK and the node agent compose
// what they serve — oc.router({ meta: runtimeMetaContract, discovery: runtimeDiscoveryContract }).

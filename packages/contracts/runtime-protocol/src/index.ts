// Vitest's workspace source alias points `@deployer/runtime-protocol` at this
// directory (it aliases every workspace package that has a `src/`), so this
// entry re-exports the package root declared in `index.ts`.
export * from '../index'

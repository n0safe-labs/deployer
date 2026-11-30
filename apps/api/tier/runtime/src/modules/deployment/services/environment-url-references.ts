/**
 * Builtins live in the contracts package so the console's picker and the deploy-time
 * resolver read the same catalogue. This module is the runtime's import path.
 */
export {
    availableBuiltinVariables,
    BUILTIN_VARIABLE_CATEGORY_LABEL,
    BUILTIN_VARIABLES,
    hasBuiltinVariable,
    resolveBuiltinVariables,
    UnresolvedBuiltinVariable,
    type BuiltinContext,
    type BuiltinFacts,
    type BuiltinSelf,
    type BuiltinSibling,
    type BuiltinSource,
    type BuiltinVariableDef,
} from '@deployer/contracts-entities/entities/configuration/deployer-variables'

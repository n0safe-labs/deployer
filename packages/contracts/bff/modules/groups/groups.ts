/**
 * Groups are the project service's `group` namespace, composed into the BFF's public router.
 * The shapes are the service's, so the screen cannot drift from what the service stores.
 */
export {
    groupContract as groupsContract,
    groupApplyContract,
    groupApplySchema,
    groupBindingSchema,
    groupExposureSchema,
    groupNetworkPolicySchema,
    groupPortSchema,
    groupDomainSchema,
    groupDomainsSchema,
    groupDomainsContract,
    groupBlueprintSchema,
    groupEnvironmentSchema,
    groupNodeSchema,
    groupServiceEnvironmentSchema,
    groupServiceSchema,
    groupSettingValueSchema,
    groupSettingSchema,
    groupTreeSchema,
    settingsSchemaSchema,
} from '@deployer/project-contracts'

export type {
    SettingsSchemaView,
    GroupApplyView,
    GroupBindingView,
    GroupNetworkPolicyView,
    GroupPortView,
    GroupDomainsView,
    GroupBlueprintView,
    GroupEnvironmentView,
    GroupNodeView,
    GroupServiceEnvironmentView,
    GroupServiceView,
    GroupSettingView,
    GroupTreeView,
} from '@deployer/project-contracts'

import { createModuleContext } from '@deployer/nest-effect'

import {
    DeployAliasCommand,
    ExecAliasCommand,
    RollbackAliasCommand,
} from './aliases.command'
import {
    ConfigCommand,
    ConfigDiffCommand,
    ConfigExportCommand,
    ConfigGetCommand,
    ConfigSetCommand,
} from './config.command'
import { ContainersCommand, ContainersExecCommand } from './containers.command'
import {
    DeployConfigApplyCommand,
    DeployConfigPlanCommand,
} from './deploy-config.command'
import {
    DeploymentsCommand,
    DeploymentsCreateCommand,
    DeploymentsListCommand,
    DeploymentsLogsCommand,
    DeploymentsRollbackCommand,
} from './deployments.command'
import {
    EnvCommand,
    EnvListCommand,
    EnvSetCommand,
    EnvUnsetCommand,
} from './env.command'
import { EventsCommand } from './events.command'
import { LoginCommand } from './login.command'
import { LogoutCommand } from './logout.command'
import {
    MeshAdmissionCommand,
    MeshAdmissionsCommand,
    MeshAdmissionsIssueCommand,
    MeshAdmissionsListCommand,
    MeshAdmissionsRevokeCommand,
    MeshCommand,
    MeshConnectCommand,
    MeshGuestsCommand,
    MeshGuestsIssueCommand,
    MeshGuestsListCommand,
    MeshGuestsRevokeCommand,
    MeshRetryAdmissionCommand,
} from './mesh.command'
import { HealthCommand, NodesCommand, UsersCommand } from './ops.commands'
import {
    PlatformLogsCommand,
    PlatformRestartCommand,
} from './platform.commands'
import {
    ProjectsCommand,
    ProjectsListCommand,
    ProjectsLogsCommand,
    ProjectsShowCommand,
} from './projects.command'
import {
    ServicesCommand,
    ServicesListCommand,
    ServicesRedeployCommand,
} from './services.command'
import { WhoamiCommand } from './whoami.command'

/** Nest discovery surface: command classes only. */
export class ClientCommandsModule extends createModuleContext({
    providers: [
        LoginCommand,
        LogoutCommand,
        WhoamiCommand,
        HealthCommand,
        NodesCommand,
        UsersCommand,
        ProjectsCommand,
        ProjectsListCommand,
        ProjectsShowCommand,
        ProjectsLogsCommand,
        DeployConfigPlanCommand,
        DeployConfigApplyCommand,
        ServicesCommand,
        ServicesListCommand,
        ServicesRedeployCommand,
        DeploymentsCommand,
        DeploymentsListCommand,
        DeploymentsLogsCommand,
        DeploymentsCreateCommand,
        DeploymentsRollbackCommand,
        ConfigCommand,
        ConfigGetCommand,
        ConfigSetCommand,
        ConfigExportCommand,
        ConfigDiffCommand,
        EventsCommand,
        ContainersCommand,
        ContainersExecCommand,
        EnvCommand,
        EnvListCommand,
        EnvSetCommand,
        EnvUnsetCommand,
        PlatformLogsCommand,
        PlatformRestartCommand,
        MeshCommand,
        MeshAdmissionCommand,
        MeshRetryAdmissionCommand,
        MeshGuestsCommand,
        MeshGuestsListCommand,
        MeshGuestsIssueCommand,
        MeshGuestsRevokeCommand,
        MeshConnectCommand,
        MeshAdmissionsCommand,
        MeshAdmissionsListCommand,
        MeshAdmissionsIssueCommand,
        MeshAdmissionsRevokeCommand,
        DeployAliasCommand,
        RollbackAliasCommand,
        ExecAliasCommand,
    ],
}) {}

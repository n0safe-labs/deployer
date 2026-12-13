import { createModuleContext } from '@deployer/nest-effect'

import { LocalBackupCommand } from './backup.command'
import { DoctorCommand } from './doctor.command'
import { LocalDrillCommand } from './drill.command'
import { LocalRestoreCommand } from './restore.command'
import { StartCommand } from './start.command'
import { StatusCommand } from './status.command'
import { StopCommand } from './stop.command'
import { UpgradeCommand } from './upgrade.command'
import { VersionCommand } from './version.command'

/** Nest discovery surface: command classes only. */
export class LocalCommandsModule extends createModuleContext({
    providers: [
        StatusCommand,
        VersionCommand,
        DoctorCommand,
        StartCommand,
        StopCommand,
        UpgradeCommand,
        LocalBackupCommand,
        LocalRestoreCommand,
        LocalDrillCommand,
    ],
}) {}

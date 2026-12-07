import { createModuleContext } from '@deployer/nest-effect'

import { RelaySessionModule } from '../session/relay-session.module'

import { SessionReaperService } from './session-reaper.service'

/** The leased sweeper for expired sessions and terminal tombstones. */
export class RelayOpsModule extends createModuleContext({
    imports: [RelaySessionModule],
    providers: [SessionReaperService],
}) {}

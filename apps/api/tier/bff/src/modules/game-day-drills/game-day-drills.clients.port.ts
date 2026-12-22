import { Context } from 'effect'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The one member of the shared service-client registry the game-day-drills
 * screen module uses. Bound to `ServiceClientRegistry` with `useExisting` in
 * the module, exactly like `FleetClientsPort`.
 */
export class GameDayDrillsClientsPort extends Context.Service<
    GameDayDrillsClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/GameDayDrillsClientsPort') {}

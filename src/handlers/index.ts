/**
 * The handler table: one entry per method the manifest declares, by the method's name.
 *
 * A handler says what one method looks like and does the work; `register` adds the account selector, the doors, the
 * permission assertions and the answer checks. The provider is the only layer that talks to GitHub.
 */
import type { HandlerTable } from "@we-the-rebel-alliance/plugin-contract/register"
import { actionHandlers } from "../actions.ts"
import { accountsListHandler } from "./accounts-list.ts"
import { accountsAddHandler, accountsRemoveHandler } from "./accounts-manage.ts"
import { apiHandler } from "./api.ts"
import { eventsListHandler } from "./events-list.ts"
import { issuesHandler } from "./issues.ts"
import { releasesHandler } from "./releases.ts"
import { reposHandler } from "./repos.ts"
import { runsHandler } from "./runs.ts"
import { workflowsHandler } from "./workflows.ts"
import { notificationsHandler } from "./notifications.ts"
import { probeHandler } from "./probe.ts"
import { statusHandler } from "./status.ts"
import type { HandlerRuntime } from "./shared.ts"

export type { HandlerRuntime } from "./shared.ts"

/** Every method's handler. The pass-through `mcp:<tool>` methods belong to the vendor's server and have none; the plugin's own action methods are built from the manifest. */
export function handlersFor(runtime: HandlerRuntime): HandlerTable {
  return {
    status: statusHandler(runtime),
    accounts_list: accountsListHandler(runtime),
    accounts_add: accountsAddHandler(runtime),
    accounts_remove: accountsRemoveHandler(runtime),
    probe: probeHandler(runtime),
    events_list: eventsListHandler(runtime),
    issues: issuesHandler(runtime),
    releases: releasesHandler(runtime),
    runs: runsHandler(runtime),
    workflows: workflowsHandler(runtime),
    repos: reposHandler(runtime),
    notifications: notificationsHandler(runtime),
    api: apiHandler(runtime),
    ...actionHandlers(runtime),
  }
}

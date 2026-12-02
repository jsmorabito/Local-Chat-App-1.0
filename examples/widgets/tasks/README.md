# Tasks

Not a Dashboard widget so much as the connector list for the **Tasks** mode of the floating window.
That view reads your open issues and can add one or mark one done, through the connectors listed in
`widget.json` and the tools you allow in Settings › Connectors › Widgets.

| Connector | Tools                                                                           |
| --------- | ------------------------------------------------------------------------------- |
| Task App  | `list_issues`, `create_issue`, `update_issue`                                   |
| Linear    | `list_issues`, `list_teams`, `save_issue` (a new issue goes in your first team) |

Copy this folder to `widgets/tasks/` in the app's config folder, then change `connection` to the
names of your connectors (Settings › Connectors). Leave out the ones you don't use. Without
`create_issue` or `save_issue` allowed, the view is read-only, and without `update_issue` (Task App)
a task can't be ticked off.

Not verified against real accounts: the arguments follow each server's own tool descriptions.

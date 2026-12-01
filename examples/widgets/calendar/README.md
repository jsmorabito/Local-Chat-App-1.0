# Calendar

A month calendar with an agenda for the day you pick. It shows **events** from calendars and **due
dates** from task apps and issue trackers, each source in its own colour, with a chip in the legend
to switch it off.

| Source          | Connector                                                                               | Tool              | Shows                                 |
| --------------- | --------------------------------------------------------------------------------------- | ----------------- | ------------------------------------- |
| Google Calendar | the community server `@cocal/google-calendar-mcp` (or Google's own, with `list_events`) | `list-events`     | events                                |
| Apple Calendar  | `mcp-server-apple-events`                                                               | `calendar_events` | events                                |
| Task App        | your Task App                                                                           | `list_issues`     | issues with a due date or target date |
| Linear          | one connector per workspace, with "Linear" in its name                                  | `list_issues`     | your open issues with a due date      |

Copy this folder to `widgets/calendar/` in the app's config folder, then edit the `tools` list in
`widget.json` to match your connectors: `connection` is the connector's name in Settings ›
Connectors. Leave out ones you don't use, or add more (a second Linear workspace is another line).

Which tool a line uses tells the widget how to ask and how to read the answer, so keep the tool
names above. A connector whose name contains "Linear" is asked for the issues assigned to you.

## Not verified against the real servers

The request arguments and the field names read from each result follow the connectors'
documentation, and `events.js` looks for the usual names, but it has not been run against real
accounts. If a source's chip shows `!`, hover it for the error; if it shows `0` for a source that
has entries, the connector names its fields differently and `events.js` (`START`, `END`, `DUE`) is
the place to add them.

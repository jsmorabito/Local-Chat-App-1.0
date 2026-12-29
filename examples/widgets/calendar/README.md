# Calendar

A calendar with month, week and day views. Month view has an agenda for the day you pick; week and day show
all-day entries in a row above the hours. **Calendars** lets you
untick the ones you don’t want to see (from connectors that name them, such as Apple Calendar); the
choice and the view are kept. **New event** adds an event to Apple Calendar (title, day, time or
all day, and which calendar). It isn’t offered for Google Calendar yet. It shows **events** from calendars and **due
dates** from task apps and issue trackers, each source in its own colour, with a chip in the legend
to switch it off.

| Source                         | Connector                                                                      | Tool              | Shows                                 |
| ------------------------------ | ------------------------------------------------------------------------------ | ----------------- | ------------------------------------- |
| Google Calendar                | Google's own connector (Settings › Connectors › Discover › Google Calendar)    | `list_events`     | events                                |
| Google Calendar (local server) | the community server `@cocal/google-calendar-mcp`; use `"tool": "list-events"` | `list-events`     | events                                |
| Apple Calendar                 | `mcp-server-apple-events`                                                      | `calendar_events` | events                                |
| Task App                       | your Task App                                                                  | `list_issues`     | issues with a due date or target date |
| Linear                         | one connector per workspace, with "Linear" in its name                         | `list_issues`     | your open issues with a due date      |

**On a Mac, the easiest way to see Google events is Apple Calendar.** If your Google account is in
System Settings › Internet Accounts (with Calendars on), Apple Calendar shows the same events with
no Google Cloud setup. Connect it and leave Google Calendar out of `widget.json`.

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

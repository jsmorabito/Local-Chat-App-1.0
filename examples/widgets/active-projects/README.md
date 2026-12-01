# Active projects

Shows the active projects from each connector listed in `widget.json`, one section per connector.

To use it, copy this folder to `widgets/active-projects/` in the app's config folder and edit the
`tools` list in `widget.json`: one `{ "connection": "<connector name>", "tool": "list_projects" }`
for each connector. `connection` is the connector's name in Settings › MCP servers, for example
`Task App`, or a second Linear workspace you connected as `Linear (Fielder)`.

The widget lists the tools it declared, then asks each connector for its projects. A connector
that isn't connected, or whose tool is turned off in Settings › Connectors, says so, and the widget's
card in the app has a Connect button for one that isn't connected.

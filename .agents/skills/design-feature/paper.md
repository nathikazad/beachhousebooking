# Working in Paper

Use the live [Beachhouse Booking · UI Map](https://app.paper.design/file/01M9T731902R011B5HVVQXWPB8/Pa2).
The layout below was checked on 25 December 2026. Recheck it each time.

## Connect

1. Open Paper Desktop if needed. Its local MCP server is at
   `http://127.0.0.1:29979/mcp`. Read `get_guide` with
   `topic: "paper-mcp-instructions"` before other Paper tools.
2. Use `list_resources` to find the file. Match its ID to the link above. If it
   is closed, use `open_file`. An "Open a Paper file" error can mean there is
   no active tab even when the right file is open.
3. Supply the file ID explicitly. Check the file name and page with
   `get_basic_info` using `pageId: "Pa2"`. Opening an existing tab may leave a
   different page selected. Use `get_selection` for a selection-based task.
4. If the tools are missing, check the agent's Paper connection. If refused,
   open the desktop app and retry. Ask the user only for a remaining access
   step such as sign-in. Continue the product analysis while blocked. Never
   claim a live check or redraw from stale screenshots.

## Find the current design

| Page | What to look for |
| --- | --- |
| `Pa2` | CRM core jobs, Events mobile journey and the separate Events tab map |
| `Pa3` | CRM component library and live examples |
| `Pa1` | Booking. Leave it alone for CRM work |
| `Pa4`, `Pa5` | Archived journeys. Exclude these and `Legacy` components as design sources |

On the CRM page also check availability, sign-in, reminders and function dates.
The four sales scenarios document the current app. A proposal and a current-app
walkthrough may deliberately differ. Check comments with `list_comment_threads`
and read relevant threads in full with `get_comment_thread`. Previews truncate.

- Start with `get_tree_summary` at depth 1 for a large board. A children list
  can stop at 100. Check counts and inspect smaller sections with
  `get_node_info`, `get_jsx` and `get_screenshot`.
- Find every instance with `find_nodes` by component ID. Search by visible
  wording as well, since captions and detached copies can still show the old
  flow. Inspect the library, adjacent screens and return arrows.
- Use the file URL followed by `/<pageId>/<nodeId>` for a direct link. Confirm
  it against the current tree. A replacement can change the node ID.

## Draw and check

- Use 390 × 844 phones, light mode and Inter. Check the file's tokens first.
  For missing values use the [CRM styles](../../../spa/src/components/crm/ui/ui.module.css)
  and [design guide](../../../docs/product/design.md).
- Lay out the rep's journey in order. Start an arrow at its control and label it
  with the action. Forward is indigo `#4B52BC`, return is green `#107661`.
- Create a temporary board in free space. Check its actual position and use
  `update_styles` if it overlaps. Keep track of the layers you create.
- Read the component guides for using and changing components. Prefer
  `update_props` or slots on an instance. Editing an inner layer creates an
  override. Preserve existing overrides.
- **A temporary board still uses live components.** Before editing a component,
  read its source and check affected instances. Try a new variant with unchanged
  defaults. Pass the existing `componentId` to `write_jsx_component` and preserve
  stable `$id` values. Check existing examples for unintended changes.
- Take screenshots as you work. Inspect the actual phone and the surrounding
  map. Check long labels, loading text, touch targets, contrast and alignment.
  Fix clipping or ambiguous paths and look again.

## Replacing screens

1. Re-read affected layers and comments just before editing. Someone else may
   have changed them. Capture the old screens and prefer updating in place.
2. Update the current journey, shared examples, captions, actions and returns.
   Move superseded screens to the archive if needed. If the move fails, keep the
   originals safe and report it. Preserve unrelated work and historical examples.
3. Follow the finished journey both ways, including manual alternatives. Check
   the library and other affected boards. Verify that your temporary board holds
   only your own tests before removing it. Leave no duplicate proposal behind.
4. Call `finish_working_on_nodes` after editing, including on an interrupted run.
   Share named links to the finished screens.

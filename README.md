# Chat Bulk Manager 1.1.0

A Chrome Manifest V3 extension for selecting, archiving, deleting and exporting your ChatGPT conversations. Runs in your ChatGPT tab using your existing session, with no external service, sign-up, subscription, ads or telemetry. Also supports installation as an unpacked extension in Microsoft Edge.

## Install or update

1. Download this repository as a ZIP and extract it, or clone it to a permanent folder.
2. Open `chrome://extensions` in Chrome or `edge://extensions` in Edge.
3. Enable **Developer mode**, choose **Load unpacked**, and select the folder containing `manifest.json`.
4. Disable other bulk-chat extensions if their controls overlap.
5. Open or refresh your `https://chatgpt.com/` tab. Click the extension icon, then **Open / close manager**.

For an existing installation, update the files, click **Reload** on the extension's card, then refresh every ChatGPT tab where you want to use it. Version 1.1.0 adds scripts and a stylesheet, so refreshing the tab is required to load the updated manager.

## Select and manage conversations

1. Open ChatGPT's sidebar to discover visible chats, or use **Load active history** / **Load archived** to retrieve paginated history.
2. Select conversations using the checkboxes in the sidebar or manager. **Shift-click** selects a range, including rows outside the visible scroll window.
3. Use title search, status filters, sorting or **Updated before** to narrow the list. **Select shown** selects every matching conversation, including rows reached by scrolling. **Clear** clears all selections.
4. Choose **Export ZIP**, **Archive** or **Delete** and review the confirmation.

**Hidden selections remain included in actions.** The counter shows how many selected conversations are hidden by the current filters.

- **Archive** moves chats out of active history.
- **Delete** requires confirmation and typing `DELETE N`, where `N` is the selected count. The request also enables deletion of associated uploaded and generated artifacts. Deletion cannot be undone; try one disposable conversation first.
- **Export ZIP** prepares a local Markdown/JSON backup. Save and inspect it before deleting anything you need to keep.

Refresh ChatGPT after mutations to update its own sidebar. The manager keeps its own records of completed operations until it closes.

History endpoints may omit project chats. Open a project in the sidebar to select its visible conversations. Sidebar-only records have **Status unknown** until history provides their archive status; they do not appear under **Active**. Date filtering excludes records without an update time and uses an exclusive cutoff: a chat must have been updated before the selected date.

## Parallel requests and speed

Open **Speed settings** to adjust the request workers and shared pacing:

| Setting | Default | Available values |
| --- | --- | --- |
| Parallel requests | 4 | 1, 2, 4, 6, 8 |
| Request spacing | 250 ms | 100, 250, 500, 1100 ms |

Workers overlap network requests. Spacing is shared across every worker in one manager, rather than applied separately to each worker. For example, 250 ms spacing allows at most about four request starts per second, even with eight workers. History pages remain sequential to preserve pagination. Managers in separate tabs do not share a limiter.

The list renders only the rows near the scroll window, batches UI updates and watches relevant sidebar changes. Large histories therefore avoid rebuilding thousands of DOM rows for each completed request.

### Rate limits and failures

- HTTP **429** pauses the shared queue, respects `Retry-After` when supplied and doubles spacing up to 5 seconds. Only explicitly rejected 429 requests are automatically retried, at most three retries per target.
- Starting another operation reapplies the selected spacing while retaining any outstanding cooldown in that manager.
- HTTP **401/403**, server errors and network failures stop queued work. Requests already sent can still finish.
- Network failures, timeouts and HTTP **5xx** during an archive/delete request produce an **uncertain** result. The server may have completed the operation. These requests are never automatically retried.

Higher parallelism can encounter rate limits; actual safe throughput depends on ChatGPT's internal endpoints. Progress shows elapsed time, processing rate and an estimated remaining duration. Estimates vary with latency and cooldowns.

### Measured scheduler performance

The included benchmark processes 12 targets with identical mocked 1-second responses. One run measured:

| Configuration | Time | Speedup over previous scheduling |
| --- | --- | --- |
| 1 worker, 1100 ms spacing (previous scheduling) | 13.15 s | 1.00× |
| 4 workers, 250 ms spacing (new defaults) | 3.78 s | 3.48× |
| 8 workers, 100 ms spacing | 2.32 s | 5.66× |

These are measurements against simulated responses, not guaranteed live ChatGPT speeds. Run `python tests/benchmark.py` to repeat the comparison.

## Stop, resume and review results

Keep the tab open during a run. **Stop queued requests** cancels waiting work, including during authentication. Requests already sent finish or time out; Stop cannot undo completed operations.

Failed, uncertain and unattempted conversations stay selected. Recovery controls provide:

- **Resume remaining:** attempts unfinished targets from the most recent run. It rechecks the bound account/workspace and repeats the normal confirmation, with an additional warning for uncertain outcomes.
- **Verify uncertain:** performs read-only checks. An archive can be confirmed when the response explicitly reports that the chat is archived. An accessible conversation is reported for review; a 404 is reported as inaccessible and still requires verification in ChatGPT.
- **Save run report:** downloads every target's status, error and dispatch-attempt count. **All errors** expands the complete error list in the panel.

Queue state, selections, results and download links are held in memory. They are cleared when the manager closes or the page reloads. Resume works within the same open manager; there is no background or automatic resumption. An account/workspace change blocks further operations and requires reloading the tab.

## Export format and limits

Each conversation contributes:

- A `.md` file containing the active message branch.
- A `.json` file preserving the returned conversation data, branches and metadata.

Binary attachments and generated images are not downloaded. Explicitly paginated conversation responses and incomplete active branches are rejected rather than knowingly exported as complete backups. Use ChatGPT **Settings → Data controls → Export data** for an official backup.

Conversations are encoded once into Blob-backed batches targeting **32 MiB or 250 chats per ZIP**. A single larger conversation stays whole. These are limits per part, not a cap on total browser memory; ZIP creation still runs on the main thread.

Every part contains the full `EXPORT-MANIFEST.json`, including completed, failed and unattempted targets when a run stops early. For exports, **completed means prepared for download**, not confirmed saved to disk.

One ZIP starts downloading automatically. Multiple ZIPs have individual **Save ZIP part** links. Save every part before closing the manager or starting a new export, and inspect the manifest and files before deleting the original chats.

## Privacy and compatibility

The extension runs only at `https://chatgpt.com/`. Authenticated requests go to same-origin ChatGPT endpoints. Session credentials stay in memory during operations and are not saved. Downloaded reports include conversation titles, IDs and account/workspace identity, but no access tokens.

There are no remote scripts, runtime dependencies or telemetry. The internal web endpoints are undocumented and may change or reject requests. Live authentication and backend compatibility remain unverified by the automated tests. This project is independent and is not affiliated with OpenAI or the original ChatGPT Bulk Delete developer.

## Development and testing

Requires a modern Node.js with built-in `fetch`/`Blob`, plus Python 3 and Playwright for browser tests. Test tools are not extension runtime dependencies.

```sh
node --test tests/core.test.cjs tests/network.test.cjs tests/exporter.test.cjs
python -m pip install playwright
python -m playwright install chromium
python tests/browser_test.py
python tests/extension_test.py
python tests/benchmark.py
```

Set `CBM_CHROMIUM` to a browser executable to override the integration-test browser. The extension smoke test uses Playwright's installed Chromium build, which supports loading the unpacked extension.

| Tests | Coverage |
| --- | --- |
| `core.test.cjs` | Conversation IDs, selection ranges, CRC, active message branches and ZIP generation |
| `network.test.cjs` | Bounded concurrency, shared pacing, `Retry-After`, cancellation, credential refresh, uncertain mutations and account changes |
| `exporter.test.cjs` | Unicode, batch limits, ZIP checksums and full manifests in each part |
| `browser_test.py` | Exact archive/delete targets, filtering, Stop/resume, partial exports, rate limits, uncertain results, workspace changes, 2,000-row virtualization and sidebar observation |
| `extension_test.py` | Real MV3 loading in Chromium, isolated-world execution, popup messaging and closed-shadow stylesheet loading |

All remote traffic in these tests is mocked. No live conversations are changed by the tests.

### Source layout

| File | Responsibility |
| --- | --- |
| `core.js` | Conversation parsing, Markdown conversion and ZIP format |
| `network.js` | Authentication, shared pacing, rate-limit cooldowns and parallel worker pool |
| `operations.js` | Per-target results and operation lifecycle |
| `exporter.js` | Encoded conversation batches and export manifests |
| `content.js`, `manager.css`, `sidebar.css` | Manager interface, list virtualization and sidebar selection |
| `popup.html`, `popup.js`, `manifest.json` | Extension entry point and configuration |

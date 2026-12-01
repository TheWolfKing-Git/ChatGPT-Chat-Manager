# Chat Bulk Manager 1.0.0

An independent Chrome Manifest V3 extension inspired by ChatGPT Bulk Delete. No external service, sign-up, billing, ads, analytics, or imposed usage caps.

## Install

1. Extract the ZIP to a permanent folder.
2. Open `chrome://extensions` in Chrome (or `edge://extensions` in Edge).
3. Enable Developer mode, click Load unpacked, and choose the extracted folder containing `manifest.json`.
4. Disable other bulk-chat extensions to avoid overlapping controls. Refresh any open chatgpt.com tabs. Click the extension icon and Open / close manager.

## Use

- Select conversations in the sidebar or manager. Shift-click selects a range. Search filters by title; Select shown selects only filtered rows. Clear clears every selection. Hidden selections are retained and are included in actions.
- Load active history / Load archived retrieves paginated lists. The backend may not list every project chat; open a project in the sidebar to select its visible chats.
- Archive moves selected chats out of the active history. Delete requires a confirmation and typing `DELETE N`; it permanently deletes the chosen chats and associated uploaded/generated artifacts. No undo. Start with one disposable conversation.
- Export ZIP saves Markdown of the active message branch plus the returned raw JSON. It does not retrieve binary attachments or images, and rejects explicitly paginated conversation responses rather than knowingly exporting a partial conversation. Verify your backup before deleting. Use ChatGPT Settings > Data controls > Export data for an official backup.
- Keep the tab open during a run. Stop prevents new requests after the current request finishes; it cannot undo completed operations. Failed and unattempted chats stay selected. Refresh ChatGPT after mutations to update its own sidebar.

## Privacy and compatibility

Runs only at https://chatgpt.com/. Uses the existing ChatGPT session and sends authenticated requests only to same-origin ChatGPT endpoints. Session credentials are held in memory during operations, not saved. No remote scripts, external dependencies or telemetry. The internal web endpoints are undocumented and may change or reject requests. This extension is not affiliated with OpenAI or the original developer.

The delete endpoint and archive request were verified against public documentation in the original developer's repository (captured Nov 22, 2026), not against a live authenticated account. Source references:
- https://chatgpt-bulk-delete.qcrao.com/en
- https://github.com/qcrao/bulk-delete-chatGPT/blob/main/chatgptApi.js
- https://github.com/pionxzh/chatgpt-exporter/blob/master/src/api.ts

## Testing

JavaScript syntax and manifest JSON validated. `node tests/core.test.cjs` checks conversation ID parsing, selection ranges, CRC and Markdown branch handling and writes a test ZIP to the system temporary directory. The ZIP was independently checked with Python zipfile. `python tests/browser_test.py` (requires Python Playwright and Chromium at `/usr/bin/chromium`) checks selection, filtering, exact archive/delete target IDs and ZIP download in a simulated page with mocked network calls; it substitutes a test origin because external browser navigation is restricted in the test environment. No live conversations were changed. Actual Chrome extension installation, authentication and live API behavior remain unverified.

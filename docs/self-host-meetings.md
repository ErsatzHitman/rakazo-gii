# Meeting bots

A meeting bot can join Zoom, Google Meet, or Microsoft Teams work meetings and bring back a speaker-labeled transcript. Open **Meetings** in the bot chat and enter the attendee link. Use a meeting where you're allowed to capture audio and create a transcript. Admit the bot from the waiting room when prompted and grant the meeting platform's capture permission.

Run `pnpm db:migrate` and update both the API and worker, then update the paired desktop app. Keep paired computers enabled (`USER_DEVICES_ENABLED`) on both processes. A manual join uses the owner's default connected desktop at join time. Calendar auto-join selects the owner's connected desktop when the transcript is ready. The desktop must stay connected and grant access. If delivery fails there is no offline copy on the server.

New transcripts are private to the person who sent the bot. **Meetings** on web, desktop and mobile reads and deletes the files through that desktop. Older transcripts and their shared artifacts keep their original storage and access rules. There is no automatic migration of past calls.

## Configure a deployment

Set the same meeting-provider configuration on the API and worker.

| Setting                     | Value                                                                            |
| --------------------------- | -------------------------------------------------------------------------------- |
| `MEETING_PROVIDER`          | Use `recall` for Recall.ai. Leave empty to disable new joins.                    |
| `MEETING_API_KEY`           | API credential from the provider workspace.                                      |
| `MEETING_REGION`            | Workspace's region.                                                              |
| `MEETING_WEBHOOK_SECRET`    | Signing secret for the workspace's status webhooks.                              |
| `MEETING_WEBHOOK_SIGNATURE` | `webhook` by default. Set `svix` for older workspaces that use endpoint secrets. |
| `MEETING_SPACE_IDS`         | Use `*` for every Space or list Space IDs. Leave empty for no access.            |

Separate Space IDs with commas. App-wide access includes Spaces created after deployment.

Configure the status webhook to use `/api/meetings/events` on your public API origin. Subscribe to bot lifecycle events, `recording.done`, `recording.failed`, `transcript.done`, and `transcript.failed`. The operator's workspace incurs per-minute capture and transcription costs. Each Space can use or reserve up to 20 meetings per UTC day. A meeting can record for up to two hours.

The server configures audio-only capture and 24-hour provider retention. It handles the transcript in memory, sends it to the paired desktop and requests removal of the provider recording. PostgreSQL retains session metadata and the desktop reference. The archive is not sent to personal memory. Asking about a call in private chat sends selected passages to the configured chat model. Answers can contain meeting information and are stored like other chat messages.

## Desktop archive and search

Use the desktop app paired to the organization server. A server sandbox or the screen-only connection on a standalone local stack cannot receive transcripts. New meetings are saved under Electron's `userData/meeting-vault-<server hash>/<account, Space and bot hash>/<meeting hash>/`. Each folder contains:

- `transcript.md`: timestamped, speaker-labeled speech.
- `summary.md` and `decisions.md`: highlights quoted from throughout the call and explicit decision statements recognized in English. These are extracts, not a complete record of every decision.
- `turns.json`: the source used for exact transcript reads and citations. Editing a Markdown file does not change this source.

Use **Delete transcript** to remove the meeting files and clear the local search index. Deleting a server account does not erase files from the PC.

Local keyword search works without setup. To enable ranked search, install `@tobilu/qmd` on the employee's PC. Set these in the desktop application's environment and restart it:

| Desktop setting | Value |
| --- | --- |
| `MEETING_SEARCH_CLI` | Absolute path to the installed `@tobilu/qmd/dist/cli/qmd.js` file, not a shell wrapper. |
| `MEETING_SEARCH_NODE` | Absolute path to a compatible Node executable, especially when using native modules installed for Node rather than Electron. |
| `MEETING_SEARCH_EMBED_MODEL` | Optional absolute path to a local GGUF embedding model for semantic search. No model is downloaded by the app. |

The desktop refreshes a separate `.meeting-index` for each archive on save and deletion. It does not use the user's other QMD collections. When search times out or the index is unavailable, the desktop still checks the authorized local transcripts for matching words. For recall, use the meeting owner's direct chat or voice call with their own bot in a Space where they are the only member. Live calls delegate lookup to the same assistant. The voice provider can receive the spoken answer.

## Test without joining an external meeting

Set `MEETING_PROVIDER=emulator` in a development process. The emulator immediately admits the bot and returns a synthetic transcript after you select **Leave meeting**.

Run the web flow through the local emulator with:

```sh
pnpm test:e2e -- --spec=meeting-transcript.spec.ts
```

## Add the branded camera and live voice

Set `MEETING_PUBLIC_ORIGIN` to the public HTTPS origin serving the API on both the API and worker. The meeting bot displays the Rakazo mark and its name on camera. Generate a dedicated `MEETING_SIGNING_KEY` with `openssl rand -hex 32` and set it to the same value on the API and worker. It signs access to the camera page. The meeting provider needs access to `/api/meetings/media` and its assets on that origin.

Enable `MEETING_LIVE_VOICE=true` on the API and worker to let the bot listen and reply when addressed. Voice-enabled bots tell participants in meeting chat that they process speech live and can reply aloud. Configure server-side speech recognition, speech synthesis, and a model for the bot. Live voice uses those connections and their usage limits. The bot receives recent meeting speech as context for replies. The camera page carries that context while it is connected and discards it when it reloads. The post-meeting transcript is imported independently and includes the bot's spoken replies where the meeting provider can attribute them.

## Schedule calendar meetings

On desktop, calendar sign-in opens the system browser and returns to Rakazo. Desktop sign-in requires a public HTTPS web origin.

Set `MEETING_CALENDAR_CLIENT_ID` and `MEETING_CALENDAR_CLIENT_SECRET` on the API and worker to enable Google Calendar scheduling. Both also need the same dedicated `MEETING_SIGNING_KEY` even if the branded camera is disabled. Create a Google OAuth web application for the deployment, enable the Google Calendar API, and register `/api/meetings/calendar/oauth/callback` on the web origin as its redirect URI. Request the read-only calendar-events and email scopes. The meeting provider receives the OAuth refresh token to keep the primary calendar in sync. Rakazo stores the provider's connection ID and your event selections. See the [Google Calendar setup guide](https://docs.recall.ai/docs/calendar-v2-google-calendar).

To also offer Outlook, set `MEETING_CALENDAR_OUTLOOK_CLIENT_ID` and `MEETING_CALENDAR_OUTLOOK_CLIENT_SECRET` on the API and worker. Each pair must be set together, and either platform works on its own. In Microsoft Entra, register an application that accepts any Entra ID tenant and personal Microsoft accounts. Add a Web platform with `/api/meetings/calendar/oauth/callback` on the web origin as its redirect URI, grant the delegated Microsoft Graph permissions `Calendars.Read`, `offline_access`, `openid` and `email`, and create a client secret. Production use requires publisher verification of the redirect domain, and some tenants require an administrator to approve the app. A client secret lasts at most 24 months. Once it expires, Microsoft rejects token refreshes and the meeting provider disconnects the calendars, so people must reconnect. See the [Outlook Calendar setup guide](https://docs.recall.ai/docs/calendar-v2-microsoft-outlook).

Send `calendar.update` and `calendar.sync_events` webhooks to `/api/meetings/calendar/webhook` on the public API origin. Use the workspace signing secret. If your workspace uses legacy per-endpoint Svix secrets, set `MEETING_CALENDAR_WEBHOOK_SECRET` to the calendar endpoint's signing secret.

In a bot's **Meetings** view, open **Auto-join**, connect a calendar, and choose a single meeting or its recurring series. **Skip this meeting** overrides a series for that occurrence. **Stop joining this series** also clears individually selected occurrences for that bot in the series. The **Scheduled** label confirms the provider has reserved a bot. Guest admission and capture permissions still apply. Rakazo reserves meetings within the next 14 days and extends a recurring series as that window moves. Each Space can use or reserve up to 20 meetings per UTC day. A manual join also counts meetings in the past 24 hours. **Space limit reached** marks a selected event that still needs a reservation. Linked calendars with the same selected bot share one scheduled participant per occurrence. Only the session owner's computer receives the transcript. If they withdraw before the bot starts joining, Rakazo can pass the reservation to an active member who still has that occurrence booked.

Before removing the credentials for a calendar platform or switching meeting providers, disconnect the calendars associated with the old credentials. Account, organization, and Space deletion require confirmed calendar cleanup before cancelling billing or removing content. If billing cancellation fails and you keep the account or organization, reconnect the calendar and select its meetings again.

To exercise connection and scheduling with the local emulator, run:

```sh
pnpm test:e2e -- --spec=meeting-calendar.spec.ts
```

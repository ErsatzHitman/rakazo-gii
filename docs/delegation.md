# Delegation and routine assignments

The Chief of Staff answers questions from the conversation, chooses specialists for operational work and presents the results. It can start independent parts together. It can also act directly when delegation is unavailable or the task needs a control reserved for the Chief.

## Immediate work

The Chief looks up reusable roles with `find_specialist`, saves a role with `create_specialist` when needed, and calls `run_subagent` with a self-contained brief. The specialist works in a separate thread. The original conversation shows progress, requests for approval and the result. The Chief can finish its turn while the specialist works.

A saved specialist working on an interactive request can delegate one independent part to another saved specialist owned by the same user. This requires delegation permission. The second specialist receives at most the first specialist's tools. For connected apps the second specialist can only read. Both report to the Chief. A one-off helper cannot delegate.

## Future work

On web or desktop, open **Advanced** in the routine editor and choose **Specialist**. On mobile, choose **Edit routine** and then **Specialist**. Select **None** to clear an assignment. The picker appears when an eligible profile or an existing assignment is available. An assigned routine runs separately from chat and cannot use the owner's computer.

The Chief can also pass a saved specialist's name to `schedule_create` or `schedule_update`. The server stores the profile ID. Renaming the specialist preserves the assignment. Retiring it prevents new work from starting under a replacement with the same name. Existing routines without an assignment keep their behavior.

At each one-time or recurring wake, watch change or inbound event, the server starts the assigned specialist without a Chief model turn. The specialist receives the intersection of its profile and the permitted unattended reads. Outside content cannot authorize writes. Each assignment receives its own instructions even when one event triggers several routines.

The Chief wakes to present the report with no action tools. A specialist can explicitly drop a report when the task calls for silence. Run history keeps one row per occurrence and links to the reply or the specialist card. A transient first model failure before tool use or partial output can retry once on the same run. An interrupted dispatch reuses its original handoff.

## Meeting preparation

With an active calendar watch, an eligible 9:45 AM meeting discovered in time gets a 9:30 AM preparation. The server rechecks the invitation at wake time. It uses the owner's reusable Meeting Specialist and supplies permitted event details and recent correspondence metadata. Mail bodies and previews stay out of the preparation note.

The specialist can consult authorized notes, memory, shared transcripts, action items and workspace files. The Chief presents the briefing. The delivery check waits for that reply and sends a short reminder if the briefing fails or is still missing two minutes before the start. A deliberate stop suppresses the reminder. Temporary preparation notes are scrubbed when work ends.

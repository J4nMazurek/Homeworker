# Homeworker

Homeworker is a single shared class board in Polish. Anyone who opens the board can add, edit, restore or move entries to the trash, post anonymous comments, and vote. The board and its attachments are public. Use the board for class activity and keep personal information out of it.

## Preview

Run this from the project folder.

    python -m http.server 8000

Open [the local demo](http://localhost:8000/?demo=1). Demo entries, comments, and votes stay in this browser.

## Publish the shared board

1. Run [setup.sql](setup.sql) in the Supabase SQL Editor for this deployment. The app uses the Data and Storage APIs with anonymous access. It does not need Supabase Auth or anonymous account sign-ups.
2. Set [config.js](config.js) to that project’s URL and publishable key, or keep the existing deployment values. A legacy Supabase anon key also works. Keep secret and service-role keys out of browser files.
3. Deploy the project over HTTPS. On GitHub Pages, publish the repository root with its HTML, scripts, styles, icons, manifest, and service worker. Open the link on two devices to check that changes, comments, and votes appear on both.

### Upgrading from an earlier version

Back up existing entries and Storage before making the board public. The migration keeps entry IDs, version history, legacy week deadlines, and file references. It includes entries from the original single-board version. If the previous version has one board, that board becomes public. If it has several, uncomment the setting at the top of setup.sql and replace the placeholder with the UUID of the one board you want to open. You can list the previous boards from the Supabase SQL Editor with this query.

    select id, name from public.hw_boards order by name;

Share the normal app URL. Entry and calendar links from previous versions still work for content on the public board.

## Using the board

- Pick a subject from the fixed 13-subject list. Activity type is optional. Sprawdziany and kartkówki appear as dated events. Personal completion is for work you can do yourself.
- Choose **Zakres dat** to specify any start and end dates, inclusive. For Monday through Thursday, choose those two dates. They also carry through to the calendar and ICS export.
- Open an entry to read or post comments. Use the arrows on a card or entry to vote. Press the same arrow again to undo your vote, or the opposite arrow to switch. A browser-generated ID keeps track of one current vote per entry on that browser. Clearing site data or using another browser gives a new ID.
- **Więcej** contains Archive, recent changes, and settings. Under settings you can reduce transparency for a more solid interface. The default is black.
- The service worker lets you reopen recently loaded views offline. Entries saved while disconnected go to **Do wysłania** and sync when the browser reconnects. A comment or vote uses the connection at the time you submit it. Completion checks are local to the device.

Run `node --test` for the date, subject, search, and completion checks.

This project uses the GNU GPL v3. See [LICENSE](LICENSE).

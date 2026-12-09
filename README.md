# Homeworker

Homeworker is a Polish-language class log for assignments, lesson notes, tests, projects, announcements, and timetable changes. It runs on static hosting and uses Supabase for private shared classes. The local demo runs without any service configuration.

## Local preview

Run a static server from this folder, then open the demo in your browser.

    python -m http.server 8000

Open [the local demo](http://localhost:8000/?demo=1).

The demo stores entries, completion, and attachments in this browser. The subject picker always contains angielski, biologia, chemia, edukacja zdrowotna, edukacja obywatelska, polski, francuski, hiszpański, historia, geografia, fizyka, wychowanie fizyczne, and matematyka. Activity labels such as homework and tests are optional details.

## Set up a shared class

1. Choose a Supabase project for this deployment. In that project's SQL Editor, run the full [setup.sql](setup.sql). Enable **Allow anonymous sign-ins** in Supabase Auth so an invitation can authorize a device without asking for an email address. Supabase Auth supplies a private device identity. A class invitation supplies membership and a role.
2. In [config.js](config.js), set the project URL and the matching Supabase **publishable** key (the older anon key also works). Keep the service role and secret keys server-side. The checked-in configuration is empty so a reused copy cannot point at a different class by accident.
3. Publish the contents of this folder over HTTPS. On GitHub Pages, set the publishing source to the repository root. Serve the HTML, JavaScript modules, CSS, icons, manifest, and service worker together. The same files also work under a project subdirectory.
4. Open the published app, open the class picker, and choose **Załóż klasę**. Use **Ustawienia → Zaproszenia** to make a viewer link or an editing link. Redeem an invitation on a second device and confirm that it has the intended access. Viewer links allow reading and reporting an entry. Editors can also add, correct, and recover entries. The owner manages members, invites, reports, and permanent deletion.
5. Keep an authorized owner device. If you're setting up a spare device, generate and redeem a one-use **Zapasowy dostęp opiekuna** invitation there. Links expire after seven days. Browser storage contains the current device session. Clearing it requires a fresh invitation.

Sharing a normal entry, calendar day, or board link opens the correct view for existing members. A new classmate first needs an invitation. Link previews contain generic Homeworker copy. If your host requires images to be absolute URLs, you can optionally add an absolute public brand image to the page's social metadata. Keep it generic so previews reveal no private class information.

The app uses the browser language for the native date picker and spells out the selected date in Polish beside Save. Dates, calendar grouping, and lesson times use Europe/Warsaw.

### Upgrade an existing board

Back up the existing database and Storage objects before the cutover. Running the new SQL closes the old anonymous board and makes its photo bucket private immediately, so deploy the new frontend as part of the same cutover. The migration keeps the original entries, history, and object names.

After deploying, create the destination class in the app and copy its identifier from **Ustawienia → Skopiuj identyfikator klasy**. In the Supabase SQL Editor, as the project database administrator, move existing unassigned entries into that class:

    select public.hw_adopt_legacy('YOUR-CLASS-UUID'::uuid);

This one-time action moves **all** unassigned entries in this database into the chosen class. Use an admin-reviewed migration if that dataset needs splitting. Migrated entries keep their IDs. Known Polish subject names map to the fixed list. An old entry with an unlisted subject keeps the previous label in its details and asks for a supported subject when edited. The original snapshots remain available to editors and the owner. Previously public downloads and independent copies cannot be recalled, so review any legacy photos that need permanent removal.

### Storage, offline access, and retention

- The service worker caches public app files. The browser keeps previously opened board views and drafts in IndexedDB. A first visit to a class needs a connection, and an uncached page or attachment may still need one. Private asset downloads go through authenticated Storage. Check the visible connection or queue state before treating an entry as shared.
- New writes that encounter a temporary network failure stay in **Do wysłania** and retry when this browser returns online with the app available. Conflicts preserve the writer's changes and show the newer entry. Completion, recent and favorite subjects, display preferences, and reminders are personal to the current browser.
- The owner can export entries, revision history, and the timetable as JSON. The export lists attachment references. Back up the actual Storage objects separately. Calendar export produces an ICS file for a specific entry or the next 180 days of scheduled class items. Timetable export generates recurring weekly events.
- Reminders shown by Homeworker run while the app is available on the device. For reminders after it closes, set an alarm in **Ustawienia** and import the exported ICS into a calendar that supports alarms.
- The owner can purge entries from the trash, including their history and files. If Storage deletion is interrupted, **Dokończ usuwanie plików** retries it. The same tool removes unreferenced uploads more than three days old. The retention setting determines which older trash entries can be purged in one action. Past activity remains in Archive.
- A shared device retains locally cached class views and drafts while its browser profile is available. Use a private device or a separate browser profile for each person. Avoid including names, photos of people, or other sensitive material in class entries.

### Quick checks before rollout

- From a phone, find today's and tomorrow's work, then add an entry with an uncertain date. Verify the deadline printed beside Save, and check that Back returns to the previous view.
- Test a read-only invitation, an editor invitation, a link to an individual entry, an interrupted save, and recovery from the trash on a second device. On iPhone, use Safari's **Udostępnij → Do ekranu początkowego**.
- Seed a few real entries and share the invitation in the class’s existing chat. Ask classmates to find the next deadline and post one new entry without coaching. Useful targets are five seconds to find the deadline and 20 seconds to post.

This project uses the GNU GPL v3. See [LICENSE](LICENSE).

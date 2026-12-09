# Homeworker

Polish shared assignment board for one class. Static GitHub Pages app, with Supabase database and photo storage. No build step, accounts or PIN.

## Installation (iPhone or desktop)
1. In Supabase, open SQL Editor > New query. Copy the full contents of setup.sql, then Run. This creates only the app tables, history trigger, and photo bucket. It doesn't remove existing tables or homework.
2. Upload index.html, manifest.webmanifest, icon-192.png and icon-512.png to the root of your GitHub repository (Add file > Upload files). The Supabase project URL and publishable key are already filled in. You may also keep setup.sql and this README in the repository.
3. Repository Settings > Pages > Source: Deploy from a branch > main > /(root) > Save. Open the link shown under Pages once the deployment completes.
4. Add an assignment and check from another device that it appears. Upload a test photo. Delete the test item and check Archive > Usunięte, then restore if desired.

To install on iPhone: open the deployed page in Safari, tap Share > Add to Home Screen.
To preview without accessing Supabase, append ?demo=1 to the site URL. Demo data remains in local storage and is not shared.

## Privacy and security
Anyone who knows or discovers the URL/API can read and modify the class board and upload JPEGs, as expressly intended. Do not upload student names, personal information, or photographs of people. Public storage limits each image to 2 MB; the interface compresses and limits attachments to five per task. The database allows anonymous insert and update but no permanent deletion of records or history. Changes are history-tracked; deletions are reversible. Photos are kept to support restore/history, so administrators must monitor storage and manually remove unused files if needed. Public anonymous uploads can be abused; if this happens, restrict access or disable uploads in Supabase. Never expose a secret or service_role key.

## Features
- Today, tomorrow, weekly counts, upcoming assignments, calendar and subject view
- Homework, quizzes, tests, reading; three reliability levels
- Exact dates, week ranges and unknown deadlines
- Anonymous edits, reversible deletions, version history and optimistic conflict protection
- Photo attachments, local completion state, search and filters
- Dark mode default, optional light mode, automatic refresh every 20 seconds

# Both

A shared to-do list and calendar for two people. GitHub Pages serves the app; a free Supabase project holds the tasks and sends reminders.

You can do step 1 on its own first: until `config.js` is filled in, the app runs as a one-device demo.

## Setup (about 5 copy-and-pastes, easiest on a computer)

### 1. Put the app on GitHub Pages
1. Create a **public** repository and upload everything in this folder, keeping the folders as they are. `index.html` must be at the top level.
2. Go to **Settings > Pages**, choose **Deploy from a branch**, then `main` and `/ (root)`.
3. Open the address it gives you. You should see the demo.

### 2. Create the Supabase project and your two logins
1. Sign up at supabase.com and create a new project on the **Free** plan. Choose a region near you (London is fine). It asks for a database password: save it somewhere, though the app never needs it.
2. Go to **Authentication > Users > Add user > Create new user**. Enter your email and a strong password, and leave **Auto Confirm User** ticked. Do the same for the second person.
3. Go to **Authentication > Sign In / Providers**, turn **off** "Allow new users to sign up" and save.

### 3. Set up the database
1. Open **SQL Editor**, start a new query, and paste in all of `supabase/setup.sql`.
2. Near the top, change the two names and emails to match the logins you just made. **Make this edit in Supabase, not in the GitHub copy**, because the repository is public.
3. Press **Run**. If Supabase warns that the query is destructive, confirm it: this is a new, empty project.
4. You should see "All set. People: ... and ...". If it says "No user found", an email doesn't match step 2.

### 4. Add the reminder sender
1. Go to **Edge Functions > Deploy a new function > Via Editor**.
2. Delete the sample code and paste in all of `supabase/send-reminders.ts`.
3. Name the function exactly `send-reminders`, then press **Deploy function**.
4. Open the function, go to its **Details** tab, turn **off** "Verify JWT with legacy secret" and save. The function checks its own private secret instead. If you ever redeploy it, check this is still off.

### 5. Connect the app
1. In Supabase, copy the **Project URL** (it looks like `https://abcdefgh.supabase.co`) and the **publishable key** (it starts `sb_publishable_`). Both are in the project's **Connect** window or under **Project Settings > API Keys**.
2. Paste them between the quotes in `config.js` on GitHub and commit.

Both values are safe to be public. **Never** put a key that says "secret" or "service_role" in GitHub.

### 6. Set up each phone
- **iPhone** (iOS 16.4 or newer): open the address in Safari, tap **Share > Add to Home Screen**, then open Both from its icon.
- **Android**: open the address in Chrome, then menu **> Add to Home screen > Install**.

Then, on each phone, sign in, go to **Settings > Turn on reminders**, and tap **Send a test**. If it says the sender hasn't started yet, wait two minutes and try again.

## Using it
Type a task and press Add. With no day, it goes on the to-do list. The line above the box shows how it was understood.

| Type | What you get |
| --- | --- |
| `clean up office desk` | On the to-do list, for either of you |
| `bins Tuesday 7pm every week` | On the calendar, repeating weekly |
| `dentist 14 Jan 9:30am @sam` | Assigned to Sam |
| `feed cat 6pm every day nag 1h` | Nudges hourly until done |

- **Who:** tap the circle beside the box to go round: either of you, person 1, person 2.
- **Everything else:** the sliders symbol in the box opens day, time, repeat, reminder, nudges and notes. They're also under Edit once a task exists.
- **Calendar:** tap a day first to add to that day.
- **Nudge:** tap a task, then Nudge. It goes to the assigned person, or to the other person if nobody is assigned.
- **Automatic nudges and reminders:** go to the assigned person, or both phones if nobody is assigned. Automatic nudges pause during quiet hours.
- **Shopping:** its own tab. Commas add several items at once. Tap an item when you've got it, then Clear when you're done. It works without signal and shares your changes once you're back online.
- **Menu (top right):** Stats, and Settings for colours, quiet hours and notifications.

## If something's wrong
- **No reminders:** look at **Settings** in the app, which says when the sender last ran. If it has never run, check the function's name and that "Verify JWT" is off (step 4). Errors appear under **Edge Functions > send-reminders > Logs**.
- **Nothing loads after a quiet spell:** Supabase pauses free projects with little activity over a week, after emailing a warning. In the Supabase dashboard, press **Resume project** within 90 days.
- **"This account isn't one of the two on the list":** the emails in the SQL don't match the logins. Correct them and run it again.
- **Forgotten password:** the app has no reset link. In the Supabase SQL Editor, run this with your own email and new password:
  `update auth.users set encrypted_password = extensions.crypt('new-password', extensions.gen_salt('bf')) where email = 'you@example.com';`
- **Offline:** you can read the last saved list, but changes need a connection.

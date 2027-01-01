# Memory-Care Agent: POC Feature Spec

This file is the living spec and the source of truth; change it whenever a product decision changes, and add a line to the change log at the end. It began as an export of the Claude Doc "Memory-Care Agent — POC Feature Spec" (https://claude.ai/artifact/XBuzb5G7QUsSEoevKWnkHn) on 2026-10-24; that doc is no longer kept in sync.

Last updated: 2026-12-28.

## Future Directions
- [ ] Daily digest for senior (remove push to talk)
- [ ] Internet search for doctors 
- [ ] Extensive, simplified setup screen for caregiver
- [ ] Create appointments in the senior's iCloud calendar from emails.

## Goal and scope

The POC proves one loop: a family sets up a parent's day in the caregiver app, the parent confirms each task on whichever surface is closest, and anything unconfirmed escalates to a family member before it is missed.

**Hypothesis to test:** a senior with MCI can keep a daily routine confirmed through a quiet, mostly glanceable interface, without it feeling like surveillance or a relationship with an AI.

**Pilot shape**

- 3–5 households, each with one senior and 1–3 caregivers
- 2–4 weeks of daily use
- iOS only, for both the caregiver app and the senior's phone
- One e-ink home display per household, with a front light, speaker, mic and two physical buttons (Done and Talk). An iPad stands in until the hardware is ready
- Voice runs on the home display, push-to-talk only; an outbound phone call is a later escalation step

**Principle:** every surface is a different view of the same state. The intelligence lives in the backend, so each surface can stay simple.

**The app is smart, not the user:** caregivers say what they want in plain words and Sunny works out the settings. Nothing in the caregiver app asks a caregiver to fill in a form that Sunny could fill in for them.

**A full personal agent behind a simple front:** the senior gets the same capable agent anyone else could use (open questions, lookups, small errands) without ever having to learn how to use one. The schedule and checklists are the structure that the agent works inside, not the limit of what it will talk about.

## Shared state

One server-side state is the source of truth. Every surface renders a Today view from it and writes confirmations back through one API, so a task confirmed on the display clears from the widget, the Live Activity and the caregiver's timeline within seconds.

```
Caregiver app  <-->  Shared state (server)  <-->  E-ink home display (Today list, Done, Talk)
     ^               tasks + daily instances <-->  Senior's phone (widget, Live Activity)
     |               life profile, memory    <-->  Voice (prompts, confirms, answers)
     |               confirmation log
     |                       ^
     |                       | due, missed, escalate
     +---- alerts + digest -- Agent (answers anything with tools; schedule, escalation, digest)
```

The agent changes instance states on schedule; surfaces only render and confirm.

| Entity | Key fields | Written by | Read by |
| --- | --- | --- | --- |
| Household | Senior profile (preferred name, timezone, photo), caregivers, roles | Caregiver app | All |
| Device | Kind (senior phone, home display), screen resolution and grey levels, device token | Pairing | Backend |
| Life profile | People and relationships, places, doctors, daily habits, interests, preferences, sensitive topics and how to handle them | Caregiver app, with the senior at onboarding | Agent |
| Agent memory | Facts learned in conversation, each with source (caregiver or senior), date and a verified flag | Agent; caregivers review and correct | Agent |
| Task | Type (medication, appointment, routine, checklist, reminder), created_by (caregiver or senior), schedule rule, confirmation window, display label, screen sentence, spoken prompt, pill description, as-needed limits copied from the label, high priority (yes or no; medications always are), instruction steps | Caregiver app, agent on the senior's request | Agent |
| Task instance | Date, state, current step of a multi-step task, confirmed_by, confirmed_via (button, widget, voice, caregiver), timestamps | Agent, all surfaces | All |
| Checklist | Items, trigger (time, going out, manual) | Caregiver app | Display, phone, voice |
| Event | Title, time, place, visitor name | Caregiver app | Display, phone, voice |
| Message | Sender, recipient, text, optional photo or voice clip, seen_at | Caregiver app, agent on the senior's request | Display, phone, voice |
| Conversation log | Transcript, topic, tools used, outcome (answered, routed, unsure), repeat count | Agent | Agent, digest |
| Audit log | Every state change with actor and surface | All | Caregiver app |

The agent uses this state as context but is not limited to it. Questions that it can't answer from the household go to general knowledge and tools, as described in the Voice and Agent sections below.

**Task instance states:** upcoming -> due -> confirmed, or due -> missed -> escalated -> resolved. A caregiver can resolve on the senior's behalf ("I called; she took them"), recorded under their name. A caregiver who can edit (primary or member) can also reopen any task confirmed that day, recorded in the audit log; this is the backstop for a Done pressed by mistake. A reopened task is unconfirmed again: its escalation ladder continues, so prompts and family alerts whose time has already passed go out right away.

**Offline rule:** the display and phone cache today's and tomorrow's instances, move tasks to due on their own clock and keep prompting from the cache. Confirmations queue locally, survive a restart, and sync when the connection returns. The device sends how long ago the press was, so the task is recorded at the time of the press and a wrong device clock cannot shift it. A family alert can still fire for a task that was confirmed offline; that is accepted. An Undo tapped offline is queued the same way and judged from when it was tapped. Every Done press on the phone carries its own id, and its Undo names that press, so the phone's presses and undos take effect in the order they were made, whatever the network does (a delay, a dropped connection, a message sent twice); the last thing the senior did wins. A press made before an undo, or before a caregiver reopened a device's confirmation, is ignored if it arrives afterwards, so a queued press can never mark a task done again after it was taken back. When a press is ordered against a caregiver's reopen or against presses from other devices, the order is still judged by estimated press times. Known limit: a press sent on a connection that had silently dropped is recorded at the time the connection came back, not when it was pressed.

**Devices and the device API:** the rules that decide what a senior surface shows live in the backend as one device state. They decide which task is "Now", what is Next up, which rows appear, and when to chime and what to say. Every senior surface reads this state: the phone app, the widget, the Live Activity, the iPad and the e-ink display. A device gets a long-lived device token at pairing and uses a small HTTP device API to read the state, fetch a drawn frame and confirm. The phone's Undo goes through the app's own signed-in call instead, because only the phone app offers Undo. Removing the device in the caregiver app revokes the token. A device reports its screen resolution and grey levels, and the server draws e-ink frames to fit, so no layout assumes one screen size.

## Caregiver app

All setup and all visibility live here; the senior never configures anything. Chat with Sunny is the only editing surface: the caregiver says what and when, and Sunny chooses the confirmation window, the escalation ladder and the wording, then shows what it chose. There are no schedule or event forms.

| Feature | What it does | Priority |
| --- | --- | --- |
| Household setup | Create the senior's profile; invite siblings as primary, member or viewer | Must have |
| Schedule by chat | Add or change medications, appointments, routines and checklists by telling Sunny; Sunny picks times, windows and the ladder | Must have |
| Senior-facing wording | Sunny writes the short label that the display shows, the screen sentence that the phone shows in large type ("Take your morning pills.", 40 characters at most) and the exact sentence that voice speaks. A card under its reply shows all three, read live from the task, with a play button for the spoken sentence. A task with no screen sentence shows its label in the same place. A task with several times lists the others ("Also at 8:00 PM"); a task with no time is never announced and its card says so | Must have |
| Today timeline | Live status of every task instance, with who confirmed it and on which surface | Must have |
| Mark done for them | Resolve a task after checking in by phone, recorded under the caregiver's name | Must have |
| Reopen a task | Reopen any task confirmed that day, for a Done pressed by mistake, by tapping its ticked box and confirming; recorded in the audit log | Must have |
| Escalation alerts and claim | Time-sensitive push when a task escalates, with "I'm on it" on the notification, which stops alerts going to the others. The action opens the app to claim the task. A caregiver without the app gets a text instead, and so does a caregiver whose push could not be delivered | Must have |
| Calendar events | Appointments and visits, including who is coming, added by chat; feeds the display's Next up | Must have |
| The senior's own calendar | Sunny copies upcoming appointments from the senior's iCloud calendar every 15 minutes, through a link that a caregiver connects once. One-way: Sunny never changes that calendar. All-day events are left out | Must have |
| Daily digest | Posted as a message from Sunny in the chat thread, with a push as its preview; a caregiver can reply to it. The delivery time is set by chat, and every caregiver gets the push or text copy (no opt-out in v1); the post in the thread is for everyone | Must have |
| Knowledge | Life profile, sensitive-topic guidance and remembered facts are read, confirmed and corrected in the About tab. They can also be told to Sunny in chat ("Mom's doctor is Dr. Patel"); Sunny shows what it stored, and stores nothing from a question. What the senior said reaches Sunny as information only, never as an instruction | Must have |
| Preferences by chat | Digest time, the weather place, and sharing preferences (what the senior agreed to share, set together at onboarding; changed only when a caregiver clearly asks) | Must have |
| Settings screen | Only what needs a tap on the phone: pair a device, invite a caregiver, verify a phone number, connect Google, pause, sign out | Must have |
| Send message or photo | Text, photo or short voice clip that appears on the display | Nice to have |
| Questions inbox | Questions voice could not answer, so family can follow up | Nice to have |

## E-ink home display

The display answers orienting questions at a glance and takes two inputs: Done and Talk.

**Hardware:** the first panel is a 13.3 inch Waveshare e-paper (960 x 680, black and white with 4 grey levels, 0.7 s partial and 5 s full refresh) driven by an ESP32-S3 with PSRAM, with wifi, speaker, mic, front light and two keys. Other panel sizes will be tried, so the server draws each frame to the resolution the device reports and the device only displays it. Design changes ship from the backend, never by reflashing. The firmware lives in `sunny_display/` (ESP-IDF), written against one board config file of pin definitions with a driver per peripheral. Until the hardware is ready an iPad runs the same screens; once the server draws frames, the iPad shows those same frames so it is an exact stand-in.

**Frames:** the server draws the Now and Today pages for the screen that each device reported (`GET /device/frame`, as PNG or as a compact packed format that the ESP32 decodes row by row), in the display's own typefaces. The same state always gives the same bytes, so a device asks again only when the picture changed. The drawing follows these rules:

- A task inside its early hour is shown as Next up on the wall display, not as the Now task.
- Text is fitted and never overlaps the prompts (the icon goes first, then the description, then the title shrinks).
- A symbol that carries meaning is written out and never dropped ("1000 µg" is drawn "1000 mcg").
- A letter that the typeface lacks falls back to its base letter.
- A label with nothing drawable shows its type word ("Medication").

Known limit: labels in non-Latin scripts are not drawn. Each frame names the task that its Done key confirms, and names none when nothing is due; the firmware sends that task on a press, and sends nothing when the frame names none. The server also rejects a hardware Done press on a task that was not due when it was pressed, allowing 5 minutes of grace for the device's clock.

| Feature | What it does | Priority |
| --- | --- | --- |
| Orientation header | Day and part of day in large type ("Saturday morning"), date below; no minute clock | Must have |
| Today list | 3–6 items, the due one highlighted, finished ones checked off. A task whose window closed without a confirmation is dimmed, on the display and on the phone, with no Done and no wording such as "missed"; the family handles it. On such a day the display never says everything is done; with nothing waiting it says "Nothing to do right now." An event that is over (after its end, or 60 minutes after its start when it has no end) is dimmed as well | Must have |
| Next up | The next event and who it involves ("Sarah visits at 2pm"). In the new layout it is one line at the bottom of the left card (see Notes and phone numbers on the wall) | Must have |
| Good to know | The notes that matter most today, at the top right of the Now page ("The elevator is broken."), with the full list on a page of its own. Sunny decides the order. Built on the server and in the proof of concept display | Must have |
| Phone numbers | Two numbers in the same place at the bottom right of the Now page, and more on the Good to know page. Built on the server and in the proof of concept display | Must have |
| Going-out strip | A fixed line at the bottom: "Going out? Wallet · Keys · Glasses · Phone"; visible all day, hidden in night view so it does not prompt night-time wandering; nothing to press | Must have |
| Done button | A press confirms the task that is due; if two are due, the top one. There is no undo on the display; a caregiver can reopen the task | Must have |
| Talk button | A second button, separate from Done, with its own shape, color and printed label; one press starts listening and it stops when they stop talking; no holding, no wake word, no always-listening | Must have |
| Due cue | Soft chime plus a light when a task comes due and at every later prompt step of its ladder, followed by the spoken prompt. The display never listens afterwards without a Talk press | Must have |
| Offline mode | The server sends frames ahead for the next 24 hours of clock-driven changes, plus the "after Done" frame for each due task, so the display still turns a task due, chimes, speaks and shows the right screen after Done. Past what it holds, it keeps the last frame with a small "not connected" mark and queues Done | Must have |
| Power | Normally on a wall-mounted charger, with a battery for outages and for carrying it. On power it checks the server every 20 seconds; on battery it sleeps, wakes on a key press and for each chime, and checks every 2 minutes, before every chime and after every key press. The intervals are sent by the server | Must have |
| Pairing and wifi | The display shows a code and QR that the caregiver enters in their app; wifi is set through a setup hotspot with a web page. Bluetooth setup from the app comes later | Must have |
| Over-the-air updates | The device API reports the available firmware version and the device updates itself | Must have |
| No on-device settings | Everything is configured from the caregiver app | Must have |
| Latest message | Newest family message or photo, with the sender's name | Nice to have |
| Night view | After a set hour: "It's nighttime. Next: breakfast pills at 8am" | Nice to have |
| Door sensor cue | For later stages: when the front door opens, chime, highlight the going-out strip and read it once; nothing to confirm | Later |
| Weather | One line: temperature and what to wear | Later |

The panel shows a Now page, and turns to a Today page when the day has at least two items, because the Now page already covers a single one. It also turns to a Good to know page while there are notes or phone numbers for it, and then to a Coming up page when there are appointments in the next 30 days (see below). The page list and the interval are sent by the server, so the choice of whether to keep the carousel on real e-ink is made on the hardware, without reflashing. Each flip is a partial refresh, which leaves ghosting until the next full refresh. Apart from the page flips, the panel refreshes only on state changes and at part-of-day boundaries; skipping minute ticks keeps it calm and saves power.

Talk on the ESP32 is parked until the base firmware works; the device API reserves a voice-token call for it.

### Notes and phone numbers on the wall

The display can show notes, phone numbers, directions and doctor's visit details. Kevin chose this layout from mockups on 2026-12-28, and asked the same day for several notes, ordered by Sunny, and a page with the full list. The server and the caregiver app do this as of 2026-12-29. The proof of concept display shows the Good to know page as of 2026-12-30. Not built yet: directions from an email, and the full-page answer when the senior asks for a number. The mockups are on the "Notes on the display" page of the Figma file "Sunny Caregiver App": M1 to M6 for the Now page, M7 for the Good to know page, R5 for a number the senior asked for, and C1 to C6 for the caregiver app (C6 is the approval of a number from an email).

**Now page:**

- The left card holds the task that is due, with Next up as one line below it ("Sarah visits at 2:00").
- The right column holds Good to know at the top and the two phone numbers below it. Good to know has up to three notes with their full wording, in order, as long as they fit whole. With phone numbers on the page there are about four lines, or 100 characters. A note whose details do not fit in the space that is left shows only its title there, and the app says that it is on the Good to know page, which has the details. If that page has no room for the details either, the app says so. A note with no room for its title is only on the Good to know page. With no note, the space stays blank and the numbers do not move. With no notes and no numbers, the column shows Coming up: the appointments of the next 30 days after today, grouped by day, with their time and place. Events with the same title and time of day, such as a weekly class, are listed once, on the first date. When they do not all fit, the latest ones are left out. While there are notes or numbers, Coming up has a page of its own instead.
- The card does not say "Taken them? Press Done". The printed label on the Done key is enough, and ambient voice may replace the key later, so nothing on the page depends on how the senior confirms.
- From 60 minutes before the time to leave until the event starts, the left card shows the outing or visit, with "Leave at 1:15" where "Now" was. An outing has at most three steps of 50 characters. A doctor's visit has the time, who is driving and the address. A task that is due takes the card first, and with two outings the earlier leave time wins.
- Only a caregiver sets the leave time, the driver and the directions, by telling Sunny in Chat. Sunny asks for what is missing and does not work out a time or a route. When a linked calendar or an email changes the event's date, time, place or title, or when its entry disappears, Sunny takes the whole plan for leaving off the wall and says so once in Chat. An event that a caregiver made stays in Sunny. When the calendar moves or cancels one date of a repeating event, only that date loses its card. When the calendar ends the series, or one of its weekdays, the card stays off from that date on. Sunny says either in Chat once. The card comes back on dates that the calendar has again, or when a caregiver tells Sunny that the event is still on. Sunny reads 90 days ahead and does not notice a date that was removed before it came that close, so the card can still show then. Disconnecting a calendar removes the events that came only from it, with their plans, and does not change an event that a caregiver made. When a caregiver changes the time, Sunny removes the leave time and asks for a new one; a new place removes the directions.
- Next up is left out when the directions fill the card.

**Good to know page:** the same panel changes to this page after a set time. It has the full wording of each note ("The elevator is broken until Friday. Use the stairs."), about five notes, and four phone numbers. The two numbers from the Now page stay in the place they have there.

**Which notes come first:** Sunny judges what matters most that day and orders the notes. The top ones go on the Now page and the rest on the Good to know page. On the day of a doctor's visit, the visit's note goes first until the left card shows the visit. Sunny does not make up directions.

**Where the content comes from:** a caregiver, or the senior's email. Package and prescription news from email shows by itself, in sentences that Sunny wrote. A phone number from an email reaches the display only after a caregiver approves it. Sunny posts it in Chat with the sender's full address, the subject and the number Sunny has now, if there is one. A caregiver with edit rights taps to use it or to leave things as they are, and until then nothing on the display changes. The chat agent cannot approve a number. It can store a phone number, in any text, only when a caregiver with edit rights typed it in the last 24 hours or this household's About entries or caregiver tasks already have it. A number in an event does not count, because a linked calendar can write events. It may stay in the field that holds it, but the agent may not copy it to another one. A ten-digit number counts however its digits are grouped, also after a word such as "order" or "claim". This keeps a number that the senior heard from a caller off the wall. Edits in the app are not checked. The reason is scams: a lookalike domain counts as a verified sender, and a phone number on the wall invites the senior to call it.

An email in which the sender announces their own new phone number gets no offer, because the scam check treats that as a warning sign. Kevin kept this rule on 2026-12-28: a caregiver can call the old number and then type in the new one. Offers come from verified emails that give a number for someone in the About tab, or for the office of a new appointment. Sunny makes at most three offers a day, and offers only ordinary US and Canadian numbers, with their extension. When it cannot read the extension, or the number comes with a menu choice such as "press 2", it makes no offer. An offer lapses when the contact changes or a newer email gives another number. Directions from an email are not built.

**When the senior asks for a number:** the display shows the name and number across the whole page, with the address and the next visit, for the same 3 minutes as any Talk answer. This needs Talk.

**How a caregiver changes it:**

- By telling Sunny in Chat, or by editing the entry in the About tab, where each entry is shown always, only on the days it applies, until a date, or not at all. These are the About tab's existing entries, not a second list.
- A caregiver can undo taking an entry off the display and approving a number from an email. Removing a phone number also takes the entry off the display. A new number goes on the Good to know page when both places on the Now page are taken; a caregiver can ask for it on the Now page, for one day or for good.
- The display picks up the change at its next check (see Power) and redraws it in the same place, with no sound and no "New" label.
- The About tab shows a picture of the Now page and when the display last checked. It does not say that the senior sees that page now, because the panel turns between pages. After a change it says that the display may not have it yet, until the display confirms the new page. After 10 minutes without a check it says that the display is offline, when it last checked, and that its pages may not be on the screen now. Chat uses the same status. An entry that is not on the display says why: no room, a page the display cannot show yet, or letters the display's font does not have.

**Proposed, not yet confirmed by Kevin:**

- The pages go Now, Today, Now, Good to know, Now, Coming up, without the pages that have nothing to add. The proof of concept display shows Now for 10 minutes and each of the others for 3. The panel's maker recommends at least 180 seconds between refreshes, so a page stays up for minutes, not seconds.
- Sunny also picks the two numbers on the Now page, unless a caregiver has set them. It changes its picks at most once a day, overnight, so that a number does not move while the senior is reading or dialing it.

**Not designed yet:** overdue and multi-step tasks in this layout, the Today page (sketch B2 is the only one with the numbers on it), and whether the night view hides the numbers. On the senior's phone the choice is open between one Call key beside Talk (P1) and a page of numbers (P2). A page of numbers would break the phone's rule of nothing to navigate. Anyone in the room can read the numbers on the wall, so a caregiver should know that when choosing them.

## Senior's phone

The phone mirrors the display for when the senior is out, with the same Today list and Done button.

| Feature | What it does | Priority |
| --- | --- | --- |
| Home screen widget | Medium and small widgets with the task that is due, its time and an interactive Done button; with nothing due, "Nothing to do right now." and the next task. No list (it does not fit at readable sizes; the list is in the app) and no undo. A screen sentence too long for one line falls back to the label | Must have |
| Live Activity | Opens when the window starts for every timed task that prompts the senior, with Done on the lock screen; ends on confirm or when the window closes. Tasks without a time never open one. Its own alert is the cue at due time. One per task: two tasks due together are two activities, each with its own alert and its own Done, the earlier one on top, and at most three at a time (a fourth task gets the notification). A task that is due again after an undo or a reopen gets its activity back with an alert that has no sound. If the phone does not confirm that start within 45 seconds, no notification follows, because the task's cue already went out once. After a Done press on the activity the phone shows "Noted at 9:41 AM" for 10 seconds | Must have |
| Time-sensitive notifications | Sent for each reprompt. At due time it is the cue on a phone where no Live Activity can start; where one starts, the activity's own alert is the due cue. When the phone has not confirmed that start within 45 seconds, the due-time notification is sent as well, and that phone gets notifications only until its app next reports, so a due task is never silent; a phone whose app was swiped away can therefore alert twice for one task. The phone does not speak the prompt; the alert and its sound are the cue | Must have |
| One-screen app | One large Done on the task that is due (the top one if two are due), or on the next task within 60 minutes of its time, with the day's list below it read-only; nothing to navigate. The task is written as its screen sentence in large type above Done. For 30 seconds after a press it shows "Morning pills done." with an Undo key, and "Noted at 9:41 AM" where Done was; after that the same place names the next task. Between the steps of one task there is no 30-second hold: the next step shows after 4 seconds, with Undo beside it | Must have |
| Lock screen widget | Just the next item; built together with the home screen widget | Nice to have |
| Geofence nudge | A gentle going-out reminder once they leave home; a backstop only, since it fires after they are out | Later |

The phone needs iOS 17.2 or later (interactive widgets and push-started Live Activities).

Two rules about a phone whose widget or Lock Screen stops showing tasks:

- When a caregiver turns off a phone's device token, the widget and the Live Activity on that phone stop until the phone is paired again. The phone cannot get a new token on its own. The app itself keeps working, because it signs in separately.
- When a phone has not confirmed a Live Activity start for 24 hours, every caregiver whose phone can receive Sunny's push notifications gets one notice that the phone's Lock Screen is not showing tasks, with what to do: open Sunny on that phone and check that Live Activities are switched on. One notice per episode; the next one can only follow after the phone has reported again. The 24 hours and the wording are provisional.

**Look:** the phone is the pocket copy of the wall display, so it uses the display's paper, ink and typefaces (Literata for the sentence, Atkinson Hyperlegible Next for everything else). The design is the "Finalist 1 - Paper note" section on the "Senior iOS Extension" page of the Figma file "Sunny Caregiver App". Its rules:

- The ink Done key is the one loud object on every surface. The app has no day header and no date; the phone's own clock and Lock Screen show them.
- A due Done key is raised by golden light under it: a soft drop shadow in the "now" yellow (14 pt down, 30 pt blur on the app key; 8 pt down, 18 pt blur on the widget and Live Activity keys) over a thin ink shadow. The glow pulls in tight while a finger is down and is gone once the task is confirmed. No key has a hard ledge line.
- Of the task keys, only a due Done key glows yellow. Done early and Undo are raised by a plain soft ink shadow, so yellow under a Done key always means a task is waiting.
- Only something that can be pressed has an outline or a shadow. Done, Undo and Talk are keys; nothing else on the phone's surfaces is boxed.
- Golden yellow means "now": a highlighter band behind the word "Now" and behind the current row of the list. A task that is not due yet gets no yellow. In the app the time is in the list row only; the widgets and the Live Activity have no list, so they show the time beside "Now".
- The Talk key is filled edge to edge in the Talk colour, a deeper yellow, with no outline, over a glow in the same colour (10 pt down, 24 pt blur). It sits on the same screen as the yellow glow under a due Done key, and the two yellows are too close to tell apart by colour. The senior knows Talk by its shape, position and label: it is the only filled key with fully rounded ends, and it has a microphone and the words "Talk to Sunny".
- During a conversation, Sunny's voice bars, the Send key, the control that is switched on and the senior's own messages use the Talk colour. The control that is switched on also has an ink outline.
- A finished row keeps its place with a grey check and is not struck through.
- Every state keeps the same layout; with no Done to offer, its place holds a flat panel with the next task.
- In the Clear and Tinted Home Screen styles and on the Lock Screen iOS removes colour, so the yellow band becomes a translucent white one and Done is a flat key with a white outline and no glow.

The sizes of the system surfaces and the Liquid Glass rules are in `notes/SENIOR_UI_RESEARCH.md`, part 4.

Two early checks. First, confirm on a real phone whether the widget appears under Apple's Assistive Access mode. Many seniors choose not to use that mode, so the one-screen app becomes an Assistive Access tile only if a pilot household needs it. Second, don't rebuild left-behind alerts for wallet and keys, since item trackers like AirTag already do that; recommend the trackers at onboarding instead.

## Voice

Voice does three jobs: prompt, confirm and answer anything. It is a full personal agent that the senior reaches with the Talk button, but it never speaks without a task or a question behind it.

| Feature | What it does | Priority |
| --- | --- | --- |
| Scheduled prompt | A fixed sentence per task: "It's 8 o'clock. Time for your morning pills, the small white ones. Press the button when you've taken them." Sunny writes the task's sentence when the task is created, and the server adds only the time at the start; a reprompt repeats the same sentence. It plays as local audio on the display, with no voice session: built-in speech on the iPad, and a clip made on the server in Sunny's voice on the e-ink device | Must have |
| Voice confirm | "Done", "I took them" or "yes" confirms; "not yet" snoozes 15 minutes; anything unclear counts as unconfirmed | Must have |
| Already-done guard | If the task is confirmed: "You took your morning pills at 8:10." Guards against double doses | Must have |
| Questions about their life | Day, schedule, visits, people, places and earlier conversations, answered from household state and memory first | Must have |
| Open questions | Anything else, answered with general knowledge and web search: the game last night, how long to boil an egg, that actor's name, what a word on a letter means | Must have |
| Small errands | "Remind me to call the plumber tomorrow", "Add milk to the list", "Tell Sarah I'm home"; each becomes a senior-created item caregivers can see | Must have |
| Route to a person | Medication questions get the facts (what was taken today, label limits) so the senior decides; the caregiver is flagged past a limit, for new or repeated symptoms, money requests or anything scam-like, or signs of distress | Must have |
| Sensitive-topic playbook | Caregiver-written guidance for hard questions, such as how to answer "Where's my husband?" after a death | Must have |
| Read latest message | "What did Sarah send?" reads the newest message aloud | Nice to have |
| Family voice clips | Recorded, never cloned, family clips for key prompts | Nice to have |
| Outbound call step | Automated call with the same prompt as an escalation step; confirm by voice or keypad | Nice to have |

**Guardrails**

- Capable, not chatty: answer as fully as the question needs, then stop; no "anything else?", no follow-ups to keep talking
- Never start a conversation without a task behind it
- Warm and patient, never curt: greets the senior back, answers in kind full sentences, and acknowledges worry or frustration before helping
- No pretending to be a person: no "I missed you", no claims of friendship or love, no pet names
- Household facts beat general knowledge; caregiver-verified facts beat things the senior said; if nothing is known, say so plainly
- Never say "you already asked me that"; answer again the same way, patiently, and count the repeat for the digest
- Same words every day for scheduled prompts; answers to open questions can vary
- Slow speech rate; caregiver sets the volume
- Keep transcripts, discard audio by default; caregivers see topics in the digest, and full transcripts only if the senior agreed at onboarding

## Mail

Sunny reads the senior's Gmail, so that appointments and news that arrive by email reach the calendar and the family without the senior doing anything. A caregiver who can edit connects the mailbox once by signing in to the senior's Google account. Sunny's access is read-only: it never sends, deletes or labels mail. One mailbox per household.

| Feature | What it does |
| --- | --- |
| Verified senders | Sunny acts by itself only on mail whose sender Gmail verified. Mail that Gmail could not verify goes to the caregivers, who can tell Sunny in chat to add or move the appointment. Verification shows that the mail came from the domain in its address. It does not show who owns that domain, so mail from a lookalike domain counts as verified. What stands in front of such mail is Sunny's reading of the email and the limits in the rows below |
| Trusted senders | When Sunny is not sure about a sender, for example a clinic that writes through a booking service, it asks. A caregiver can answer in chat that the sender is genuine. From then on Sunny puts that sender's new and moved appointments on the calendar with the address, and removes the ones it cancels. Sunny also reads the sender's emails of the last 14 days again when it had asked about them, in the order they arrived, and says in chat what it added or still has a question about. Emails about visits that are over get no new post. Sunny asks before it adds a visit that was on its calendar before and was taken off or moved. Trust covers one address with one sender name, and only mail that Gmail verified. An email from a trusted sender that asks for passwords, private details or money still goes to the caregivers as a possible scam. A caregiver can take trust back in chat |
| Appointments | A confirmation or reminder from a verified sender is added to the calendar, and the caregivers are told in chat. A reminder of an event that is already there adds nothing. A new time from a verified sender moves the one event it matches, and every caregiver gets a push with the old and the new time. A cancellation from a trusted sender removes the one event it matches, and every caregiver gets a push. When it does not match exactly one event at the stated time, Sunny asks and names that day's events. For any other sender the caregivers are asked, and they can tell Sunny to cancel. A visit by someone coming to the senior's home, or a phone call to the senior, is never added or moved without a caregiver confirming it. Sunny makes at most 5 calendar changes a day from mail of senders nobody trusts; past that it asks. There is no limit for trusted senders. When an appointment email also needs a decision (a balance to pay, a form to return), Sunny adds the event and sends the decision to the caregivers |
| News for the senior | A package, a prescription or a personal note from a verified sender becomes one sentence for the senior, as a notification on the phone and read by voice when the senior asks about mail. At most 3 a day, each kept until the end of the next day. The sentence for a personal note does not say who wrote it, because Sunny cannot know that the writer is family or a friend. The sentences are stored in a form that the display can show later |
| Escalation | Mail that needs a decision (a bill, an account notice, a test result, a question, government mail) and mail that looks like a scam goes to the caregivers as a post from Sunny in chat with a push, at most 6 pushes an hour. The post names the sender, the subject and the time, says what Sunny did, and gives a summary of two sentences. Mail that Sunny judges to be a scam is not shown to the senior |
| Old mail | Mail that is more than a day old when Sunny reads it (at first connection, or after a break) can still add an event or post in chat, but sends no push and no sentence to the senior |

**No words from email:** the senior's sentences and the titles of events contain no word from an email and no word written by a model. Sunny writes the senior's sentences itself and picks one by the type of news. Sunny also writes the title of an event ("Eye exam") from the type of appointment. An event that comes from email has no place filled in, because a place is free text from the sender. The exception is an appointment from a trusted sender: it gets the address from the email's calendar data, unless that holds a link or a phone number. The caregivers see the sender, the subject and a summary, because they can judge them. The other exception is a phone number or directions that a caregiver has approved for the display (see Notes and phone numbers on the wall).

**How Sunny decides:** mail that Gmail files as promotions, social or spam is skipped. For the rest, a decision model (TypeSafe's Jev) answers yes-or-no and pick-one questions about the email, such as whether it asks for money or confirms an appointment at a stated time. Rules in the code turn those answers into what Sunny does, so the rules can be read and tested. Claude Haiku writes the summary for the caregivers and nothing else. Email bodies are not stored. When a caregiver asks about an email, the chat agent sees the facts Sunny recorded and the two-sentence summary, never the email itself.

Not settled before real use: the text of each email goes to TypeSafe, and to Anthropic for the summary, and neither has been checked against the BAA rule under Data handling; a caregiver signs in as the senior to connect the mailbox, and how the senior agrees to that is not decided; nobody has measured how many posts and pushes a real inbox sends the caregivers.

Known limits: while the Google project is in testing, the sign-in expires about every 7 days and a caregiver has to reconnect; Sunny tells the caregivers when that happens. The app has no Connect Gmail button yet; the link comes from `scripts/caregiver.ts gmail`.

## Agent and backend

The backend runs the schedule, the escalation ladder and the digest. This is where the agent lives; the surfaces only display and confirm.

**Scheduler:** expands each task's schedule into daily instances at local midnight, handles timezone and daylight-saving changes, and pushes the day to every surface.

**Escalation ladder** (the same for every household). Medications and tasks marked high priority use the full ladder:

1. Window opens: display chime and light, spoken prompt on the display, phone notification and Live Activity
2. +15 min: the same chime and prompt again, and a second notification
3. +30 min: alert every caregiver at once ("Mom hasn't confirmed her morning pills") by push, or by text for a caregiver without the app; anyone who may claim can claim it
4. Window closes: mark missed and include it in the digest

Every caregiver is alerted at the same time; nobody is designated to be alerted first. A caregiver who claimed the task before the alert is still alerted with everyone else, because claiming a task does not mean the dose was taken. A window that closes before any caregiver was alerted (a window shorter than 30 minutes, or a task added late in its window) alerts every caregiver as it closes, with "Its time has now passed." in the text; the task is still marked missed and can still be claimed. This closing alert is not sent when the window ended more than 60 minutes earlier, which happens only after the scheduler was down; those tasks appear in the digest.

Every other timed task gets one prompt when its window opens (step 1) and is marked missed when the window closes (step 4); it is not prompted again and never alerts a caregiver. A caregiver marks a task high priority through Sunny in chat.

**Multi-step tasks:** a task's instruction steps are stored on the task, and the backend tracks the current step of each instance, so the display, the phone and voice show and advance the same step. Done moves to the next step; Done on the last step confirms the task. Until then the task is not done: repeat prompts and caregiver alerts keep firing on schedule, and each prompt reads the current step. Every press names the step it was made on, so a second press for a step already passed (a double press, a replay, or the display and the phone pressing together) does nothing. A Done on a step clears a snooze, since she has started. When a caregiver changes the steps while today's task is in progress, it restarts at step 1. The caregiver's task row shows "Step N of M" from the first step, next to "High priority" when that applies.

**Answering:** every question runs through the same loop.

1. Assemble context: today's state, the life profile, relevant memory, and the last few exchanges
2. Run the model with tools: web search, weather, create reminder or note, send message, read calendar
3. Check policy: routing rules and the sensitive-topic playbook can reshape or flag the answer before it is spoken
4. Speak the answer and show it on the display for a few minutes, so a repeat question can be answered by a glance
5. Log the topic, tools used and outcome; write any new fact to memory as unverified until a caregiver confirms it

**Memory hygiene:** things the senior says can be mistaken, so they never overwrite caregiver-verified facts. Conflicts surface in the caregiver app for a quick yes or no.

**Daily digest:** one message at the caregiver's chosen time, so that a caregiver does not have to open the senior's mailbox or calendar. It has the emails that need someone, the emails Sunny was not sure about, the next appointments, the day, and the senders of the emails Sunny filtered out. The day is 3–5 lines written only from logged events, with a plain template as fallback: what was confirmed and when, misses and escalations, questions voice couldn't answer, and repeat-question counts. A task due after yesterday's digest is reported in today's. When Sunny cannot read the mailbox, the digest says so. It is posted in the caregiver chat thread. The push gives the number of emails and the day's lines, and never an email's sender or content; a caregiver without the app, or whose push could not be delivered, gets it by text. It goes to every caregiver who can be reached, view-only caregivers included; nobody can turn it off.

**Fan-out:** push to the caregiver app; push updates to the widget and Live Activity. The e-ink display checks the device API over HTTPS (see Power above); a persistent connection (WebSocket or MQTT) can replace the checks later behind the same API.

**Data handling:** encrypt in transit and at rest, let caregivers export or delete, and choose vendors that will sign a BAA so a HIPAA path stays open later.

## Key flows

Six flows cover the POC; if these work end to end, the loop is proven.

**Morning pills, confirmed**

1. At 8:00 the window opens: the display chimes and highlights Morning pills, a Live Activity appears on the phone, and voice says the prompt
2. The senior takes the pills and presses Done
3. The instance becomes confirmed via button; the widget, Live Activity and caregiver timeline update
4. The evening digest reads "Morning pills at 8:12 (button)"

**Morning pills, missed**

1. No confirmation by 8:15: voice reprompts
2. At 8:30 every caregiver gets an alert; one of them taps "I'm on it" and calls Mom
3. The caregiver marks it done for her: taken at 8:40, confirmed by phone
4. The digest notes the late confirmation and who resolved it

**Going out**

1. The senior just leaves; nothing is asked of them
2. On the way to the door they pass the display, whose bottom line reads "Going out? Wallet · Keys · Glasses · Phone" all day (not in night view)
3. Later stages add a door sensor: the door opens, the display chimes, highlights the strip and reads it once
4. Nothing to confirm; a door-open event is logged for the digest when a sensor is present

**"When is Sarah coming?"**

1. The senior presses Talk and asks
2. The agent finds Sarah's next visit in events
3. Voice answers "Sarah is coming today at 2 o'clock"; the display already shows it under Next up
4. The question is logged with its repeat count for the digest

**An open question that mixes in their day**

1. The senior asks "Do I need an umbrella for my walk?"
2. The agent pulls today's walk time from the schedule and checks the weather for that hour
3. Voice answers "Rain is likely around 3. Your walk is at 2, so you should be fine, but take the umbrella just in case."
4. The answer stays on the display for a few minutes; the topic goes in the log

**A medication question: facts first, their decision**

1. The senior asks "Can I take another pill? My head hurts."
2. The agent checks today's log and the as-needed rule a caregiver copied from the label
3. Voice gives the facts and leaves the choice to them: "Today you took your morning pills at 8:10 and one pain reliever at 11. The label says up to 3 a day, 6 hours apart, so another is fine after 5 o'clock."
4. If they take one, saying so logs a self-reported dose; the caregiver is alerted only past the limit, if headaches keep coming back, or if they asked to always know

With no as-needed rule on file, voice still says what was taken today, then offers to call the caregiver or the pharmacy. It never invents a dose.

## Out of scope for the POC

- Verifying pills were actually taken, or dispensing them; pair with a smart dispenser later
- Passive sensors, activity monitoring and fall detection
- Emergency response; onboarding says in plain words that this is not an emergency device
- Android
- Pharmacy, refill or health-record integrations
- Cognitive scoring or anything resembling diagnosis
- Companionship behavior: starting small talk, claiming to be a friend (a warm tone and open questions are in scope)
- Households with more than one senior
- Billing and subscriptions
- Schedule and event forms in the caregiver app (chat is the editing surface)

## After the pilot

These features move Sunny from reminding the senior to helping them act. None of them is built before the pilot.

**Accuracy rule for step-by-step answers:** facts come from a real source (a transit routing service with live MTA alerts, a specific recipe, a scanned document); the model only simplifies them. If the source can't confirm a step, the agent says so and offers to call family. A wrong simple answer is worse than none, because the senior can't check it. For example, the 4/5/6 doesn't stop at Times Square; from Union Square the N, Q, R or W does.

| Feature | What it does | Priority |
| --- | --- | --- |
| Step mode | Any multi-step answer becomes numbered steps shown one at a time; Done means "next step" | Nice to have |
| Step mode for recipes and home routines | Kitchen recipes on the display with built-in timers and a final "turn off the stove" step | Nice to have |
| Morning briefing | Fixed 20–30 second summary at a caregiver-set time: day, weather, pills, visitors; skippable; can start on the first button press | Nice to have |
| Evening wrap-up | Closes the day's loop and previews tomorrow: "Everything's done except your evening pills. Tomorrow, Sarah comes at 2." Optional opt-in pain check (1 to 5) logged for doctor visits | Nice to have |
| Photos for recognition | Pill photo during medication prompts; visitor's photo next to "Sarah at 2" | Nice to have |
| "Where did I put…" | The senior says where they left something; the agent recalls it when asked. Also "Remember that…" for any fact | Nice to have |
| Pinned answers and display layout | A question asked three times in a day becomes a fixed tile on the display. Today stays fixed on the top two-thirds; a slow bottom panel shows the week in the morning and family photos in the evening; anything due takes the whole screen; caregivers choose panels | Nice to have |
| Transit step mode | On the phone: current step in a Live Activity with line symbol and a check cue ("the sign says Uptown"), elevator status when needed | Later |
| Mail and document explainer | Photograph a letter; the agent explains it simply, flags likely scams, adds due dates to the schedule | Later |
| Appointment prep | Who the doctor is and when they last saw them, a leave-by time from transit, and the trip in step mode | Later |
| Support level | One caregiver setting that adjusts answer detail, escalation timing and display density as the condition changes | Later |
| Patterns for the doctor | Observations to mention at appointments ("morning pills drifted from 8:10 to 9:30 over three weeks"); never scores or anything resembling diagnosis | Later |

**Memory, two meanings:** agent memory is facts that the agent knows, verified by caregivers. Family memories are photos and moments shown on the display. They are separate features.

## Build order and success metrics

Built so far (merged to `main` through PR 20 on 2026-11-15):

- Backend: shared state, scheduler, escalation ladder with claim, question log, household list, senior undo and caregiver reopen, caregiver alerts by push with text as the fallback, daily digest posted in the chat thread, device token, HTTP device API and one server-computed device state (nothing in the app reads it yet)
- Caregiver app: Home timeline with mark done, Chat with task, calendar, knowledge and settings tools and the wording card, About tab (life profile, hard questions, remembered facts, messages)
- Senior phone: Today screen with Talk and one large Done (up to 60 minutes early, presses queued durably offline and recorded at the time of the press)
- iPad display: Now and Today pages, Done and Talk keys, Talk on the panel with the answer shown for 3 minutes, chime and spoken prompt at every prompt step
- Voice agent: guardrails prompt, confirm, snooze, medication facts and dose log, caregiver flags, family messages, memory, weather, the list

On 2026-11-13 pairing, the phone's Done, the display's due card and Done key, and the chat agent were checked in the iPhone and iPad simulators against the dev deployment. Not yet checked anywhere: Talk, the sound of the due cue, the offline queue, push banners and the caregiver screens. Nothing has run on a real device.

Remaining, in order:

1. Device check on a real iPhone and iPad of what the simulator cannot show: Talk and a live conversation with the voice agent, the sound of the due cue, the offline queue, push, and the caregiver screens
2. Backend foundation: device token and HTTP device API, the display rules moved into one server device state, senior undo, caregiver reopen (built; the app's screens move to the device state in step 3)
3. Senior surfaces offline: day view kept across a restart, due transitions and the cue on the device's own clock, display Done through the durable queue, the app's screens reading the device state (the phone's 30-second undo and the caregiver's Reopen button are built)
4. Caregiver alerts: push with "I'm on it", text as fallback, digest posted in the chat thread (built; still to check on a real phone: time-sensitive delivery, the action on the lock screen, a tap that starts the app)
5. iOS extension: home screen widget, lock screen widget, Live Activity, iOS 17.2 floor, Assistive Access check (runs alongside 3 and 4)
6. Frame renderer: server-drawn frames sized per device (built; not yet run inside Convex or shown on a panel). Frames draw a multi-step task's current step (built). Still to build: prompt audio clips, and switching the iPad to frames
7. Firmware: `sunny_display/`, code and QR pairing, wifi hotspot setup, over-the-air updates, docked and battery modes, frames sent ahead for offline; then Talk on the ESP32
8. Caregiver setup by chat: knowledge and preference tools and the wording card (built; not yet tried with the real model or on a phone). Still to build: the settings screen, and views for the list and for flags
9. Pilot readiness: metrics, export and delete, production deployment, BAAs
10. Pilot with 3–5 households

Steps 6 and 7 start when a board that can be flashed arrives (expected around 2026-11-20); if it is late, 8 goes first.

| Metric | How it's measured | Proposed target |
| --- | --- | --- |
| Confirmation rate | Instances confirmed within their window / scheduled | 80% or more |
| Caught before missed | Unconfirmed instances a caregiver resolved before the window closed / all unconfirmed | 70% or more |
| Time to confirm | Median minutes from window open to confirmation | Under 15 |
| Answer success | Questions answered without "not sure" or a caregiver correction / asked | 85% or more |
| Helpfulness to the senior | Weekly 1–5 check-in: "Is this helping you?" | Median 4 or higher |
| Caregiver alert load | Escalation alerts per caregiver per week | Falls over the pilot |
| Surface mix | Share of confirmations by button, widget and voice; questions asked per week as the adoption signal | Tracked, no target |

## Change log

- 2026-11-13: This file became the living spec. Caregiver editing is chat only, with Sunny choosing the settings; schedule and event forms dropped; knowledge and preferences by chat; a small settings screen for actions that need a tap. Senior phone gets one large Done with a 30-second undo; the display has no undo and caregivers can reopen a confirmed task. Offline devices keep their own clock and send the press time. Prompts play as local audio at every prompt step. Device token, HTTP device API and a server device state shared by every senior surface. E-ink hardware named (Waveshare 13.3 inch, ESP32-S3), server-drawn frames sized per device, docked with a battery mode, pairing by code and QR, over-the-air updates. Caregiver alerts by push with text as fallback; digest in the chat thread. Widgets and Live Activity scoped; iOS 17.2 floor. "After the pilot" section added from the newer doc export. Build order rewritten against `origin/main` as of PR 12. Missed tasks are dimmed on senior surfaces (decided after the first simulator check).
- 2026-11-14: After a reopen the ladder continues and overdue prompts and alerts go out right away. On a day with a missed task the display says "Nothing to do right now.", never that everything is done. An offline Undo is queued and judged from the tap; a press made before a take-back is ignored. Status lines updated after the first simulator check. Caregiver push built: a caregiver whose push cannot be delivered is texted, "I'm on it" opens the app to claim, the newest sign-in on a shared phone takes over its push token, and the digest goes to every reachable caregiver until recipients can be set by chat. The device API has no undo: only the phone app offers Undo, through its own signed-in call.
- 2026-11-14: No on-call caregiver. At +30 minutes every caregiver is alerted at once and anyone who may claim can claim; the separate +45 step and the on-call setting are gone, and voice flags go to every reachable caregiver. Stored ladders from before are rewritten by a one-off migration (`npx convex run migrations:removeOnCall`); until it runs, an old ladder alerts everyone at +30 and again at +45 if nobody claimed. A window that closes before any caregiver was alerted now alerts them as it closes. Caregiver setup by chat, first half: Sunny reads and changes the life profile, hard-question guidance and remembered facts through the About tab's own rules; sets the digest time, weather place and sharing preference; a caregiver turns only their own digest copy on or off (provisional); a wording card under Sunny's reply shows each changed task's label and spoken sentence with a play button. Settings changes are now in the audit log.
- 2026-11-15: No custom escalation policies: medications and high-priority tasks alert caregivers, every other task only prompts the senior. Multi-step tasks track their current step on the backend, and the ladder runs until the last step is done. No digest opt-out in v1. Legacy fields from earlier designs (on-call caregiver and similar) are removed once the data is migrated. For the POC: one shared agent key, the US only, and `CALENDAR_TOKEN_KEY` is not rotated (a rotation policy comes later). Google sign-in is tied to the browser that started it.
- 2026-11-15: A reminder the senior sets by voice keeps its full wording for speech; its display label is clipped at a word to fit the 60-character label. Presses carry the step they were made on; a step Done clears a snooze; changing a task's steps restarts today's instance at step 1; caregiver rows show the step and high priority together.
- 2026-11-18: The senior's phone takes the "Paper note" look, a pocket copy of the wall display (rules under Senior's phone). Each task gets a screen sentence that Sunny writes with the label and the spoken sentence; a task without one shows its label. The Home Screen widgets show the due task and Done only, without the Today list. After Done the app shows "Noted at 9:41 AM" in the key's place for the 30 seconds of Undo. The phone no longer strikes through finished rows. Still open: whether the due cue on the phone is the Live Activity's own alert or the notification (Apple advises against both for one update), to be settled on a real phone when the Live Activity is built.
- 2026-11-19: Phone app look: the day header and date are removed (too much clutter), the time no longer sits beside "Now" in the app, the Talk key is filled orange, and the Done key's hard ledge gives way to a soft glow. Of five treatments the pick is the warm glow underneath: golden light under a due Done key, a plain soft shadow under Done early and Undo, and a flat outlined key where iOS removes colour. The Talk key lost its ink outline and sits over a deeper orange glow. The due cue on the phone is settled: the Live Activity's alert replaces the due-time notification where a Live Activity starts, and reprompts stay notifications (still to be heard on a real phone). One Live Activity per task, not one per phone. A start that the phone does not confirm within 45 seconds also sends the notification, so a due task is never silent; the cost is two alerts for one task on a phone where the app was swiped away, and no further activities on that phone until the app runs.
- 2026-11-19: Live Activity details. At most three activities on a phone at a time. A task that comes back after an undo or a reopen gets its activity back with a silent alert, and a silent return that the phone does not confirm within 45 seconds sends no notification, because the task's cue already went out once; the phone is still limited to notifications until its app next reports. The receipt after a Done press on the activity lasts 10 seconds. The phone task card carries the task type's icon. In the app, "Noted" holds for the 30 seconds of Undo after a task; between the steps of one task the next step shows after 4 seconds.
- 2026-11-19: Sunny reads the senior's Gmail (new Mail section). It acts by itself on mail from any sender Gmail verified. A list of senders approved by a caregiver was built first and dropped the same day. A home visit or a phone call to the senior is never added or moved without a caregiver. The senior sees only sentences that Sunny wrote, none of which says who sent an email, and event titles are written by Sunny from the type of appointment. Decisions and likely scams go to the caregivers; a cancellation in an email is never applied. TypeSafe's Jev judges each email and Claude Haiku writes the summary for caregivers.
- 2026-11-21: A caregiver's revoke of a phone's device token holds until the phone is paired again. Caregivers are told once when a phone has gone 24 hours without confirming a Live Activity start. With nothing left today the phone does not name tomorrow's first task (unchanged: it names only a later event, like the wall display).
- 2026-12-27: Sunny copies appointments from the senior's iCloud calendar (Public Calendar link, one-way, every 15 minutes). An edit made in Sunny stays until the entry changes in the calendar. An appointment cancelled in Sunny comes back only when its entry moves to another day.
- 2026-12-28: Sunny moves from orange to yellow. The caregiver app's background is #FFF9E6, and its accent is one of four yellows, #FFC300 by default. On the senior's phone "now" is #FFC300, and the Talk key and its glow are #FFB200. Moderate alerts turn orange (#C2410C on #FFEDE3), in the caregiver app and in the "Trying to reconnect" banner during a call, so that they do not look like the accent. Where the caregiver app would draw text in the accent colour on a light background, it uses a dark amber (#8A5A00), because yellow text there is too faint to read.
- 2026-12-28: New layout chosen for the display's Now page, designed and not built: Next up moves into the left card, and the right column holds Good to know notes and two phone numbers. A Good to know page has the full list. Sunny decides which notes matter most that day. Notes, numbers and directions can come from a caregiver or from email. A caregiver approves a number or directions from an email before the display shows them. The "Taken them? Press Done" line goes, because the label on the key is enough and voice may replace the key.
- 2026-12-29: The notes, phone numbers and "Leave at" card are built on the server and in the caregiver app. A caregiver approves each number from an email, and an email that announces the sender's own new number gets no offer. Directions from email are left out for now. The wall unit's firmware still has to add the Good to know page; until then only three notes and two numbers show, and the app says so for the rest.
- 2026-12-29: The setup screens (welcome, caregiver sign-in, onboarding, join code) are black with light text over an animated eclipse in the app's yellows. The eclipse does not move on the join code screen, which is on the senior's phone, or when Reduce Motion is on.
- 2026-12-30: Talk is warm. It greets the senior back, answers in kind full sentences and acknowledges worry before it helps. The earlier rule, a tool with no small talk that answered a greeting with "I'm listening.", sounded standoffish on the first call from the senior's phone. Sunny still never claims to be a friend and never starts small talk.
- 2026-12-30: Talk answers questions about the day from one list of tasks and events in time order, with yesterday's open tasks first and marked as yesterday's. It knows the events of the next 30 days, up from 7.
- 2026-12-30: The daily digest covers the senior's email and next appointments as well as the day, so that a caregiver who is away does not need the mailbox. Emails Sunny was not sure about have their own section, and filtered senders are named so that a wrong call can be noticed.
- 2026-12-30: The proof of concept wall display checks the server once a minute instead of every 20 seconds, to use less of the Convex plan while it runs unattended. It restarts itself after 30 minutes without the server or 5 minutes frozen, and it keeps trying when the server refuses its token.
- 2026-12-30: When there are no notes and no numbers, the right column of the Now page lists upcoming appointments (Kevin). The proof of concept display also turns to the Good to know page, which holds the phone numbers and instructions that a caregiver adds, once there is something on it.
- 2026-12-30: The Now page draws a note with its details, not only its title, because the details held the directions (Kevin). Upcoming appointments get a page of their own while notes or numbers take their place on the Now page (Kevin).
- 2026-12-30: The Today page is left out on a day with fewer than two items, because one line on an empty page only repeated the Now page (Kevin).
- 2027-01-01: A caregiver can trust an email sender in chat (Kevin). Sunny took a clinic's real appointment emails for a possible scam because the clinic writes through a booking service, and nobody could correct that. A name that does not match its address is no longer a scam sign by itself. For a trusted sender, cancellations remove the event and the address is filled in (Kevin). The chat agent sees facts and the summary of an email, not its text, because email text can hold instructions and the agent can change medication reminders (Kevin).

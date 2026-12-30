# Changelog

Notes for released versions of Latex4All.

**This file is load-bearing.** When CI builds a release tag it pulls out the
section matching that version and uses it for both the GitHub release body and
the notes shown in the app's update dialog. If the section is missing or empty
the build fails on purpose, so a release cannot ship with placeholder notes.

Test-channel builds use the `## [Unreleased]` section below as their notes,
so keep it current as features land; only if it is empty do they fall back to
the commit subjects since the last stable release.

**Entries are for users.** A change earns a line here if someone could notice
it: a new feature, or a fix to something that was broken for them. Describe the
symptom, not the plumbing — "updates stopped being offered" rather than which
URL changed. Branch layout, CI, refactors and tests belong in commit messages.

Write entries under `## [Unreleased]` and rename it to `## [x.y.z]` when you
tag.

## [Unreleased]

- A new app icon: a page with a pen nib. On the Mac it follows the Dark,
  Tinted and Clear icon styles. Settings → Appearance → App icon offers four
  more colors.
- Many themes have a faint texture on the side columns: paper grain, scan
  lines, a drafting grid, a film strip and more. Settings → Appearance →
  Texture turns it off.
- A new theme under Thematic: Ocean Drive, neon pink and teal on a night sea.
- The Gradient background's colors, angle and strength are kept for each
  theme. Reset to theme goes back to the theme's own.
- Selected and hovered buttons in the side columns show clearly in every
  theme; on the light themes they were hard to see.
- Mac: the window's buttons stay centred in the bar at the top at any
  interface size.
- The side columns, sidebars and header rows stand apart from the page and
  from each other in every theme, with or without the Gradient background.
- The AI chat sits under the editor instead of covering it: the code makes
  room, and you can drag the top edge to resize it. Folded, it's just the
  message box. ⌘J (Ctrl+J) shows or hides it from anywhere, and Esc in the
  message box folds it. Your last message pins as one line at the top only
  when you scroll back up, so a long message no longer hides the reply.
- While Claude runs a command, the chat says what is running and for how
  long, instead of "Thinking…". Past half a minute it says the job is still
  going (database queries can take minutes) and, when the command prints only
  at the end, that its output comes then. A command's row opens while it
  runs, to read it whole. Folded, the chat keeps one line of this status.
- The Gradient background now works on the retro themes, washed in each
  theme's own band colors.
- Ten new themes under **Thematic**: Blueprint, Chalkboard, Library,
  Darkroom, Newsprint, Riso, Bauhaus, Handheld LCD, Nautical and Desert.
- iPad: menus follow Settings → Appearance → Menus (clear, frosted or
  solid), and the retro and thematic themes show their colored bands at the
  top of the menu on the left.
- Planner: a heading stays in the list with no tasks under it, and has its
  own Add task box. A task can last several days, like a conference: give it
  a start date under **Starts**, or type "ICIS 13-16 dec" or "del 13 al 16
  de diciembre". It shows on each of its days in the calendar and in Today
  while it runs.
- Reading: bookmarking a page puts the paper under Now reading. The Reading
  page filters by kind: papers, books, theses and so on, from Zotero.
- Pages in the reader show sooner: a quick picture first, then sharp.

- Notebooks on the Mac and Windows: **Notebooks** in the menu on the left
  lists every notebook, including those written on the iPad. To write beside
  a paper, turn on **Notebook** in the bar above Library & Vault. Write with
  the mouse, trackpad or a pen tablet; ⌘Z and ⌘⇧Z undo and redo; hold ⌘ and
  scroll, or pinch, to zoom.
- Notebooks written on another device are no longer deleted by a computer
  that doesn't have them yet.
- Find in a paper: the reader's Find button (or ⌘F in the PDF) marks every
  match and lists them with their pages.
- Contents in the reader's bar lists a paper's sections when the PDF has
  them.
- Clicking a citation such as "[12]" or "(Rossman, 1998)" shows its entry
  from the paper's references, ready to add to read.
- Define and Translate for text selected in a paper. Translate sends the
  text to MyMemory, a free online service.
- Gentler reading: pages in the app theme's colors, with Warmth,
  Brightness and Contrast settings.
- The Gradient background can take your own colors, angle and strength.
- The app starts faster, and large projects open faster.
- Shared projects sync faster: only the files that changed are read again.
- Settings → Updates: go back to an earlier version if an update broke
  something.
- A project already open in one window is brought to the front instead of
  being opened again in another.
- Windows: project history works in folders with very long paths.
- Planner timeline: a date moved across the night the clocks go back no
  longer lands a day early.
- Linked devices: a device on an older version no longer resets settings it
  doesn't know about.
- Bug reports no longer include share links' keys, passwords, keys, email
  addresses or your user name from file paths.
- Shared projects keep working if the Latex4All server moves to a new
  address.
- Planner: project names show in full again, wrapping when long; the flag
  and deadline sit on a line under the name.
- The bar across the top of the window, the header rows and the formatting
  bar each have a shade of their own in every theme, with or without the
  Gradient background, so they no longer run together.
- Writing view: the formatting bar and the PDF toolbar have a shade of their
  own, with clearer lines between bars and between groups of buttons, and
  each group of formatting buttons has its own color.

## [3.1.1] - 2026-12-05

### Fixed

- Planner: the projects' flags, dates and task counts line up in columns,
  whether or not a project has a date or a priority.
- Today, Next 7 days, All tasks and Completed: each task's list, repeat
  and date line up from row to row.
- Writing view: the formatting row, the PDF pane's toolbar and the
  sidebar's Files header are the same height, so their lines meet, also
  with tabs open in the PDF pane.

## [3.1.0] - 2026-12-05

### Added

- Planner: your own lists can have an icon (conferences, travel, teaching,
  lab, funding and more) and one of twelve colors. Right-click a list to
  pick them.
- Chat: your last message stays pinned at the top while you scroll
  through the reply. Click it to go back to it.
- Planner: finished tasks can be marked Delegated, Superseded or Dropped,
  and say how many days late they were. Completed shows how many were on
  time.
- Reading: lists show which papers are still **To get** (no PDF yet).
  Right-click one and choose **Get the PDF**: the app finds a free, legal
  copy (open-access journals, repositories, preprints) and attaches it in
  Zotero. Click **To get** above the list to see only those, and
  **Get free PDFs** to fetch them all. With no free copy, **Look for it** opens the
  paper's page, through your library's proxy if you set one in
  Settings → Zotero.
- Planner: tasks can have a time, or a time span, for meetings. Set it
  under the calendar in a task's date, or type it ("Meeting with Joan
  friday 10:00-11:30", "3pm", "a las 12"). The calendar's week shows the
  day by the hour: drag a task to an hour to move it there. Timed tasks
  come first in Today and export to your calendar app at their time.
- Planner: extend a deadline instead of just changing it (+1 day, 3 days,
  1 week, 2 weeks, 1 month, or a date), from a task's right-click menu or
  its panel. The task remembers how many times and its first date.
- Reading: select a citation in a paper ("(Rossman, 1998)", "[12]") or its
  reference and choose Add to read to put the cited paper on a reading
  list, with a line on why you want to read it. The app finds it in the
  paper's reference list and looks it up online for its exact title,
  authors and year. With Zotero connected, it goes into Zotero too. A
  paper's note shows under it in the list; right-click to write or change
  it.
- Library: papers show how many pages they have.
- Vault: links between a paper and a note are thicker the more passages of
  the paper the note quotes, and linked notes are listed by it, with the
  count, so the papers an idea draws on most come first.
- Vault: unlink two notes from the right-click menu of a linked note (in
  the list or on the map). Links written in a sentence stay as plain words.
- Vault: a Tree view of a note's links, the note on top and the notes it's
  linked with below it, level by level.
- Linked devices: projects arrive with their files and tasks, and their own
  names, without opening them first, and keep syncing in the background. Project cards say "Shared" for projects shared with people
  and "Synced" for those on your devices, with how the last sync went;
  click it to sync that project now, or use Sync now in Settings → Sharing.
- Linked devices: a progress bar shows while projects sync; projects that
  arrived as "Shared project (n)" get their real names; a project's priority
  flag and deadline show on the home screen as soon as its plan arrives;
  project types (Article, Thesis…) are the same on all your devices.
- Linked devices: with a cloud folder chosen as storage (Settings →
  Sharing), a project already inside it is used where it is on the other
  computer instead of a second copy. Without one, each computer gets the
  app's own copy and other cloud copies are left alone.
- Linked devices are replicas: everything Latex4All keeps (settings,
  favourites, home-screen folders and custom types, bookmarks, the dock,
  vault and Zotero settings, the reading queue, each project's layout…) is
  the same on each, with folders translated to where they are on each
  computer. Only what belongs to one computer stays its own (its window
  size and zoom, where new projects go, sign-ins).

- Settings → General: whether the app, the Library and the vault
  open where you left off or fresh, or "Start fresh every time". The vault
  beside a project opens on the project's note (or the whole vault if it has
  none); the Library's vault opens on its main page after a restart and
  where you left it while the app is open, each keeping its own place.
- Settings are grouped (General, Writing, Research, AI, Sync) and named
  as in other apps: General, Spelling, PDF viewer, Tools, Planner, Zotero
  notes, Accounts, Usage, Sharing and Devices.
- Home screen: a Sync button beside the search syncs your devices now.

- Plan.md is protected: it no longer shows among the project's files, and
  Latex4All keeps a copy of each project's plan, putting the file back if
  it's deleted outside the app (taken for a stray file).

- Timeline: tasks are easier to read and take less room. Each one is named
  beside its dot, in rows so names never overlap, starting on the section's
  own line when there's room; a section's date shows beside its name ("due
  27 Feb"); only tasks with no room left show as "+4 more". Tasks:
  Compact (the default: one line a section, tasks without room for their
  name shown as dots at their dates, named on hover), Full, or Off, so the
  timeline itself stays the main thing.

- Settings → Sync (beta): shared projects can also sync directly between
  computers. Choose where changes wait while your collaborators are
  offline: the Latex4All server, a cloud folder you already use, this
  computer, or your own server. Asked the first time you share a project.
- Settings → Sync → Link another device: your computers get the same
  projects, Planner lists and PDF highlights, and keep them in sync. Show a
  code on one, type it on the other.
- Share: a much shorter invite link (latex4all://join/…) that opens
  Latex4All when clicked, and as a QR code. Older links still work.
- Share: "Get a code to type instead" gives a short code (like
  K7QM-3XRP-9TWD) for the invite, to type or read out. It works for 24 hours.
- Shared projects open on the .tex file the person who shared it last
  edited (for a thesis in several files, the chapter they're working on).
- Timeline: the scale changes as you zoom, from years and months to weeks
  and single days (weekends shaded, today marked), with the larger unit
  above. Zooming keeps your place; Today scrolls to today.
- Timeline: periods in rows of their own where they overlap, each with its
  name and dates (no icon at the end); milestones with an icon and color of
  your choosing; names that never overlap; dated tasks named under the
  line; zoom (−, Fit, +, or ⌘ and scroll) on a project's timeline and on
  every project's.
- The app opens where you left off: the part you were in (or your last
  project, if you were writing), the Library on the paper and project you
  had open, the vault on its note.
- The app opens where you left off: the part you were in (or your last
  project, if you were writing), the Library on the paper and project you
  had open, the vault on its note.
- Settings → Planner & reading: the daily summary, the reading goal and
  the Eisenhower matrix's rules (how soon is urgent, which priority is
  important) in one place.
- Reading: after highlighting, a comment box opens right there (Enter to
  save, or just keep reading); Comment lets you pick the color as you
  write; a click on a highlight opens it. Add to note works on project
  PDFs from the selection too.
- Timeline: phases with a start and end date, drawn as bars; milestones
  that follow a section's progress ("8 of 12") and turn red when close and
  behind; drag milestones, phases and the deadline along the line; dated
  tasks and sections marked under it.
- Planner → Views → Timeline: every project's milestones and deadline on one
  line.
- Settings → Appearance → Interface size: make the whole app bigger or
  smaller. It's kept between launches.
- Eisenhower matrix: a task is urgent when it's due in less than five
  days (was two).
- Eisenhower matrix: leave a task out, with its subtasks (right-click,
  or the grid button in its panel).
- Boards stack their sections without gaps under short ones, and a
  section's date moves under its name instead of squeezing it.
- One menu on the left in every part of the app: Home, Writing, Planner,
  Library & Vault, then Settings, Help and Report a bug. It shows icons
  only until you widen it. Writing reopens your last project when none
  is open.
- From a project, the Planner opens on its list and the Library on its
  folder. Open in Planner on the project strip, the Plan panel and
  project cards.
- Read a PDF in the full window in a project too (the button above it, or
  ⌘⇧F).
- ⌘K lists the papers you opened lately.
- Files in a project: Add a task, and for PDFs Add to reading list.
- Highlight and comment on the PDFs in your projects (drafts you're
  revising) in the Library's reader, as on a Zotero paper. They're kept
  on this computer, each with the text it marked. Add to Zotero, in a
  PDF's right-click menu, is there for a finished one.
- Go anywhere from anywhere: ⌘1 projects, ⌘2 Library & Vault, ⌘3
  Planner, ⌘4 back to the open project (Ctrl on Windows); also in ⌘K.
- Reading: drag papers between Now reading, On hold, Up next, To re-read
  and Finished to change their status. On hold is new, for papers set
  aside for now; To re-read has its own group.
- Right-click a project, in the Planner or on the projects page, to set
  its priority or mark it completed.
- Move around without closing your project: the home button, Planner
  and Library & Vault (at the bottom of the project's sidebar) take you
  there with the project kept open, just as you left it; "Back to …" at
  the top of the start page returns to it. Close project is in the
  menu on the project's name.
- A strip under the project's name: when it's due, the next task, and
  the paper you're reading for it. Click it for the Plan.
- Pin papers, ideas and topics to a section too, from its … menu.
- PDFs in your projects, in the Library, can go on a reading list or get
  a task, like Zotero papers; from the list they open in the Library.
- Reading shows each paper's authors and year.
- Duplicate to…: a copy of a task, subtasks and all, in another section,
  list or project.
- Back to Planner: after opening a project or a paper from the Planner, a
  button at the bottom takes you back.
- Projects can be marked as completed (in the Priority menu). They move
  to a Completed group in the Planner and show a check on their card.
- Planner: Reading, a place for reading as a habit: Now reading (with
  Resume, back to your bookmark), what's due today, one Up next queue
  across all your lists in your own order, and what you finished lately.
  General reading has its own list now, apart from the Inbox; papers on
  the Inbox's reading list move there by themselves.
- Settings → Planner: an optional weekly reading goal, with pages read
  and the days in a row you've read. Off unless you turn it on.
- A pinned project note opens its project, and a pinned paper opens to
  read, from the task.
- Library: Recently opened, at the top of the Zotero library, to go back
  to the papers you were reading.
- Planner: repeats of your own: every few days, weeks, months or years,
  on chosen days of the week, ending on a day or after some weeks. Typed
  too: "every 2 weeks", "every week on mon and thu", "weekdays".
- Library: ⌘F (Ctrl+F) switches the reader to the full window and back.
  The paper zooms with the room it gets and stays on its page, and the
  two layouts fade into each other.
- Folders on All projects, to group projects by what they're for
  (Thesis, Teaching…), each with its name, color and a star for
  favourites. Right-click a project and choose Move to folder. Folders
  show in the Recent order; the other orders list every project, with
  its folder named on its card. Nothing moves on disk.
- Planner: repeating tasks, every day, week, month or year. Set it in
  the task's details or type it ("every week", "cada mes"); checking one
  off brings it back, due next time.
- Planner: pin papers, ideas and topics to a task; they show in its
  details, one click from the note.
- Add a task from anywhere with ⌘⇧A (Ctrl+Shift+A on Windows), into any
  list. "Add a task" on a paper or note in the Library and Vault pins it
  to the new task.
- Planner: an Overview of every list and project, each with its
  sections, what's open in them and what's next.
- Planner: right-click a task and choose Make it a project. It gets a
  folder of its own; its subtasks become the project's tasks, and its
  date and priority the project's deadline and priority.
- Projects have a priority, set in the Planner or when making the
  project, shown as a flag in the Planner and on project cards, with a
  Priority sort in both. A new project can also get its type and
  deadline as it's made.
- Planner: a Matrix of your tasks by importance (priority) and urgency
  (due within two days): Do first, Schedule, Squeeze in, Later. Drag a
  task to another box to change its priority or date.
- Planner: subtasks are tasks in their own right, nested as deep as you
  like. Click one to open it, with its own date, priority, description
  and subtasks; dated ones show in Today, the week and the Calendar.
- Planner: sections can have a date, shown in their header and in the
  Calendar. New projects start with no sections; tasks go under the
  title until you add some, and the board shows them as "No section".
- Planner: lists of your own (Teaching, Admin…) under the Inbox, each
  with its tasks and its own reading list. Right-click one to color it.
- Library: "Read in full window" in the reader hides the paper list,
  the vault and the sidebar; Esc brings them back.
- Reading: a bookmark button in the reader. The bookmark sets the
  paper's progress on the reading list, and papers reopen at the
  bookmark or the page last open.
- Reading lists: a "Read by" date for each paper, shown in the Calendar,
  the calendar export and the daily summary.
- A new date picker with a month view, in place of the system's.
- Conflicted copies in a project: those identical to their original are
  removed, the rest show above the files to compare and keep one.
- Reading lists: a To re-read status.
- Planner: right-click a project to open it in the editor.
- **Planner**, on the start screen, laid out like TickTick: lists on
  the left, tasks in the middle, the picked task's details on the right.
  Today, Tomorrow, Next 7 days, Inbox, All tasks and Completed gather
  every project's tasks; projects show an icon for their type and sort by
  recent, name, due date or size. Add tasks as you'd say them ("Draft
  the intro friday !high"). Drag tasks to reorder them, between sections
  or board columns, onto another project, or onto Today or Tomorrow. In
  a project, the Plan panel (⌘⌥4) shows its plan beside the writing. No
  vault or Obsidian needed.
- **Reading lists**, apart from tasks: one per project and one of your
  own. Right-click a paper in the Zotero library or the vault to add it.
  Each moves along by itself, Reading when opened, Highlighted when
  highlighted, Quoted when quoted in a note, Cited when the project cites it, and
  can be set by hand or reordered.
- Planner: right-click a task to date it, prioritize it, move it to
  another project or the Inbox, or make it a subtask. Drag a task onto
  another to nest it. Subtasks show as a tree. Headings divide a project,
  and can be added, renamed and deleted (on the board too).
- Settings → Appearance → Background: Gradient runs the theme's colors
  through the sidebars and the window's frame, and faintly through the
  editor, the PDF and the panels, which fill their space edge to edge;
  Flat keeps single colors.
- The editor's and the PDF's toolbars line up with the sidebars and the
  side panels, and the start page's title with its sidebar.
- Planner calendar: every dated task, milestone and deadline by month or
  week; drag things between days; add a task to a day. Export to
  calendar saves them as an .ics file for Apple, Google or Outlook.
- Project timelines: milestones on the way to the deadline, on a line
  from today, added like tasks and checked off when reached.
- A daily summary on first opening the app each day: what's due and
  overdue, and milestones or deadlines today or tomorrow.
- Reading lists: Add from Zotero searches the library (or a collection)
  and adds papers with a click. The Planner's project list has a search
  box.
- Planner: projects can have a deadline of their own (Deadline, at the
  top of a project). It shows in the sidebar, counts when sorting by due
  date, and appears under Deadlines in Today, Tomorrow and Next 7 days.
- Pane dividers are a hairline with a grip that shows when you point at
  one, easier to catch than they look; the same everywhere.
- Planner: the project list is grouped by the chosen order (opened today,
  this week…; by type; by due date; by size), each group folding away.
  Tasks and reading lists each keep their own List or Board choice.
  Dragging is quicker: a dropped task lands at once.
- Planner colors come from the theme, one per kind of project: every
  article the same color, every thesis another, in any theme.
- Reading lists as a backlog: papers grouped into Reading now, Up next
  (numbered, in the order you'll read them) and Read, dragged to reorder
  or to change status. The circle is the status (to read, reading with
  the pages read, read) and keeps the last page opened; pills show what's
  been done with a paper (Highlighted, Quoted, Cited). Papers can be
  added by title, DOI or link, even if they aren't in Zotero, and added
  to Zotero later from their right-click menu.
- Library & Vault: a bar on top shows or hides the Zotero library and
  the vault, swaps them, and puts them side by side or one above the
  other. The layout is remembered.
- Notes in the vault lists, and papers in the Zotero library that have a
  vault note, show what they're connected to as small pills by type
  (Papers 12, Topics 3…). Click one to see those notes, with a search box
  when there are many.
- Reading a paper in Library & Vault: put the PDF beside the list
  instead of below it, or hide the list to read across the whole pane.
- **Connect to note** in the right-click menu of any note, and of papers
  in the Zotero library, links it with any other note, picked by type
  (papers, topics, ideas…). It replaces Connect to idea and Connect to
  topic: a paper still goes into an idea's or topic's Literature, and two
  other notes list each other under Related.
- **Add to note** replaces Add to idea and Add to topic, for highlights
  and selected text in PDFs, the LaTeX editor, highlight cards and the
  Notes panel: the passage can go in any note, picked by type.
- Each type in these menus ends with **New …**, to make a note of that
  type on the spot.
- Menus, popovers, the selection toolbar and notifications are glass:
  the theme's color, mostly clear, with a bright edge. Settings →
  Appearance → Menus picks Clear, Frosted or Solid.
- New notes can be a topic, an idea or a plain note, not only what the
  vault's templates offer. A topic or idea gets its usual sections.

### Changed

- Planner: each view in the sidebar has a color of its own, the same in
  every theme, so no two look alike.
- Settings: switches, choices and menus look and work the same on every
  page, and the labels in its sidebar are no longer cut off.
- Error messages say plainly what went wrong ("Couldn't open the PDF").
- The window remembers your panel widths and which panes you closed.
- Writing toolbar: formatting has a row of its own, and spelling, grammar
  and ignored words are in one menu.
- Menus say the same things everywhere: Read for papers and PDFs, Open
  project for projects. The daily summary's Open Planner opens the
  Planner itself.
- The Zotero library panel is now just the Library: it holds your
  projects' PDFs too.
- The Planner's sidebar is grouped: Today, Tomorrow, Next 7 days and
  Reading on top, then Lists, then Views, then Projects.
- The Inbox, your own lists and general reading are kept in the app's
  folder, not your vault (the vault is for ideas). Lists in the vault's
  Tasks folder are brought over the first time they open; the vault's
  copies are left as they were.
- "Make subtask of" lists only the tasks in the same section; drag a
  task onto any other.
- A project's menu says Add to folder (to sort the list) and Move on
  disk… (to move its folder), so the two aren't confused.
- Starred projects stay in Favourites when they're in a folder.
- The Matrix is now the Eisenhower matrix, its boxes named plainly:
  Urgent & important, Important, not urgent, Urgent, not important,
  Neither.
- Help rewritten as a plain manual, with steps for each task and every
  new Planner, Library and projects feature.

### Fixed

- Settings said Zotero wasn't connected when it was connected with a key.
- A PDF that couldn't be opened showed "1 / 0" pages.
- Dragging over a scanned PDF page now says why nothing gets selected.
- A task's notes no longer lose everything after a blank line once you
  finish writing them, and notes on a subtask stay on the subtask.
- Planner lists no longer show the same task twice after syncing between
  your devices, and a task deleted on one device no longer comes back when
  they're first linked. Repeats already in a list are cleaned up.
- In the Eisenhower matrix with several lists, each card says which list
  it's from.
- The task panel's priority flags and Close button no longer get cut off
  when the task has a date.
- Milestone dates line up in columns in the timeline's list.
- The Zotero and Vault search boxes no longer shrink to nothing in a narrow
  sidebar.
- Signing in to Claude with the browser works again, on Windows too. The app
  opens the sign-in page itself, shows its link in case the browser doesn't
  open, and has a box for the code the page shows. Signing in can also be
  cancelled.

- Opening a project with long files no longer freezes the app: comparing two
  very different versions of a file took seconds and now takes milliseconds.
- Switching from a shared project to another one no longer puts one
  project's main.tex into the other, for everyone. This is what made
  projects show another project's text.
- A file that arrives as a different document (another project's, from a
  sync problem on some computer) is never written over yours, and yours is
  never sent over it. The computer that shared the project puts its own
  version back for everyone.
- Conflict copies ("(conflicted copy)", and Seafile's "SFConflict") stay on
  the computer that made them instead of reaching every other computer.
  Ones already shared are taken out of the shared copy; nobody's own copy
  is deleted.
- Computers on this version no longer sync peer to peer with older
  ones, which could still put one project's text into another's. They go
  on syncing through the Latex4All server until they update.
- On Windows, the app could stop responding a moment after it started
  (projects wouldn't open, the window wouldn't close, updates and bug
  reports hung) while loading a vault from a server. It now asks the
  server a few things at a time.
- History work never holds up the window: a slow snapshot, or moving a
  long history the first time a project opens, froze the app (on Windows
  it couldn't even be closed).
- Each project's history (its restore points) is kept on each computer
  instead of inside the project folder, so Seafile, Dropbox or OneDrive no
  longer carry it between computers and break it ("history.git.broken").
  Your history so far is kept, and follows a project when it's renamed or
  moved.
- Linked devices notice changes on the other computer even when the two
  clocks don't agree.
- Projects that a cloud app (Seafile, Dropbox, OneDrive…) already carries
  to everyone on them, at the same place, are no longer also written in the
  background by Latex4All, which made conflicted copies.
- Another file arriving in place of one of yours (a chapter, a
  bibliography, the plan) is refused the same way as a main.tex.
- Vault notes can be renamed: right-click a note, Rename…. Links to it
  in other notes follow the new name.
- Double-clicking the PDF goes to the source in projects split into
  several .tex files (chapters with \input), not only in main.tex. Highlights
  and notes on those pages show again too.
- A PDF exported or saved while the Library shows its project now appears
  in the list straight away.
- Projects no longer show sync conflicts that can't be found: earlier
  versions marked differences in the project's plan as conflicts, and the
  plan can't be opened as a file to settle them. Those are cleared, and the
  plan's differences are no longer marked.
- A file that couldn't be updated is no longer shared a second time under
  the same name, which gave the other computers a "(conflicted copy)".
- Renaming or moving a shared project keeps its sync history, so its files
  are no longer compared afresh (and marked as conflicts) in the new place.
- Files left behind by a save that was cut short ("main.tex.abc123.saving")
  are cleaned up.
- A shared project's name follows its folder on the computer that shared
  it, so the SDG paper no longer shows as "paper" anywhere.
- Project cards count only conflicts you can find in the project.

- Much faster home screen: projects are no longer compiled in the background
  to draw their card. Each card keeps an image of the project's first page,
  made once from its PDF and updated when the PDF changes.
- Card images go to your linked devices, so a project shows its pages there
  even before it's built, or if it doesn't build on that computer.
- Linked devices sync a project only when it changed (here, on another
  device, or for projects shared with people, hourly), instead of every
  project all the time, including when the app opens. Sync now still syncs
  every project.
- A project fetched from another device takes the project's name (no more
  "paper" for the SDG paper).
- Accented file names stored differently on Mac and Windows are one file,
  not two; files whose names differ only in case don't overwrite each other.
- Project cards: sharing and sync badges are small icons, so names fit;
  words show only when something needs attention.

- Switching project while the AI memory window was open could show (and
  save) the previous project's memory; the vault beside a project could
  open the previous project's note.
- Highlighting a Zotero paper with Zotero disconnected now says so instead
  of doing nothing.

- Saving is safer: your files, plans, vault notes, highlights and project
  settings are written whole, so a crash or a full disk never leaves one
  cut short. Files and folders deleted in the app, conflicted copies and
  vault notes go to the Trash. Restoring a snapshot from History first
  keeps the current state as a snapshot, so a restore can be undone.

- Sync: a file another program has open is never synced as emptied or
  deleted; syncing waits until it can be read.
- Sync: many files missing from a folder at once (a cloud app catching up) are
  not deleted for everyone; the deletion waits 10 minutes.
- Sync: files removed by a sync (deleted on another computer) go to the Trash.
- Sync: a project's saved sync state is only used for that project.
- Sync: a project deleted or stopped on one computer isn't fetched back there.
- Sync: linked computers no longer overwrite each other's record of where a
  project is, and a folder that is another project is never relinked.

- Linked devices: two projects syncing in the background at the same time
  could write one project's files into the other. Background syncs now run
  one at a time and apart, a shared copy is only synced into its own
  project's folder, and a sync stops if the shared main.tex is a different
  kind of document from the folder's.

- Linked devices: projects in the cloud folder chosen as storage, on every
  device, are no longer also synced in the background, which made
  conflicted copies. Settings → Devices lists projects found in more than
  one folder, so you can keep one.

- Clearer wording across the app, Settings especially: plain names, one
  short sentence where a setting needs explaining, and descriptions no
  longer cut off.
- Home screen: project priority flags show right away, not only after the
  Planner has been opened once.
- Sync settings: the "Sync storage" question no longer comes back after
  updates once answered, and a choice made elsewhere is no longer undone by
  Settings → Sharing if it was open at the time.
- Timeline: tasks in a lane per section under the line; tasks too close
  together become a count you can click to list (red when some are late).
  The Inbox and your own lists have a timeline too. No scrollbar on Windows
  when the timeline isn't zoomed in.
- Timeline: papers to read show their titles under the line (not their
  link and tags), and more of the dates there are named.
- Saving: edits made in the last seconds are saved when you open another
  project, close one, close the window or quit.
- Saving: a file, plan or list that can't be read for a moment (a sync app
  holding it) is never taken for empty and written over.
- Saving: two quick changes to a plan can't undo each other.
- Saving: highlights, lists and where you left off are written whole, so a
  crash can't leave them cut short.
- Saving: a note half edited in the vault is saved when you quit.
- Saving: deleting a task, section or milestone can be undone from the notice
  that follows.
- Saving: a copy of a shared project's folder (made outside the app) doesn't
  sync, so it can't overwrite the original.
- Saving: a project's settings, comments or vault note that changed elsewhere,
  or can't be read, aren't written over.
- Shared projects: switching to another project while a shared one was
  open could send the new project's files (its Plan.md) to the shared one,
  replacing them there and on collaborators' computers.
- The Library is as you left it after visiting another part of the app:
  the paper open, the project's files, its unfolded projects and search.
- Where you left off is kept in a file, so it survives quitting right
  after moving around (it could be lost before).
- Phosphor and Amber CRT look like old monitors: everything in shades of
  their one color, the text glowing faintly, a tinted top bar with its own
  ribbon, the side rail apart from the file list.
- The ribbon on Retro themes' top bar is bigger.
- Clicking the project that's already open, on the projects page, goes
  back to writing in it.
- Choosing a project type: "Something else…" is now "New type…".
- Retro themes keep their look with the Gradient background: flat panels
  in their own colors (Beige no longer turns blue), the colored bands on
  top.
- Library: a project's PDFs are read again each time you open it, so a
  PDF just exported shows, and a re-exported one opens as it is now.
- The theme button is back, at the bottom of the left menu.
- The left menu has its own shade, apart from the file list beside it.
- Highlights on a project's PDF stay on their text when you rebuild it.
  Ones whose text you rewrote are listed under "From earlier versions"
  instead of sitting on the wrong words.
- Export PDF suggests the project's name (or where each compile is saved),
  not "main.pdf".
- Highlights in a project's PDF have the same menu as on a Zotero paper:
  Add to note, and the notes they're already in. The note links back to
  the highlight; deleting it or changing its comment updates the note.
- Library: a project opens in place on its PDFs, ready to read. Code,
  Word and other files stay out of the way (Show all files lists them).
- Reading: click a paper's circle to pick its status (Reading, On hold,
  To re-read…). Papers you're reading now have the right-click menu too.
- Reading: authors and year show in full under the title, and the circle
  fills with the pages read for every paper, not only the ones being read.

- The menu over selected text lists its actions one a row, in full
  (Comment, Go to source…), instead of two cramped columns.
- With the Gradient background, the toolbars above the editor and PDF
  take the frame's color, like the rails beside them.
- Drag a project onto a folder on All projects to put it there, or onto
  All projects in the title to take it out.
- Opening a paper from a reading list no longer marks it as being read;
  reading through it does. The reader's header shows its status on your
  reading list, to change it there.
- Library: going full window and back fits the paper to its new width,
  on the page you were on.
- The Plan panel beside the editor fits its reading list's buttons.
- Priorities have their own colors (red, orange, amber, blue) in every
  theme; medium and low looked alike in some.
- Cards show their priority as a slim bar inside, clear of the corners.
- Eisenhower matrix: a subtask with its own priority or date gets its own
  card in its own box, instead of showing under its task in another.
- Sections show a date only once they have one; set it from the
  section's … menu. Section dates are smaller and say "Due", below the
  tasks' own dates in weight.
- The board's columns wrap onto a new row instead of running off the
  side.
- Timeline: labels of milestones close together, or close to the
  deadline, no longer overlap; the "Next" line stays on one line.
- A task's Date and Repeat buttons line up and look alike.
- "Add to note" and other menus with submenus opened them out of sight,
  so a highlight or passage couldn't be filed in a note. They open
  beside the menu again.
- Papers with a "Read by" date show in Today, Tomorrow and Next 7 days.
- In the reader, a highlight's own note is now called a comment ("Add
  comment"), apart from "Add to note", which files it in your vault.
- Menus and popups are more opaque, so text behind them doesn't show
  through.
- Shared projects in a Seafile, Dropbox or similar folder make far fewer
  conflicted copies: while people type, files are saved once everyone
  has paused, so every computer saves the same text.
- The pills under papers and notes are readable on any theme color.
- Submenus in right-click menus no longer center their label.
- Names cut short with "…" (projects, files, papers) show in full when
  you hover over them.
- Shared projects no longer pass around hidden Git files and system
  clutter (.DS_Store, Thumbs.db) or conflicted copies of them, which
  could stop a project compiling on Windows with "access denied" and
  leave an older PDF on screen.
- Making a new topic or idea from a right-click did nothing in Library &
  Vault.
- Open in PDF pane did nothing in Library & Vault, where there is no
  PDF pane; the reader's own layout buttons take its place there.
- Esc no longer closes the Zotero library in Library & Vault.
- The Zotero panel is called Zotero library instead of Quick reference.

## [3.0.0] - 2026-11-05

### Added

- The projects page, redone: cards that read as one piece, with when
  each project was last edited ("Edited 2 h ago"); type chips to show
  one type at a time; a sort menu, a list view and a card-size slider;
  Open PDF, Show in Finder and Duplicate on hover; shared projects say
  when they have conflicts to resolve; a project whose folder is gone
  says so and can be found again with Locate…; and Join and Import are
  under one Add menu next to New.
- Remove… on a project in All Projects (right-click, or its ×) can also
  move its folder to the Trash, from where it can be put back, and stop
  syncing a shared project on this computer. Collaborators keep their
  copies.
- Shared projects: **Share → Files to sync** picks which files sync on
  this computer, before you share (so they're never sent) or at any time
  after. Leave out the ones you keep in step with Dropbox or similar (a
  folder covers everything in it), and only the rest, such as the main
  .tex, syncs live. Collaborators keep their copies; ticking a file again
  shares the copy on this computer. Joining, **Choose which files to
  download** does the same before anything is downloaded.
- Joining a shared project into a folder you already have (its copy in
  Dropbox or similar): tick **I already have its folder** and pick it.
  Its files are compared with the shared ones instead of a second copy
  being made, and a folder that's already this project just opens.

- Help is rewritten as a shorter guide to what each part of the app is
  for.
- Highlights in a vault note are cards: the passage in its Zotero color
  with its page, and your comment set apart under it. Right-click one to add
  it to an idea or a topic or open it in the PDF; the other notes quoting it
  are listed under it, one click away.
- The same everywhere highlights are shown: a PDF highlight's menu lists
  the vault notes it's in, and your own notes in the Notes panel can be
  added to an idea or topic with a right-click.
- The vault's sections (Papers, Ideas, Topics and your own kinds) fold
  away, and stay as you left them. Papers are sorted into your Zotero
  folders: a folder shows up once a paper of yours is in it, a paper in
  several folders is listed in each, and papers in none are under
  Unfiled.
- In a project, the vault panel opens on the project: its note (create or
  update it with one click), how its citations stand ("42 cited · 3 not in
  the vault") with buttons to add what's missing or check them, the papers
  it cites with where, and the ideas and topics those papers feed. The
  whole vault, as before, is in the All notes tab.
- Duplicate a project from its right-click menu on the projects page. The
  copy, "Name (copy)", is a project of its own: not shared, with its own
  history and vault note, and its compiled PDF isn't saved over the
  original's.
- The Zotero sync (off unless you turn it on): papers you tag with the
  vault tag in any Zotero app get a note with their highlights, comments,
  ink and Zotero notes, kept up to date; tags written "type: name" (such as
  "topic: …" or "idea: …") make their notes and file papers and highlights
  in them; a highlight tagged "idea" becomes an idea note named after its
  comment. Runs while Latex4All is open, every minute and when Zotero
  changes. Notes renamed in Obsidian are followed, deleted ones aren't made
  again, and every computer using the vault agrees on them. With the vault
  on several computers at once (Google Drive, OneDrive…), one syncs at a
  time, and the vault tag and folders are kept in the vault so all of them
  write the same notes.
- Settings → Zotero sync sets up the sync on one page: how to tag in
  Zotero, the vault tag and folders, your own kinds of note, and which of
  your Zotero tags make notes. A tag can be stopped (its notes stay, no more
  are made) and resumed, and any tag you already use can be paired with a
  note or unpaired.
- Changing the vault tag offers to rename the old tag on your items in
  Zotero, so the papers already in your vault carry the new one.
- Note types have a Zotero tag: give your own type one ("method") and its
  notes pair with Zotero tags like "method: Diff-in-diff". Note types are
  now kept in the vault, so every computer using it has the same ones.
- Ideas and topics as Zotero tags (Settings → Zotero, off unless you turn
  it on): Zotero suggests the exact name of each idea and topic as you type
  "topic:" or "idea:" there, so near-duplicates aren't made by mistake. One
  note in your Zotero library, "Ideas and topics in your vault", carries
  them, and follows the vault.
- The vault's Project tab suggests papers worth citing: those in the same
  ideas and topics as what you cite, not cited yet. Updating the project
  note no longer takes you away from the tab.
- Check citations has a Duplicates tab to tidy the bibliography: one paper
  under several keys, a key written twice, and citations whose key means an
  entry under another key. Pick the key to keep; Clean up rewrites the
  citations and removes the extra entries, with Undo.

### Changed

- Presentations on the projects page show their first two slides, one
  above the other, and how many slides there are, instead of a thin
  strip in a tall card.
- Fewer "(conflicted copy)" files: when a text file on this computer
  differs from the shared one the first time they meet (a folder brought
  by Dropbox, or joined into), the shared version stays and yours is
  attached as conflict notes where they differ, to accept or reject.

### Fixed

- A project whose chat had a message saved as plain text crashed on
  opening ("r.message?.content?.some is not a function"); it opens
  again.
- A Zotero item changed while the library was being read could be left out
  of it for good, so a paper in Zotero didn't show in Latex4All even after
  refreshing. The library is read again when it changes mid-read, and the
  refresh button (and each start) checks it item by item, bringing back
  anything missing.
- Comments under highlights in paper notes showed as raw HTML in the vault
  panel; they're shown faded, as in Obsidian.
- Check citations counted every .bib file in the project folder, including
  ones the document doesn't use and copies a sync service made of a clash,
  so "never cited" and duplicate keys came out too high. Only the files the
  document uses count now; the others are listed apart.
- A cited paper could show as missing from the vault when its note had
  another key or a mistyped author; it's now found by DOI, or by title and
  year, and "Add to vault" doesn't make a second note for it.
- Citations written with biblatex's \cites{a}{b} (and \parencites…)
  counted only their first paper.

## [2.0.0] - 2026-10-11

### Added

- Name the compiled PDF and choose its folder: the button beside Export PDF
  saves every compile there too, such as "Raga - Proposal.pdf" in a
  Deliverables folder. It's kept with the project.
- Help: a short manual of the app, with a search, from the Projects page's
  sidebar, the ? button in a project's sidebar, or ⌘K. It covers writing,
  references, reading papers, the vault, ideas and topics, the AI
  assistants, shared projects and the keyboard shortcuts.
- Your own writing can go into ideas and topics too: select text in the
  editor or in the compiled PDF and choose "Add to idea…" or "Add to
  topic…". It's quoted under the project's name, with a link that opens the
  project at that file and line.
- The Library's Projects list shows every project, grouped by type
  (favourites first), with groups that fold away, a search by name or type,
  and a right-click menu to star a project or remove it from the list.
  Projects with no type chosen get one from their document class (article,
  presentation, thesis, CV, letter…).
- The projects page keeps every project opened, not only the last ten;
  ones that had dropped off come back.
- In a project, a paper picked in the Reference panel opens in a tab of
  the big PDF pane. A button in the tab's header moves it to the side
  panel; the side panel's "Open in PDF pane" moves it back.
- Right-click a highlight on a paper to change its color, write or edit its
  note, or delete it. A deleted highlight's passage also leaves the ideas
  and topics it was added to, and an edited note shows there too.
- "Connect to idea" in the Zotero library's right-click menu, next to
  "Connect to topic": the paper goes on the idea note's list of papers
  (the note is made if it's new).
- Sort the vault's notes by title, first author or year (newest or oldest),
  from the menu next to the search. Papers, ideas and topics keep their own
  sections. The same menu orders a note's links, and Zotero references can
  now be sorted by first author too.
- The Zotero library gets a filter too (the sliders button by its search):
  a range of years and an item type (journal article, book…). These can also
  be typed: `year:1990-2005`, `year:>2010`, `type:book`. The first time the
  library opens after updating, it is read from Zotero again in full.
- Vault search like Zotero's: a filter row (the sliders button by the search)
  for a range of years, a type and a topic. Conditions can also be typed:
  `author:nelson`, `year:1990-2005`, `year:>2010`, `topic:"open science"`,
  `type:paper`, `tag:name`, alongside ordinary words.
- A note's links (Both ways, Links to, Linked from) can be filtered the
  same way once there are more than a few, and each paper there
  shows its first author and year.
- File a passage under an idea or a topic while reading a paper: select text
  and choose "Add to idea…" or "Add to topic…", or right-click a highlight
  you already have. Pick one of your notes or type a new name. The passage
  goes into that note word for word, under its paper, with links back to the
  paper note and to the spot in the PDF. Works without any Zotero sync
  running elsewhere, and matches the notes such a sync writes.
- Right-click a file or folder in the project's file list, or its empty
  space, and choose "Show in Finder" ("Show in File Explorer" on Windows) to
  see it there.
- A refresh button on the Zotero section of the Reference panel fetches
  what changed in Zotero since the library was last read.
- A Zotero button in the editor's toolbar shows where your Zotero data is
  coming from (zotero.org, the Zotero app, or Zotero's database), with a
  coloured dot, and holds the Zotero settings below. A notice says when a
  fallback takes over and when zotero.org is back. Changes apply right away.
- Zotero on this computer: Off, As fallback (when zotero.org can't be
  reached) or Always. Through the Zotero app, your library, highlights and
  notes load even offline or while zotero.org is down, highlights and tags
  you save show in Zotero at once, and PDFs that are linked files in Zotero
  open too. Zotero asks once to let Latex4All save there.
- Zotero's database as a last resort (off by default): when neither the
  Zotero app nor zotero.org can be reached, you can still browse, search and
  open papers with their highlights. Nothing is saved to Zotero until one of
  them is back.
- PDFs from Zotero open from the Zotero app's own copy on this computer when
  there is one, without downloading them.
- "Connect to idea" in the right-click menu of a vault note, beside
  "Connect to topic".

### Fixed

- On Windows, a project in a Seafile, Dropbox or OneDrive folder could fail
  to compile with "access denied". Builds now happen in Latex4All's own
  folder instead of the project's, so the sync client no longer syncs or
  locks them. When a source file is locked, the build waits a moment, and
  the error names it. The old .prism/build folder in a project is left as
  it was and can be deleted. Builds of projects that no longer exist are
  cleared after 30 days unused, and any build after 180; the next compile
  makes it again.
- The toolbar for selected text no longer covers the selection: without
  room below, it goes above the whole selection. With many actions they
  sit two to a row, so it's half as tall.
- On Windows, a file that another program had open for a moment (Seafile
  syncing it, an antivirus scanning it) couldn't be saved or synced. It's
  now tried again for a few seconds, and if it's still locked, the warning
  says so.
- Shared projects sent their PDFs again every time a file changed, so a
  brief connection drop kept showing "Couldn't share" warnings, and a PDF
  could be set aside as a "(conflicted copy)" for no reason. A PDF is now
  sent only when it has actually changed.
- A "Couldn't share" warning in a shared project now goes away once the
  file goes through on a later try, says briefly why it failed, and no
  longer claims it waits for the file to change.
- Esc, or a click elsewhere, closes the idea and topic picker, a
  highlight's menu and the note box.
- "Connect to topic" in the Zotero library's menu sat off to the right.
- A highlight's link in a note ("p. 2") opens the paper at that highlight
  in a PDF tab when a project is open, and in the Library's preview
  otherwise, with highlighting, notes and ideas all available. Before, it
  opened in a window that sometimes wouldn't scroll, and a paper moved from
  there to a tab only offered Copy.
- Some PDFs in shared projects kept failing to sync with "The relay
  answered 502". These were files the relay already had.
- Shared projects stopped making duplicate "(2)" files and needless
  "(conflicted copy)" files after the last update. Copies that are
  identical to the file they copy are removed the next time the project
  opens; copies that differ are kept.
- Adding the same paper to a chat again reuses the file already in the
  project instead of saving another copy.
- Clicking in the editor selected a single letter and typing didn't write:
  Vim keys had been left on. They are now off until switched on again in
  Settings, and while they're on, the editor shows the Vim mode (NORMAL,
  INSERT…) below the text.
- Selecting text and highlighting on old scanned papers lines up with the
  printed words, and the selection shows as one band per line, like the
  highlights. Before, it drifted away from the words partway through a line
  and showed as a patchwork, and highlights saved from it came out shifted.
- A shared project whose folder is also synced to another computer
  (Seafile, Dropbox, iCloud…) no longer loses track of changes between
  the two. Each computer now keeps its own record of the sync with the app
  instead of in the project. The first time such a project opens after
  updating, it is compared afresh with the shared copy, and a file that
  differs is kept as a "(conflicted copy)".
- When ChatGPT's connection drops and it tries again, the reply says so
  and waits, instead of stopping with an error.
- A PDF opened from the Library & Vault page can be highlighted and noted,
  and its passages added to ideas and topics, as in the PDF pane.
- ChatGPT's usage meter shows your plan (Plus, Pro…) and how much of it is
  used right now, as ChatGPT counts it, including use on other devices and
  apps. Before, it could show stale figures, or the limits of a single model
  instead of the plan's.
- Highlights from Zotero, and new ones made here, show as one band per line,
  as in Zotero, not a patchwork of words (most visible in scanned PDFs).
- In a shared project, a file that couldn't be sent because the server was
  briefly unreachable is tried again a minute later, then less often, instead
  of only once it changed.
- A project's history that a sync service had copied badly (an empty folder,
  or one made on another computer) stopped history from working. It's now
  set aside and history starts again.
- An app left open only looked for updates when it started, so a version
  released meanwhile went unnoticed. It now looks again every few hours,
  and when you come back to it after an hour away.
- Zotero PDFs could fail to open with "Zotero API error: 503" when
  zotero.org was busy for a moment. It's now asked again, and when Zotero is
  down for longer, the message says so instead of showing a code.
- Zotero showed as disconnected whenever zotero.org couldn't be reached
  (offline, or down for maintenance), though the account was fine.
- After merging duplicates in Zotero, the next .bib sync could remove the
  entry your text cites, once the merged copy left Zotero's trash.

## [1.2.3] - 2026-10-04

### Fixed

- A reply from ChatGPT, Gemini or Copilot could keep showing "Thinking…"
  long after it had finished, or never end, when something it started (a
  compile, say) went on running in the background. The chat now finishes
  as soon as the AI does.

## [1.2.2] - 2026-10-04

### Fixed

- A highlight link in a paper note opened its PDF at the top. It now goes to
  the highlight itself, with the text around it in view, and rings it for a
  moment so it's easy to spot.

## [1.2.1] - 2026-10-04

### Fixed

- A paper note's highlight links ("p. 2") did nothing in Latex4All. They
  now open the PDF here, at that page, with its highlights; inside a
  project it can go on to a tab.
- Paper notes showed codes like "^ivkzhggg" under each highlight. They're
  link targets for Obsidian and are no longer shown.
- Notes written by "Add to vault" put each highlight's link target where
  Obsidian couldn't find it, and kept the PDF's broken words ("pub-
  lishing"). Both are fixed.

## [1.2.0] - 2026-10-04

### Writing together

- Shared projects. Click Share in the editor for an invite link; whoever
  opens it with Join gets their own copy, and from then on text, figures and
  files stay in sync, with everyone's cursors shown. Edits made offline merge
  in when you reconnect, and everything is encrypted on your computer before
  it's sent.
- Chat in shared projects, beside Notes, with images; messages are kept for
  30 days.
- Your own color in shared projects, for your cursor, notes and chat.
- The Share button shows how the connection is doing, warns when a project is
  nearly full or a file couldn't be sent, and has a "Copy diagnostics" report
  for when something's wrong. If the connection fails for a while, Latex4All
  tells you whether the service or your internet is down.
- Highlights and notes: select text to highlight it or add a note (⌘⇧H,
  ⌘⌥M), reply to notes and resolve them. The notes bar lists them all. They
  also show on the compiled PDF, where you can make them too, and exporting
  the PDF can include them as annotations.
- Suggested edits (⌘⌥E): propose what a passage should say; anyone can accept
  or reject it, and the notes bar keeps a record of what was decided.

### Writing LaTeX

- The editor's ribbon does the LaTeX for you: bold, italic, underline,
  headings, bulleted and numbered lists (select some lines to turn them
  into one), quotations, footnotes, equations, figures from the project's
  images, tables, links and page breaks. Cite in the sentence, "Nelson
  (1959)", or in parentheses, "(Nelson, 1959)", and pick the paper from
  the list that opens; the right command is used for your bibliography
  setup, and a package a button needs is added to the preamble.

### Your Obsidian vault

- Your vault beside your writing, from the icons on the right: search, read
  and edit notes, create them from your templates, and see what links where.
  It works with a vault on this computer (Obsidian Sync, iCloud, Dropbox,
  Git…) or on a WebDAV server (Remotely Save, Nextcloud, Seafile…).
- Library & Vault on the Projects page: your Zotero library and your vault
  side by side, without opening a project. Read papers, add them to the
  vault, file them under topics and write notes; actions that need a
  project (citing, adding to a .bib, "cited in this project") show once one
  is open.
- There, the vault opens on a map of the whole vault, filterable by type;
  inside a project it stays as it was.
- Literature notes from Zotero plugins are recognised as papers, however
  your template writes them: Cite adds a paper to the bibliography and cites
  it, and the citation under the cursor leads to its note.
- A living map of your notes: drag, zoom (wheel, pinch or the + and −
  buttons), hover to light up links, and see a note's neighbourhood as a
  tree or the whole vault. A legend names its
  groups, and the map saves as an image.
- Add papers to your vault from Latex4All: right-click a Zotero item, or use
  Check citations to add every cited paper at once. The note is always
  written the same way, in the folder where your paper notes live.
- Topics: right-click a paper and "Connect to topic" to file it under a
  topic, new or existing; the paper and the topic link to each other. It
  works on any note, wherever it shows up: the note list, a note's links and
  the connection map, along with changing its type and deleting it.
- The quote button in the vault and in the Zotero library shows only what
  the open project cites, with the lines that cite each one; click a line to
  go there in the editor. Sort it in text order or most cited first; in the
  vault each paper shows its topics (or "no topic"), and one click adds the
  cited papers the vault is missing.
- A paper's note shows the lines where the open project cites it.
- Hover a key in `\cite{…}` to see the paper's title, authors and year, with
  a button to open its note or add it to the vault.
- Type [[ while editing a note to link another, found by its title, author
  or citation key as well as its name.
- Note types: Paper, Project, Topic, Idea or Note, found automatically and
  changeable by hand, plus types of your own. Every type has a folder where
  its notes are kept (choosing the type moves a note there), and yours can
  have a tag too. Each type and folder can have its own color.
- Your projects as notes: "Keep this project's note here" gives a project a
  note listing what it cites, its outline and your highlights, kept up to
  date as you write. Renaming the project renames the note, links and all,
  and every computer sharing the project keeps to the one note.
- Find your way around the vault with Back, Forward, Home and a list of
  recent notes; delete notes from the Vault panel.
- Check citations: what you cite that's missing from the bibliography or the
  vault, and what's in the bibliography but never cited, each with a fix.

### Zotero and reading papers

- Add papers a collaborator cited to your Zotero library, using the
  details and citation key from the project's .bib. Pick a collection
  (remembered per project); they're tagged "from: <project>". Use "Not in
  Zotero" in Check citations, or "add" next to the count in the Reference
  panel. Adding such a paper to the vault now adds it to Zotero first.
- Tabs in the PDF pane, to read several papers at full size beside your
  editor, each keeping its page and zoom.
- Highlight papers as you read them, and the highlights are saved in Zotero
  like ones made there. (If Zotero was already connected, reconnect it once.)
- Your Zotero library is remembered between sessions, so browsing and
  searching it is instant, and it catches up in the background.
- Read Zotero PDFs offline: turn on "Keep PDFs for offline reading" in
  Settings → Zotero.
- Add a whole collection, or your library, to any .bib file of the project
  by right-clicking it in the Reference panel.
- Follow a link in a PDF, such as a citation, to the exact spot it points to,
  and "Back to p. N" (or ⌘[) to return.
- Copy text from PDFs as readable text, with lines joined and hyphenated
  words made whole.
- More page colors for PDFs: soft, sepia, dim and warm dark, besides light
  and dark.
- Add a paper to the project from the Reference panel: keep a copy of its
  PDF, or give it to Claude.

### AI

- Chat with ChatGPT or Gemini using your own account, no API key needed.
  Settings → Provider → "Sign in with an account" installs OpenAI's Codex
  (any ChatGPT account, including free) or Google's Gemini CLI and signs
  you in through the browser. Gemini this way needs a paid Gemini account:
  a free one is told so when signing in, or in the chat. For free Gemini,
  use an API key. Pick one in
  the chat's model menu and choose a model from its list. It can edit the
  project like Claude, and its use shows in AI usage.
- GitHub Copilot, with your Copilot plan (the free one included): Settings
  → Provider → "Sign in with an account". It uses your GitHub CLI sign-in if
  you have one. Its model menu shows your plan and the premium requests
  left this month, the models you can use (Auto first) marked Light,
  Versatile or Powerful, and the ones your plan doesn't include, with a
  link to turn them on or upgrade. Next to the send button, how
  much of the month's premium requests is used; under each reply, its
  tokens and share of the month. When the month runs out, the chat moves to
  your next AI.
- "Add an AI" in the chat's model menu: sign in with an account (Claude,
  ChatGPT, Gemini, Copilot) or add an API key. Free options are marked.
- Settings → Provider lists Claude and your API keys separately, each with
  its model and a Remove button, plus a clearer "Add an API key" button.
- When you add an API key, the newest model is picked for you (you can
  change it in the chat).
- Shared project memory: AGENTS.md holds notes that every AI in the project
  reads. Edit it from Chats → Memory, or ask an AI to remember something.
  Each AI also sees what the others changed since its last turn. If two
  chats try to edit the same project at once, the second one waits (or use
  "Send now").
- When an AI hits its usage limit, the chat switches to the next one in
  your list (Settings → AI usage), automatically or after asking. The new AI
  finishes the interrupted request, knowing what was already changed, and
  the chat switches back once the limit resets. At 95% the chat offers to
  switch early.
- Quick AI actions on selected text: Improve, Shorten, Formal, Translate,
  Explain, Check argument.
- "Auto" model for Claude: Haiku for quick actions and small edits, Sonnet
  for everything else.
- "Undo" after a reply reverts every file it changed. The chat also warns
  when a reply cites keys missing from your bibliography.
- Each project remembers its AI, model and effort.
- Rename a chat: double-click its tab, or the pencil in the Chats panel
  (for earlier chats too). The name is kept with the chat.
- Hover a model in the model menu for a few words on what it's for (OpusPlan:
  Opus plans the work, Sonnet does it).
- "Ask two AIs…" in the model menu: send one question to two AIs, compare
  the answers side by side, and continue with either.
- A Chats panel (clock button) lists open chats and past ones by day, with
  search, new chat and delete.
- Settings → Skills: turn each skill on or off for Claude, ChatGPT and
  Gemini, one at a time or by group, and make your own groups. Each column
  shows how many tokens the enabled skills add to every request.
- Settings → AI usage: requests and tokens by day, week or month, by
  service, model and project. Only API-key use and Claude's extra usage are
  billed; requests covered by a plan are not. Set a daily amount to be
  warned at. With a Claude or ChatGPT plan, see the 5-hour and weekly limits
  and when they reset.
- Claude's 5-hour limit is always in view next to the send button, even
  while a reply runs: a small bar, the share used and the time left until
  it resets (the week joins it from 70%). It refreshes by itself when it's
  old, and on a click; Settings → AI usage has a refresh button too. The
  refresh asks Claude Code, without using any of your limit.
- Under each reply: the model, how many steps it took (each one re-reads the
  chat, so steps decide most of the cost), tokens read and written, the
  share of your limit it used, and the cost when billed.
- API services can have a price per million tokens and a daily warning.
- Gemini API keys start on Flash-Lite, which allows far more free requests
  a day than Flash (about 500 against 20). Next to the send button, "Today
  12/20" shows how many of a free model's daily requests are used. The
  limit is learned from Google once it's reached.
- OpenAI, Gemini, GLM and Ollama count the tokens they read, not only those they write.
- The chat remembers its model and thinking effort, and starts on Sonnet,
  which uses much less than Opus.
- Long chats show a notice with a button to start a new one.
- Every chat can be closed, the last one included (it stays in the
  history), and the Chats panel has "Close all".
- A Stop button next to "Thinking…", so a request that hangs can always be
  stopped, even with text in the message box.
- Claude only makes a to-do list for bigger tasks and reads just the part
  of a file it's changing, so small edits take fewer steps.

### Look and feel

- Color themes for the whole app, editor included: classic, colorful and
  retro ones, or your own from four colors. The window is set out in regions
  of their own color, as in Obsidian.

### Getting around

- Report a bug, from the Projects page, the command palette (⌘K) or
  Settings → Updates: describe what happened, add screenshots (paste, drop
  or pick them) and, if you like, an email for a reply. The app's version,
  system and recent errors go with it, and you can see them, or leave them
  out, before sending.
- A command palette (⌘K) to jump to a file, note or PDF, or run a command,
  and shortcuts for the side panels (⌘⌥1–3) and PDF tabs (⌘⇧[ and ⌘⇧]).
- Settings from anywhere (⌘,), with sections for the editor, PDFs, Zotero
  and the vault.
- Widen any side panel into the big pane beside the editor, and back.
- Move a project to another folder or drive from inside the app.

### Changed

- Reference, Vault and Notes share one column on the right, stacked and
  foldable, so the editor and PDF keep their width; a clear gutter sets the
  editor, the PDF and that column apart.
- Your Zotero library lives in the Reference panel; the old Zotero section
  of the sidebar is gone.
- The Reference panel's Projects and Zotero sections fold away, and the
  projects are listed starred first, then latest, with a search when there
  are many. The preview opens only when you pick something, with a button
  to close it.
- Each project remembers the papers and panels you had open.
- If a panel runs into a problem, only that panel stops, with a button to
  reload it.
- A project type you typed yourself is offered for every project.
- Exporting a PDF opens the save dialog in the project's folder.

### Fixed

- Syncing a Zotero collection with a .bib file deleted the entries that
  weren't in your library, such as a collaborator's, and could change a
  paper's citation key when its details changed in Zotero, breaking the
  citations. Both stay now.
- Selecting a single letter (a click that moved a little) no longer opens
  the selection toolbar.
- A trackpad pinch no longer resizes the whole window; ⌘+ and ⌘− (Ctrl on
  Windows) still zoom the app, and the PDF and the map still zoom with a
  pinch.
- Strips that scroll sideways (the editor's ribbon, the chat and PDF tabs)
  move with a plain mouse wheel too, not only a trackpad.
- Text in PDFs couldn't be selected, so nothing could be copied or
  double-clicked to its place in the source. Selection now works like in a
  PDF reader, from the nearest letter, and shows on every page color.
- The PDF's dark-mode button sat under the chat button.
- Cut (⌘X / Ctrl+X) works in text again; Capture and ask moved to ⌘⇧X.
- Claude's edits, and undoing them, no longer erase what you or a
  collaborator wrote in the meantime.
- Spanish definitions are found for plurals and verb forms too, and the
  Spanish language pack is half the size.
- The setup, new-project and template windows can always be closed.
- Grammar checking works with the older Java common on Windows, and its
  downloads retry instead of hanging.

## [1.1.3] - 2026-09-11

### Added

- Projects can be starred and given a type — article, thesis, presentation,
  poster, report, book, CV, letter, or anything you type yourself. Set it when
  creating from a template, which fills it in for you, or by right-clicking a
  project.
- The project grid can be ordered by how recently you opened something, by when
  you added it, by when the project was created, or grouped by type with a
  heading per group. Starred projects sit at the top either way, and are never
  forgotten when older projects drop off the list. The order you choose is
  remembered.

### Changed

- Choosing an update channel now checks it, so coming back to Release from a
  test build offers the release straight away.

### Fixed

- Setting a project's type did nothing the first time and only worked on the
  second attempt.
- Ordering by recency or by date added showed the same unchanging list, because
  every project the app had found for itself was recorded at the same moment.
  They now take their dates from the project folder.
- Moving from the test channel to Release could refuse to install, saying you
  already had that build. The release is now always offered and always
  installable.
- A failed update said nothing at all — the dialog just closed and left you on
  the version you started from. It now says what went wrong.

## [1.1.2] - 2026-09-11

### Changed

- Switching channels no longer downloads a build you already have. When the two
  channels are carrying the same code under different version numbers, there is
  nothing to install and nothing is offered.

### Fixed

- "Check for updates" told you that you were up to date while you were running
  a test build the release channel would never have offered to replace. It now
  notices and offers the release instead.

- Settings said definitions were English-only. Spanish has had them since the
  Wiktionary data was added; the note simply hadn't caught up.

## [1.1.1] - 2026-09-11

### Fixed

- The release channel had stopped offering updates altogether — every check
  failed silently. It works again, and can no longer be knocked out this way.

### Changed

- Plainer wording throughout the menus and dialogs: "From a template" rather
  than "Guided Setup", "Create and draft" rather than "Create & Generate with
  AI". Labels are sentence case now, so menus read like sentences instead of
  headlines.
- Replaced the decorative sparkle, rocket, lightning-bolt and brain icons with
  ones that describe what they sit next to. The flask stays where it actually
  means the test channel.
- The model picker lists Sonnet, Opus and Haiku without marketing descriptions.

## [1.1.0] - 2026-09-11

### Added

- Per-version release notes for both update channels, shown in the update
  dialog rather than the previous placeholder text.
- You can leave the test channel again. Switching back to Release offers to
  install the current release over a newer test build. It never happens on its
  own — only when you ask.
- Project previews on the home screen now show the real shape of the document:
  a presentation appears as a wide slide, an article as a portrait page. The
  cards themselves stay a uniform size, so the grid still reads as a grid.

### Fixed

- Preview images no longer overlap the project name beneath them.

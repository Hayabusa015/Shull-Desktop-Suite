# Shull File Butler 0.8.4

## Set up sync fits the window

Each step of Set up sync now scrolls when it is taller than the window, and Back and Next stay in view on every step. On a smaller screen or with Windows display scaling at 125% or 150%, the Check step was cut off below "My second PC" with no way to reach Next.

## Filed exams no longer show "invalid library index"

After a midterm or final was filed, Settings › Storage & sync showed "The outbox contains an invalid library index." The index was fine; File Butler's own check didn't know about exams yet. It does now, and the warning clears on its own. Content Factory reads exams as before.

## Remove a library from the list

Settings › Manage libraries has a Remove button next to each library that isn't open. It only takes the library off File Butler's list: its folder, its files and its File Butler history file stay exactly where they are, and nothing is moved, renamed or deleted. The open library can't be removed, and neither can the only library that watches Content Factory's outbox.

Use it for a library that sits in the SHULL Science folder: Set up sync stops reporting it once it's off the list.

## Updating

Install this update on both PCs. Open Settings → Updates & help and choose Update now. Content Factory needs no step from you.

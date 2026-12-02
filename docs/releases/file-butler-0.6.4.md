# Shull File Butler 0.6.4

Includes everything in 0.6.3 (Clean up all duplicates).

## Fixed
- **Adding a profile looked like it wasn't saving.** A profile is only made when you click **Create profile**, and moving to another tab cleared what you'd typed. Now:
  - What you type stays when you switch tabs and come back.
  - The form says "Not saved yet" until you click Create profile.
  - The new profile is **switched to straight away**. You can untick that.
  - The name follows the folder: `G:\My Drive\SHULL Science` becomes "SHULL Science (Google Drive)". It's no longer stuck on "Personal" after you choose Teaching.
- **The profile list showed the name and folder pushed to the right.** It's laid out properly now.
- **Checking a big or Google Drive folder for duplicates froze the window** while every file was read. The check now runs in the background, and the Duplicates page explains the wait.

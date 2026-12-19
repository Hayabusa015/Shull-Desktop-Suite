# Shull File Butler 0.8.7

## Replace an older copy on this PC from Review

When Content Factory filed a document and a file with the same name was already in the library on this PC, filing stopped with "already in the library and isn't this document". Now Review shows **Replace the older copy** on that file, and **Replace all** when several are stuck.

The older copy is saved in the document's version history first, so you can restore it from the Library. File Butler replaces only the exact file you saw: if it changed, moved or isn't a normal file any more, nothing is replaced and Review asks again. A replacement in SHULL Science (Google Drive) is still asked for separately.

A document that stopped this way before the update needs one **Try again** in Review before the button appears.

## Chemistry reference sheets and flowcharts file in Chemistry/Reference

Every Chemistry reference sheet, whatever its unit, and every Chemistry flowchart now files in `Chemistry/Reference` (WorkWork SHULL-CHG-0194). Before, a unit's reference sheet went to its unit folder and a flowchart to the unit's Worksheets folder. Names don't change, Physics and Geology are unchanged, and files already filed stay where they are. File Butler never makes the folder: if `Chemistry/Reference` is missing, filing stops and says so.

## Safer crash recovery

If File Butler stops partway through a move (a crash, a restart, a full disk), it now keeps any edit you made to the original after the move began, keeps half-finished recovery copies for you to check instead of using them, and applies its database upgrades all at once or not at all. It also spots a damaged linked copy and a Drive upload that stalls or reports the wrong size.

## Updating

Install this update on both PCs: open Settings → Updates & help and choose Update now. Then update WorkWork in Settings on each PC, so the Chemistry reference folder rule is there. Content Factory's own update brings the new Review wording; until then the button still works and only its note reads as before.

/* WorkWork's reader (app/curriculum.mjs) runs a unit's last section on into whatever follows the list: a note, the
 * section count, or, for a course's last section, the rest of the decisions file. That text always starts with
 * Markdown (*, #, > or ---), which a section title never holds, so the title ends there. The words are WorkWork's;
 * only the text that isn't part of the title is dropped. Once WorkWork's reader stops at the list, this does nothing. */
export const sectionTitle = (title) => String(title ?? '').split(/\s+(?=[*#>]|---)/)[0].trim();

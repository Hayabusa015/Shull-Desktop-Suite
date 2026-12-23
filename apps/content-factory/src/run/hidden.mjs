/* Finished-with jobs Matt has taken off the Queue and Review lists. Only the lists change: the documents, the job
 * folder, the Library and the Unit map stay as they are, and a removed job can be put back. The ids are kept in
 * this computer's settings. Only a job that is saved, cancelled or sent back can be removed, and one that is no
 * longer any of those shows again, so nothing that still needs Matt is ever out of sight. */

const ids = (settings) => (Array.isArray(settings?.hiddenJobs) ? settings.hiddenJobs.filter((x) => typeof x === 'string') : []);

export const canHide = (key) => ['filed', 'cancelled', 'sent-back'].includes(key);

export const isHidden = (settings, jobId, key) => canHide(key) && ids(settings).includes(jobId);

/** The settings patch that takes these jobs off the lists. */
export const hide = (settings, jobIds) => ({ hiddenJobs: [...new Set([...ids(settings), ...jobIds])] });

/** The settings patch that puts these jobs back. */
export const unhide = (settings, jobIds) => ({ hiddenJobs: ids(settings).filter((x) => !jobIds.includes(x)) });

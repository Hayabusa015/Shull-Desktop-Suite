/* Closing a creator's session once its work is done: /exit, as it is typed by hand, and then seeing it through.
 * It used to be typed once and left at that. A job whose helper had left a program running then stood still on
 * Claude Code's question about it, with its pictures and every job behind it waiting (Matt, 2026-12-23). */
import { plainText } from './alerts.mjs';

/** "Background work is running … ❯ 1. Exit and stop tasks": asked while a program the session started still runs. */
const ASKS = /[❯›>]\s*1\.\s*Exit\b/;

/**
 * @param {{write: Function, kill: Function}} proc the session's terminal
 * @param {object} [o]
 * @param {number} [o.quietMs] how long it may say nothing before it is told again
 * @param {number} [o.tries]   how often it is told before its terminal is ended
 * @param {() => void} [o.onForce] called just before that
 */
export function closer(proc, { quietMs = 8000, tries = 3, onForce = () => {} } = {}) {
  let told = 0, said = '', at = 0;
  const type = async (keys) => { said = ''; at = Date.now(); await proc.write(keys); };
  const start = async () => { told += 1; await type('/exit\r'); };
  return {
    /** It has been told to close. */
    get on() { return told > 0; },
    start,
    hear(d) { if (told) { said = (said + d).slice(-20000); at = Date.now(); } },
    /** Look again, every few seconds, until the session is gone. The work is over, so what still runs can stop: the marked answer. */
    async step() {
      if (!told) return;
      if (ASKS.test(plainText(said))) await type('\r');
      else if (Date.now() - at < quietMs) return;
      else if (told < tries) await start();
      else { onForce(); await proc.kill(); }
    },
  };
}

import type { RulePackInfo } from '@shull/shared-types';

/** "Rules: WorkWork clone @ bfad000" or "Rules: built-in @ bfad000 (no WorkWork clone)" (ADR-0023 Part 2 §4). */
export function rulesLabel(r: RulePackInfo): string {
  const at = r.commit ? ` @ ${r.commit.slice(0, 7)}` : '';
  if (r.origin.live) return `Rules: WorkWork clone${at}${r.origin.localChanges ? ' + local edits' : ''}`;
  return `Rules: built-in${at} (${r.origin.fallbackReason ? "WorkWork clone couldn't be read" : 'no WorkWork clone'})`;
}

/** Something about the rules needs Matt's attention. */
export function rulesProblem(r: RulePackInfo): string | null {
  return r.origin.fallbackReason ?? r.origin.namingDrift ?? null;
}

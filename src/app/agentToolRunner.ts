// Runs one agent tool call against the open project. The in-app chat and the MCP bridge
// share it, so both get the same checks and the same report of what changed.
import { runEditQaAudit } from '../engine/editQaEngine';
import { getSemanticIndex } from '../engine/semanticIndexClient';
import type { Language, MagicAction } from '../types/studio';
import { searchTimelineVisually } from './visualSearch';
import {
  buildTimelineBrief,
  diffTimeline,
  mergeSearchResults,
  toolFindMoments,
  toolGetMedia,
  toolGetTimeline,
  toolGetTranscript,
  toolSearchTranscript,
  validateActions,
  type AgentContext,
} from './chatAgentTools';

/** `onSkipped` hears about actions that did not run because an earlier one in the list failed. */
export type ApplyActions = (
  actions: MagicAction[],
  signal?: AbortSignal,
  onSkipped?: (types: string[], reason: string) => void
) => Promise<string | null>;

export interface AgentToolDeps {
  getContext: () => AgentContext;
  applyActions: ApplyActions;
  lang: Language;
  signal?: AbortSignal;
}

export function raceWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(new DOMException('aborted', 'AbortError'));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new DOMException('aborted', 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (val) => {
        signal.removeEventListener('abort', onAbort);
        resolve(val);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

/** Actions that leave the project as it is even when they work. */
const VIEW_ONLY = new Set(['seek', 'zoom_timeline', 'open_export', 'scan_viral_clips', 'run_edit_qa']);

export type AgentToolStatus = 'applied' | 'partial' | 'no_change' | 'error';

/** One honest word for a tool result, for callers that do not read the whole change report. */
export function agentToolStatus(result: Record<string, unknown>): AgentToolStatus {
  if (typeof result.error === 'string' || result.appliedCount === 0) return 'error';
  if (Array.isArray(result.errors) && result.errors.length > 0) return 'partial';
  const changes = result.changes as { nothingChanged?: boolean } | undefined;
  const applied = (result.appliedActions ?? []) as MagicAction[];
  if (changes?.nothingChanged && !applied.every((a) => VIEW_ONLY.has(a.type))) return 'no_change';
  return 'applied';
}

const aborted = () => new DOMException('aborted', 'AbortError');

export async function runAgentTool(
  call: { name: string; args?: Record<string, unknown> },
  { getContext, applyActions, lang, signal }: AgentToolDeps
): Promise<Record<string, unknown>> {
  if (signal?.aborted) throw aborted();
  const ctx = getContext();
  const args = call.args ?? {};
  try {
    switch (call.name) {
      case 'get_timeline':
        return toolGetTimeline(ctx);
      case 'get_media':
        return toolGetMedia(ctx);
      case 'get_transcript':
        return toolGetTranscript(ctx, args);
      case 'search_transcript': {
        const mode = args.mode === 'keyword' || args.mode === 'meaning' ? args.mode : 'auto';
        const keyword = mode === 'meaning' ? null : toolSearchTranscript(ctx, args);
        if (mode === 'keyword') return keyword!;
        const query = String(args.query ?? '');
        const meaning = await raceWithAbort(getSemanticIndex().search(query), signal);
        return mergeSearchResults(keyword, meaning, query);
      }
      case 'search_visual':
        return await searchTimelineVisually(ctx, args, signal);
      case 'find_moments':
        return toolFindMoments(ctx, args);
      case 'run_edit_qa': {
        if (args.autoFix) {
          await raceWithAbort(applyActions([{ type: 'apply_qa_fixes' } as MagicAction], signal), signal);
          await new Promise((r) => setTimeout(r, 80));
        }
        const report = runEditQaAudit(getContext().project, lang);
        return {
          overall: report.overall,
          passedCount: report.passedCount,
          warnCount: report.warnCount,
          failCount: report.failCount,
          autoFixed: Boolean(args.autoFix),
          items: report.items.map((it) => ({
            id: it.id,
            severity: it.severity,
            title: it.title,
            detail: it.detail,
            metric: it.metric,
            fixable: it.fixable,
            timestamps: it.timestamps?.slice(0, 6),
          })),
        };
      }
      case 'edit_timeline': {
        const actions = Array.isArray(args.actions) ? (args.actions as MagicAction[]) : [];
        if (actions.length === 0) return { error: 'actions array is empty or invalid.' };
        const { valid, errors } = validateActions(actions, ctx.project, ctx.selectedClipId);
        if (valid.length === 0) return { appliedCount: 0, errors };
        const before = ctx.project;
        let summary: string | null = null;
        let skipped = 0;
        try {
          summary = await raceWithAbort(
            applyActions(valid, signal, (types, reason) => {
              skipped = types.length;
              errors.push(`Not applied (${types.join(', ')}): ${reason}`);
            }),
            signal
          );
        } catch (e) {
          if ((e as { name?: string })?.name === 'AbortError' || signal?.aborted) throw aborted();
          return { appliedCount: 0, errors: [...errors, e instanceof Error ? e.message : String(e)] };
        }
        if (signal?.aborted) throw aborted();
        // Let React commit the new project before reading it back.
        await new Promise((r) => setTimeout(r, 60));
        const after = getContext();
        return {
          appliedCount: valid.length - skipped,
          appliedActions: skipped ? valid.slice(0, valid.length - skipped) : valid,
          summary,
          ...(errors.length ? { errors } : {}),
          timelineNow: buildTimelineBrief(after),
          changes: diffTimeline(before, after.project),
        };
      }
      default:
        return { error: `Unknown tool ${call.name}.` };
    }
  } catch (e) {
    if ((e as { name?: string })?.name === 'AbortError' || signal?.aborted) throw aborted();
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

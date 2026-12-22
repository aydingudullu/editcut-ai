// The model lists actions in the order it wants them. Some change the project in one
// synchronous commit, others are long-running tools; this keeps the listed order.
import type { MagicAction } from '../types/studio';

/** Actions that applyMagicActions runs through a studio tool instead of the synchronous project commit. */
export const ASYNC_ACTION_TYPES: ReadonlySet<string> = new Set([
  'cut_to_beat',
  'auto_balance_audio',
  'jump_cut_silences',
  'remove_silences',
  'assemble_match_highlights',
  'assemble_auto_edit',
  'transcribe_media',
  'translate_captions',
  'dub_project',
  'detect_speakers',
  'scan_viral_clips',
  'apply_viral_clip',
  'run_face_tracking',
  'convert_to_shorts',
  'auto_broll',
  'apply_jl_cut',
  'snap_cuts_to_beats',
  'select_best_takes',
  'run_edit_qa',
  'apply_qa_fixes',
  'open_export',
  'zoom_timeline',
  'undo',
  'redo',
]);

/** Neighbouring synchronous actions share a batch (one undo step); every tool action is its own batch. */
export function splitActionBatches(actions: MagicAction[]): MagicAction[][] {
  const out: MagicAction[][] = [];
  let sync: MagicAction[] | null = null;
  for (const a of actions) {
    if (ASYNC_ACTION_TYPES.has(a.type)) {
      sync = null;
      out.push([a]);
    } else if (sync) {
      sync.push(a);
    } else {
      sync = [a];
      out.push(sync);
    }
  }
  return out;
}

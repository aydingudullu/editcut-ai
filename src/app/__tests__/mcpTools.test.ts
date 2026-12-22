import { describe, expect, it, vi } from 'vitest';
import { ALLOWED_MCP_ACTION_TYPES } from '../../../server/actionCatalog';
import { McpHub } from '../../../server/mcpHub';
import { toToolReply } from '../../../server/mcpRoutes';
import { checkActions, describeActions, MCP_INSTRUCTIONS, MCP_TOOL_DEFINITIONS, toStudioCall } from '../../../server/mcpTools';
import type { MagicAction, ProjectState, TimelineClip } from '../../types/studio';
import { agentToolStatus, runAgentTool } from '../agentToolRunner';
import type { AgentContext } from '../chatAgentTools';
import { createEmptyProject } from '../projectFactory';

const clip = (id: string, startTime: number, duration: number) =>
  ({
    id, name: id, type: 'video', trackId: 'V1', assetId: 'a', startTime, duration, sourceOffset: 0, speed: 1, volume: 1,
    color: { lut: 'none' }, transform: {}, transitionIn: 'none', transitionOut: 'none',
  }) as unknown as TimelineClip;

describe('MCP tools', () => {
  // The tools used to send names the studio never read, which did nothing without an error.
  it('maps every tool onto parameters the action schema knows', () => {
    const serverSide = new Set(['execute_prompt', 'get_action_catalog', 'get_command_result']);
    for (const tool of MCP_TOOL_DEFINITIONS) {
      if (serverSide.has(tool.name)) continue;
      const props = (tool.inputSchema.properties ?? {}) as Record<string, { type?: string; enum?: string[] }>;
      const args = Object.fromEntries(
        Object.entries(props).map(([k, p]) => [
          k,
          p.enum?.[0] ?? (p.type === 'number' ? 1 : p.type === 'boolean' ? true : p.type === 'array' ? [{ type: 'undo' }] : 'x'),
        ])
      );
      const call = toStudioCall(tool.name, args);
      expect(call, tool.name).not.toBeNull();
      expect(call!.errors, tool.name).toEqual([]);
      if (call!.tool === 'edit_timeline') expect((call!.args.actions as unknown[]).length, tool.name).toBeGreaterThan(0);
    }
    expect(toStudioCall('toString', {})).toBeNull();
  });

  it('sends the values the user gave to the three tools that lost them', () => {
    const first = (name: string, args: Record<string, unknown>) =>
      (toStudioCall(name, args)!.args.actions as Array<Record<string, unknown>>)[0];
    expect(first('cut_by_transcript', { text: 'fiyat' })).toMatchObject({ query: 'fiyat', keep: false });
    expect(first('apply_jl_cut', { mode: 'l_cut' })).toMatchObject({ cutType: 'l_cut' });
    expect(first('snap_cuts_to_beats', { maxSnapWindowSec: 0.1 })).toMatchObject({ toleranceSec: 0.1 });
  });

  it('refuses unknown actions and parameters instead of dropping them', () => {
    const { actions, errors } = checkActions([{ type: 'undo' }, { type: 'nope' }, { type: 'apply_jl_cut', mode: 'l_cut' }]);
    expect(actions).toEqual([{ type: 'undo' }]);
    expect(errors).toHaveLength(2);
  });

  it('describes actions and stays under the length clients cut texts at', () => {
    const text = (describeActions(['dub_project']) as { actions: string }).actions;
    expect(text).toContain('originalAudioHandling');
    expect(text.split('\n')).toHaveLength(1);
    expect(MCP_INSTRUCTIONS.length).toBeLessThan(2048);
    for (const t of MCP_TOOL_DEFINITIONS) expect(t.description.length, t.name).toBeLessThan(2048);
  });
});

describe('MCP hub', () => {
  it('says "running" for long work and keeps the result for a later poll', async () => {
    const hub = new McpHub(ALLOWED_MCP_ACTION_TYPES);
    hub.connectTab('r', 'a', { write: vi.fn() } as never);
    const item = hub.enqueueToolCall('r', 'edit_timeline', { actions: [{ type: 'transcribe_media' }] }, 't');
    expect((await hub.waitForAck('r', item.id, 5)).status).toBe('running');
    hub.ackCommands('r', [item.id], 'applied', '', { summary: 'ok' });
    expect(await hub.waitForAck('r', item.id, 5)).toMatchObject({ status: 'applied', result: { summary: 'ok' } });
  });

  it('sends each command to one tab, the last one used, and waits for it to finish', () => {
    const hub = new McpHub(ALLOWED_MCP_ACTION_TYPES);
    const tabs = { a: { write: vi.fn() }, b: { write: vi.fn() } };
    hub.connectTab('r', 'a', tabs.a as never);
    hub.connectTab('r', 'b', tabs.b as never);
    const commands = (id: 'a' | 'b') => tabs[id].write.mock.calls.filter(([m]) => m.startsWith('event: command')).length;
    const undo = () => hub.enqueueToolCall('r', 'edit_timeline', { actions: [{ type: 'undo' }] }, 't');

    hub.updateSnapshot('r', { projectName: 'A' }, 'a', 0);
    hub.updateSnapshot('r', { projectName: 'B' }, 'b', 60_000);
    expect(hub.getRoom('r').latestTimelineSnapshot.projectName).toBe('A');
    const first = undo();
    expect([commands('a'), commands('b')]).toEqual([1, 0]);

    // The user moves to B while A still works: the next command stays behind the first one.
    hub.updateSnapshot('r', { projectName: 'A' }, 'a', 60_000);
    hub.updateSnapshot('r', { projectName: 'B' }, 'b', 0);
    const second = undo();
    expect([commands('a'), commands('b')]).toEqual([2, 0]);
    hub.ackCommands('r', [first.id, second.id], 'applied');
    undo();
    expect([commands('a'), commands('b')]).toEqual([2, 1]);

    hub.disconnectTab('r', 'b', tabs.b as never);
    undo();
    expect(commands('a')).toBe(3);
  });

  it('cancels a command that no tab picked up', async () => {
    const hub = new McpHub(ALLOWED_MCP_ACTION_TYPES);
    expect(hub.isStudioOnline('r')).toBe(false);
    hub.updateSnapshot('r', {});
    expect(hub.isStudioOnline('r')).toBe(true);
    const item = hub.enqueueToolCall('r', 'edit_timeline', { actions: [{ type: 'undo' }] }, 't');
    expect((await hub.waitForAck('r', item.id, 5)).status).toBe('error');
    expect(hub.drainQueue('r')).toEqual([]);
  });

  it('returns frames as images and never reports a partly applied edit as applied', () => {
    const shown = toToolReply('c', { status: 'applied', result: { times: [1], frames: [{ timeSec: 1, jpegBase64: 'QQ==' }] } });
    expect(shown.images).toEqual([{ type: 'image', data: 'QQ==', mimeType: 'image/jpeg' }]);
    expect(shown.data).not.toHaveProperty('frames');
    expect(toToolReply('c', { status: 'applied', result: {} }, ['#2: unknown']).data.status).toBe('partial');
  });
});

describe('edit results', () => {
  const run = async (actions: MagicAction[], after?: (p: ProjectState) => ProjectState, skip?: string) => {
    let project = { ...createEmptyProject('tr'), clips: [clip('c1', 0, 10), clip('c2', 10, 10)] };
    const applied: MagicAction[][] = [];
    const result = await runAgentTool(
      { name: 'edit_timeline', args: { actions } },
      {
        lang: 'tr',
        getContext: () => ({ project, assets: [], scenes: [], selectedClipId: null, playhead: 0 }) as AgentContext,
        applyActions: async (list, _signal, onSkipped) => {
          applied.push(list);
          if (after) project = after(project) as typeof project;
          if (skip) onSkipped?.([skip], 'failed');
          return null;
        },
      }
    );
    return { status: agentToolStatus(result), applied, result };
  };

  it('does not touch another clip when the id is wrong or missing', async () => {
    for (const a of [{ type: 'delete_clip', clipId: 'nope' }, { type: 'delete_clip' }, { type: 'split_clip', timeSec: 99 }]) {
      const r = await run([a]);
      expect(r.status).toBe('error');
      expect(r.applied).toEqual([]);
    }
  });

  it('tells an edit without effect, a partial edit and a real edit apart', async () => {
    expect((await run([{ type: 'remove_filler_words' }])).status).toBe('no_change');
    expect((await run([{ type: 'seek', timeSec: 3 }])).status).toBe('applied');
    const drop = (p: ProjectState) => ({ ...p, clips: p.clips.slice(1) });
    expect((await run([{ type: 'delete_clip', clipId: 'c1' }], drop)).status).toBe('applied');
    const partial = await run([{ type: 'delete_clip', clipId: 'c1' }, { type: 'transcribe_media' }], drop, 'transcribe_media');
    expect(partial.status).toBe('partial');
    expect(partial.result.appliedCount).toBe(1);
  });
});

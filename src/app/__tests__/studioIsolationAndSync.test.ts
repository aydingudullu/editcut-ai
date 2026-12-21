import { describe, expect, it } from 'vitest';
import { AuthStore } from '../../../server/auth';
import { StudioStore, utcDayKey } from '../../../server/studioStore';
import { McpHub } from '../../../server/mcpHub';
import {
  getEffectiveDailyLimit,
  resolveAiQuotaConfig,
  SETTING_DAILY_AI_QUOTA,
} from '../../../server/aiQuota';

describe('StudioStore per-user isolation, MCP tokens, AI quota & project sync', () => {
  function setupStores() {
    const authStore = new AuthStore(':memory:');
    const admin = authStore.createUser('admin', 'hash_a', 'admin');
    const alice = authStore.createUser('alice', 'hash_b', 'user');
    const bob = authStore.createUser('bob', 'hash_c', 'user');
    const studioStore = new StudioStore(authStore.getDb(), { enforceUserForeignKey: true });
    return { authStore, studioStore, admin, alice, bob };
  }

  it('creates, verifies, and isolates per-user hashed MCP tokens', () => {
    const { authStore, studioStore, alice, bob } = setupStores();
    try {
      const created = studioStore.createMcpToken(alice.id, 'Claude Desktop');
      expect(created.token.startsWith('cc_mcp_')).toBe(true);
      expect(created.prefix.endsWith('...')).toBe(true);

      // Listing never returns raw token
      const listed = studioStore.listMcpTokens(alice.id);
      expect(listed).toHaveLength(1);
      expect((listed[0] as unknown as { token?: string }).token).toBeUndefined();
      expect(studioStore.listMcpTokens(bob.id)).toHaveLength(0);

      // Verification maps token strictly to Alice
      const verified = studioStore.verifyMcpToken(created.token);
      expect(verified?.userId).toBe(alice.id);

      // Bob cannot revoke Alice's token
      expect(studioStore.revokeMcpToken(bob.id, created.id)).toBe(false);
      expect(studioStore.verifyMcpToken(created.token)).not.toBeNull();

      // Alice can revoke her own token; verification immediately fails
      expect(studioStore.revokeMcpToken(alice.id, created.id)).toBe(true);
      expect(studioStore.verifyMcpToken(created.token)).toBeNull();
    } finally {
      authStore.close();
    }
  });

  it('enforces per-user daily cloud AI quota, UTC reset, and admin unlimited policy', () => {
    const { authStore, studioStore, admin, alice, bob } = setupStores();
    try {
      const config = resolveAiQuotaConfig({ DAILY_AI_QUOTA: '2', ADMIN_AI_QUOTA_UNLIMITED: 'true' });
      const day1 = Date.UTC(2026, 4, 10, 12, 0, 0);
      const day2 = Date.UTC(2026, 4, 11, 0, 1, 0);

      const aliceLimit = getEffectiveDailyLimit(studioStore, config, alice);
      const adminLimit = getEffectiveDailyLimit(studioStore, config, admin);
      expect(aliceLimit).toBe(2);
      expect(adminLimit).toBeNull();

      const r1 = studioStore.consumeAiQuota(alice.id, aliceLimit, day1);
      const r2 = studioStore.consumeAiQuota(alice.id, aliceLimit, day1);
      const r3 = studioStore.consumeAiQuota(alice.id, aliceLimit, day1);
      expect(r1.allowed).toBe(true);
      expect(r1.remaining).toBe(1);
      expect(r2.allowed).toBe(true);
      expect(r2.remaining).toBe(0);
      expect(r3.allowed).toBe(false);
      expect(r3.used).toBe(2);

      // Bob has an independent quota bucket
      const bobR1 = studioStore.consumeAiQuota(bob.id, aliceLimit, day1);
      expect(bobR1.allowed).toBe(true);
      expect(bobR1.used).toBe(1);

      // Next UTC day resets Alice's counter
      const nextDay = studioStore.consumeAiQuota(alice.id, aliceLimit, day2);
      expect(nextDay.allowed).toBe(true);
      expect(nextDay.used).toBe(1);
      expect(nextDay.dayKey).toBe(utcDayKey(day2));

      // Admin setting override applies dynamically
      studioStore.setSetting(SETTING_DAILY_AI_QUOTA, '10');
      expect(getEffectiveDailyLimit(studioStore, config, alice)).toBe(10);

      // Admin unlimited still tracks usage without blocking
      const adm = studioStore.consumeAiQuota(admin.id, adminLimit, day1);
      expect(adm.allowed).toBe(true);
      expect(adm.unlimited).toBe(true);
      expect(adm.used).toBe(1);
    } finally {
      authStore.close();
    }
  });

  it('syncs cloud projects in SQLite with strict cross-user ownership isolation', () => {
    const { authStore, studioStore, alice, bob } = setupStores();
    try {
      const saved1 = studioStore.upsertProject(alice.id, {
        id: 'match_2026_final',
        name: 'Derbi 2 Saat',
        aspectRatio: '16:9',
        durationSec: 7200,
        clipCount: 3,
        captionCount: 4200,
        payload: { id: 'match_2026_final', name: 'Derbi 2 Saat', clips: [{ id: 'c1' }] },
      });
      expect(saved1.version).toBe(1);
      expect(saved1.captionCount).toBe(4200);

      const saved2 = studioStore.upsertProject(alice.id, {
        id: 'match_2026_final',
        name: 'Derbi 2 Saat (Rev 2)',
        durationSec: 7100,
        clipCount: 4,
        captionCount: 4210,
        payload: { id: 'match_2026_final', name: 'Derbi 2 Saat (Rev 2)', clips: [{ id: 'c1' }] },
      });
      expect(saved2.version).toBe(2);

      // Bob cannot see, read, or delete Alice's project
      expect(studioStore.listProjects(bob.id)).toHaveLength(0);
      expect(studioStore.getProject(bob.id, 'match_2026_final')).toBeNull();
      expect(studioStore.deleteProject(bob.id, 'match_2026_final')).toBe(false);

      // Alice reads and deletes her own project cleanly
      const loaded = studioStore.getProject(alice.id, 'match_2026_final');
      expect(loaded?.name).toBe('Derbi 2 Saat (Rev 2)');
      expect(studioStore.deleteProject(alice.id, 'match_2026_final')).toBe(true);
      expect(studioStore.listProjects(alice.id)).toHaveLength(0);
    } finally {
      authStore.close();
    }
  });

  it('isolates live MCP rooms, snapshots, and command queues per user', () => {
    const hub = new McpHub(new Set(['seek', 'remove_filler_words']));
    hub.updateSnapshot('user:1', { projectName: 'Alice Match', playhead: 42 });
    hub.updateSnapshot('user:2', { projectName: 'Bob Vlog', playhead: 7 });

    const cmd = hub.enqueueValidatedAction('user:1', { type: 'seek', timeSec: 99 }, 'claude');
    expect(cmd).not.toBeNull();

    // User 2's queue and snapshot remain completely untouched
    expect(hub.drainQueue('user:2')).toHaveLength(0);
    expect(hub.getRoom('user:2').latestTimelineSnapshot.projectName).toBe('Bob Vlog');

    // User 1 receives their queued command
    const drained = hub.drainQueue('user:1');
    expect(drained).toHaveLength(1);
    expect(drained[0].action.timeSec).toBe(99);
    expect(hub.getRoom('user:1').latestTimelineSnapshot.projectName).toBe('Alice Match');
  });
});

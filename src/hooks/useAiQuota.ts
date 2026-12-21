import { useCallback, useEffect, useState } from 'react';

export interface AiQuotaState {
  dayKey: string;
  used: number;
  limit: number | null;
  remaining: number | null;
  resetAt: number;
  unlimited: boolean;
}

/**
 * Tracks the authenticated user's daily server-side cloud AI quota (/api/ai/quota)
 * and lets admins adjust the default standard daily limit.
 */
export function useAiQuota() {
  const [quota, setQuota] = useState<AiQuotaState | null>(null);
  const [standardDailyLimit, setStandardDailyLimit] = useState<number>(60);
  const [isAdmin, setIsAdmin] = useState(false);
  const [isLoadingQuota, setIsLoadingQuota] = useState(false);

  const refreshQuota = useCallback(async () => {
    setIsLoadingQuota(true);
    try {
      const resp = await fetch('/api/ai/quota', { cache: 'no-store' });
      if (!resp.ok) return;
      const data = (await resp.json()) as {
        quota?: AiQuotaState;
        standardDailyLimit?: number;
        role?: string;
      };
      if (data.quota) setQuota(data.quota);
      if (typeof data.standardDailyLimit === 'number') {
        setStandardDailyLimit(data.standardDailyLimit);
      }
      setIsAdmin(data.role === 'admin');
    } catch {
      // ignore transient errors
    } finally {
      setIsLoadingQuota(false);
    }
  }, []);

  useEffect(() => {
    void refreshQuota();
  }, [refreshQuota]);

  const updateStandardDailyLimit = useCallback(async (dailyLimit: number): Promise<boolean> => {
    try {
      const resp = await fetch('/api/ai/quota/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dailyLimit }),
      });
      if (!resp.ok) return false;
      const data = (await resp.json()) as { standardDailyLimit?: number; quota?: AiQuotaState };
      if (typeof data.standardDailyLimit === 'number') setStandardDailyLimit(data.standardDailyLimit);
      if (data.quota) setQuota(data.quota);
      return true;
    } catch {
      return false;
    }
  }, []);

  return {
    quota,
    standardDailyLimit,
    isAdmin,
    isLoadingQuota,
    refreshQuota,
    updateStandardDailyLimit,
  };
}

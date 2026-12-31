import { beforeEach, describe, expect, it, vi } from 'vitest';

const connectMock = vi.fn();
vi.mock('../src/db/client.js', () => ({
  default: { connect: (...args: unknown[]) => connectMock(...args) },
}));

const { updateUserStreak } = await import('../src/services/user-streak.js');

function txFor(row: Record<string, unknown>) {
  const updated = { ...row };
  return {
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      if (sql.includes('FROM users')) return { rows: [row] };
      if (sql.startsWith('UPDATE users')) {
        updated.streak_count = params?.[1];
        updated.last_streak_qualified_at = params?.[2];
        updated.total_calls = params?.[3];
        return { rows: [updated] };
      }
      return { rows: [] };
    }),
    release: vi.fn(),
  };
}

const base = {
  phone_number: '+15551234567',
  streak_count: 3,
  total_calls: 3,
  first_call_at: new Date('2026-01-01T00:00:00Z'),
  last_streak_qualified_at: new Date('2026-01-03T12:00:00Z'),
};

beforeEach(() => connectMock.mockReset());

describe('updateUserStreak boundaries', () => {
  it('does not increment before 24 hours', async () => {
    const tx = txFor(base);
    connectMock.mockResolvedValue(tx);
    const result = await updateUserStreak('+15551234567', new Date('2026-01-04T11:59:59Z'));
    expect(result.streakCount).toBe(3);
    expect(result.totalCalls).toBe(4);
  });

  it('increments at exactly 24 hours', async () => {
    const tx = txFor(base);
    connectMock.mockResolvedValue(tx);
    const result = await updateUserStreak('+15551234567', new Date('2026-01-04T12:00:00Z'));
    expect(result.streakCount).toBe(4);
  });

  it('resets at exactly 48 hours', async () => {
    const tx = txFor(base);
    connectMock.mockResolvedValue(tx);
    const result = await updateUserStreak('+15551234567', new Date('2026-01-05T12:00:00Z'));
    expect(result.streakCount).toBe(1);
  });
});

import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import seedData from '../data/seed-solo-jogja-2027.json';
import type { SharedTrip } from '../types/trip';
import {
  analyzeBackupDropRisks,
  analyzeSnapshotSummaryDropRisks,
  fetchCloudTripSnapshotPayload,
  listCloudTripSnapshots,
} from './tripSnapshots';

const pilotTrip = seedData as unknown as SharedTrip;

describe('Cloud Restore Points & Backup Drop-Risk Guard', () => {
  it('flags exact collection reductions when a JSON backup has fewer transactions, ideas, or stops than current state', () => {
    const currentTrip: SharedTrip = {
      ...pilotTrip,
      contentIdeas: [
        {
          id: 'i-1',
          title: 'Idea 1',
          referenceUrl: 'https://instagram.com/reel/1',
          platform: 'instagram',
          status: 'to-shoot',
          showInPlan: false,
          createdBy: 'm-kris',
          createdAt: '2026-12-01T10:00:00Z',
        },
        {
          id: 'i-2',
          title: 'Idea 2',
          referenceUrl: 'https://instagram.com/reel/2',
          platform: 'instagram',
          status: 'to-shoot',
          showInPlan: false,
          createdBy: 'm-kris',
          createdAt: '2026-12-02T10:00:00Z',
        },
        {
          id: 'i-3',
          title: 'Idea 3',
          referenceUrl: 'https://instagram.com/reel/3',
          platform: 'instagram',
          status: 'to-shoot',
          showInPlan: false,
          createdBy: 'm-kris',
          createdAt: '2026-12-03T10:00:00Z',
        },
      ],
    };

    const olderBackup: SharedTrip = {
      ...pilotTrip,
      transactions: pilotTrip.transactions.slice(0, Math.max(0, pilotTrip.transactions.length - 2)),
      contentIdeas: [currentTrip.contentIdeas![0]],
    };

    const warnings = analyzeBackupDropRisks(currentTrip, olderBackup);
    expect(warnings.some((w) => w.field === 'transactions' && w.delta === 2)).toBe(true);
    expect(warnings.some((w) => w.field === 'contentIdeas' && w.delta === 2)).toBe(true);
    expect(warnings.find((w) => w.field === 'contentIdeas')?.message).toContain(
      '1 in backup vs 3 currently saved (-2)',
    );

    // No warnings when incoming backup is equal or richer
    expect(analyzeBackupDropRisks(olderBackup, currentTrip)).toEqual([]);
  });

  it('flags snapshot summary drop risks before downloading full snapshot payload', () => {
    const risks = analyzeSnapshotSummaryDropRisks(
      {
        ...pilotTrip,
        contentIdeas: [
          {
            id: 'i-1',
            title: 'Idea 1',
            referenceUrl: 'https://tiktok.com/@a/video/1',
            platform: 'tiktok',
            status: 'to-shoot',
            showInPlan: false,
            createdBy: 'm-kris',
            createdAt: '2026-12-01T10:00:00Z',
          },
          {
            id: 'i-2',
            title: 'Idea 2',
            referenceUrl: 'https://tiktok.com/@a/video/2',
            platform: 'tiktok',
            status: 'to-shoot',
            showInPlan: false,
            createdBy: 'm-kris',
            createdAt: '2026-12-02T10:00:00Z',
          },
        ],
      },
      {
        id: 12,
        tripCode: 'SOLO-27',
        revision: 4,
        actorName: 'Chika',
        actionSummary: 'Transaction saved',
        savedAt: '2026-12-07T09:34:41Z',
        txCount: pilotTrip.transactions.length,
        ideasCount: 0,
        stopsCount: pilotTrip.itinerary.length,
        membersCount: pilotTrip.members.length,
      },
    );

    expect(risks).toHaveLength(1);
    expect(risks[0]).toContain('Content Ideas: 0 in snapshot vs 2 currently saved (-2)');
  });

  it('lists cloud snapshot metadata via lightweight RPC and gracefully handles undeployed schema', async () => {
    const rpcOk = vi.fn().mockResolvedValue({
      data: [
        {
          id: 42,
          trip_code: 'SOLO-27',
          revision: 9,
          actor_name: 'Chika',
          action_summary: 'Transaction saved',
          saved_at: '2026-12-08T03:00:00Z',
          tx_count: 18,
          ideas_count: 6,
          stops_count: 43,
          members_count: 10,
        },
      ],
      error: null,
    });

    const okRes = await listCloudTripSnapshots('solo-27', {
      client: { rpc: rpcOk } as unknown as SupabaseClient,
    });
    expect(okRes.ok).toBe(true);
    expect(okRes.snapshots).toHaveLength(1);
    expect(okRes.snapshots[0]).toMatchObject({
      id: 42,
      tripCode: 'SOLO-27',
      revision: 9,
      actorName: 'Chika',
      txCount: 18,
      ideasCount: 6,
    });

    const rpcMissing = vi.fn().mockResolvedValue({
      data: null,
      error: { code: 'PGRST202', message: 'Could not find the function public.list_trip_snapshots' },
    });
    const missingRes = await listCloudTripSnapshots('SOLO-27', {
      client: { rpc: rpcMissing } as unknown as SupabaseClient,
    });
    expect(missingRes.ok).toBe(false);
    expect(missingRes.notDeployed).toBe(true);
  });

  it('fetches and normalizes a single archived snapshot payload by ID', async () => {
    const maybeSingle = vi.fn().mockResolvedValue({
      data: {
        payload: { ...pilotTrip, revision: 8, title: 'Archived Snapshot Rev 8' },
        saved_at: '2026-12-08T02:15:00Z',
      },
      error: null,
    });
    const eqCode = vi.fn().mockReturnValue({ maybeSingle });
    const eqId = vi.fn().mockReturnValue({ eq: eqCode });
    const select = vi.fn().mockReturnValue({ eq: eqId });
    const from = vi.fn().mockReturnValue({ select });

    const res = await fetchCloudTripSnapshotPayload('SOLO-27', 42, {
      client: { from } as unknown as SupabaseClient,
    });

    expect(res.ok).toBe(true);
    expect(res.trip?.title).toBe('Archived Snapshot Rev 8');
    expect(res.trip?.revision).toBe(8);
  });
});

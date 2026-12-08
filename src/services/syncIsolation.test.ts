import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import seedData from '../data/seed-solo-jogja-2027.json';
import type { LocalPersonalData, OfflineQueueItem, SharedTrip } from '../types/trip';
import {
  applyRemoteSharedTrip,
  formatSupabaseError,
  normalizeSharedTripPayload,
  pullLatestSharedTrip,
  pushOrQueueSharedTrip,
  shouldApplyRemoteTrip,
} from './supabaseSync';

const pilotTrip = seedData as unknown as SharedTrip;

function createMockSupabaseSelectClient(result: {
  data: { payload: SharedTrip; updated_at: string } | null;
  error: unknown;
}): SupabaseClient {
  const maybeSingle = vi.fn().mockResolvedValue(result);
  const eq = vi.fn().mockReturnValue({ maybeSingle });
  const ilike = vi.fn().mockReturnValue({ maybeSingle });
  const select = vi.fn().mockReturnValue({ eq, ilike });
  const from = vi.fn().mockReturnValue({ select });
  return { from } as unknown as SupabaseClient;
}

describe('Dual-Layer Isolation & Cross-Device Layer-1 Sync', () => {
  it('NEVER overwrites Layer 2 (local_personal: Personal Prep, Personal Wallet, activeMemberId) when pulling Layer 1 remote updates', async () => {
    const sharedStore = new Map<string, SharedTrip>();
    const localStore = new Map<string, LocalPersonalData>();

    const userLocalBefore: LocalPersonalData = {
      tripId: pilotTrip.id,
      activeMemberId: 'm-kris',
      coverBlob: null,
      personalTransactions: [
        {
          id: 'ptx-1',
          tripId: pilotTrip.id,
          direction: 'out',
          pocket: 'personal',
          title: 'Soto Triwindu',
          amount: 25_000,
          date: '2027-02-12',
          createdAt: '2027-02-12T08:15:00+07:00',
          updatedAt: '2027-02-12T08:15:00+07:00',
        },
      ],
      personalPrep: [
        { id: 'pp-1', title: 'ID Card / KTP', done: true },
        { id: 'pp-2', title: 'Powerbank', done: true },
      ],
      localAlbumPhotos: [],
      updatedAt: '2026-11-21T10:00:00+07:00',
    };
    localStore.set(pilotTrip.id, userLocalBefore);

    const sharedHeroUrl =
      'https://example.supabase.co/storage/v1/object/public/trip-assets/SOLO-27/hero-123.jpg';
    const remoteUpdate: SharedTrip = {
      ...pilotTrip,
      title: 'Solo – Jogja (Updated)',
      coverPhotoUrl: sharedHeroUrl,
      members: pilotTrip.members.map((m) =>
        m.id === 'm-kris' ? { ...m, passcode: '2580' } : m,
      ),
      groupPrep: [
        ...pilotTrip.groupPrep,
        { id: 'gp-new', title: 'Confirm train snacks', done: false, assigneeId: 'm-rani' },
      ],
      transactions: [
        ...pilotTrip.transactions,
        {
          id: 'leaked-personal',
          tripId: pilotTrip.id,
          direction: 'out',
          pocket: 'personal',
          title: 'Should be stripped',
          amount: 10_000,
          date: '2027-02-12',
          createdAt: '2027-02-12T09:00:00+07:00',
          updatedAt: '2027-02-12T09:00:00+07:00',
        },
      ],
    };

    const persisted = await applyRemoteSharedTrip(
      remoteUpdate,
      async (trip) => {
        sharedStore.set(trip.id, trip);
      },
      '2026-11-23T07:30:00Z',
    );

    expect(sharedStore.get(pilotTrip.id)?.title).toBe('Solo – Jogja (Updated)');
    expect(sharedStore.get(pilotTrip.id)?.coverPhotoUrl).toBe(sharedHeroUrl);
    expect(persisted.coverPhotoUrl).toBe(sharedHeroUrl);
    expect(persisted.heroCoverUrl).toBe(sharedHeroUrl);
    expect(persisted.members.find((m) => m.id === 'm-kris')?.passcode).toBe('2580');
    expect(persisted.transactions.some((tx) => tx.pocket === 'personal')).toBe(false);
    expect(persisted.groupPrep.some((t) => t.id === 'gp-new')).toBe(true);
    expect(persisted.updatedAt).toBe('2026-11-23T07:30:00Z');

    const userLocalAfter = localStore.get(pilotTrip.id);
    expect(userLocalAfter).toEqual(userLocalBefore);
    expect(userLocalAfter?.personalPrep).toHaveLength(2);
    expect(userLocalAfter?.personalTransactions[0].title).toBe('Soto Triwindu');
    expect(userLocalAfter?.activeMemberId).toBe('m-kris');
  });

  it('promotes legacy heroCoverUrl to canonical coverPhotoUrl inside Layer 1 sync payloads', () => {
    const legacyUrl =
      'https://example.supabase.co/storage/v1/object/public/trip-assets/SOLO-27/hero-legacy.jpg';
    const normalized = normalizeSharedTripPayload({
      ...pilotTrip,
      coverPhotoUrl: undefined,
      heroCoverUrl: legacyUrl,
    });

    expect(normalized.coverPhotoUrl).toBe(legacyUrl);
    expect(normalized.heroCoverUrl).toBe(legacyUrl);
  });

  it('applies newer remote Supabase snapshots over older local seeds and honors force sync', () => {
    const localOlder: SharedTrip = {
      ...pilotTrip,
      updatedAt: '2026-11-21T12:00:00+07:00',
    };
    const remoteNewer: SharedTrip = {
      ...pilotTrip,
      coverPhotoUrl:
        'https://example.supabase.co/storage/v1/object/public/trip-assets/SOLO-27/hero-999.jpg',
      updatedAt: '2026-11-23T07:45:00Z',
    };

    expect(shouldApplyRemoteTrip(localOlder, remoteNewer)).toBe(true);
    expect(
      shouldApplyRemoteTrip(remoteNewer, localOlder, {
        hasPendingLocalMutations: true,
      }),
    ).toBe(false);
    expect(shouldApplyRemoteTrip(remoteNewer, localOlder, { force: true })).toBe(true);
  });

  it('does NOT let an offline queue flush failure block pullLatestSharedTrip from fetching shared_trips', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const remoteHeroUrl =
      'https://example.supabase.co/storage/v1/object/public/trip-assets/SOLO-27/hero-fresh.jpg';
    const localOlder: SharedTrip = {
      ...pilotTrip,
      coverPhotoUrl: undefined,
      heroCoverUrl: undefined,
      updatedAt: '2026-11-21T12:00:00+07:00',
    };
    const remoteTrip: SharedTrip = {
      ...pilotTrip,
      coverPhotoUrl: remoteHeroUrl,
      updatedAt: '2026-11-23T08:00:00Z',
    };

    const mockClient = createMockSupabaseSelectClient({
      data: { payload: remoteTrip, updated_at: '2026-11-23T08:00:00Z' },
      error: null,
    });
    const persistedTrips: SharedTrip[] = [];

    const res = await pullLatestSharedTrip('SOLO-27', localOlder, {
      force: false,
      deps: {
        client: mockClient,
        isOnline: true,
        getQueue: async (): Promise<OfflineQueueItem[]> => [
          {
            id: 'q-corrupt',
            tripId: localOlder.id,
            entity: 'trip',
            action: 'upsert',
            payload: localOlder,
            timestamp: '2026-11-21T12:01:00Z',
          },
        ],
        flushQueue: async () => {
          throw new Error('Corrupt offline queue item');
        },
        persistShared: async (t) => {
          persistedTrips.push(t);
        },
      },
    });

    expect(res.status).toBe('updated');
    expect(res.trip?.coverPhotoUrl).toBe(remoteHeroUrl);
    expect(persistedTrips).toHaveLength(1);
    expect(persistedTrips[0].coverPhotoUrl).toBe(remoteHeroUrl);
    errSpy.mockRestore();
  });

  it('surfaces real Supabase error code and message when pullLatestSharedTrip fails', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const mockClient = createMockSupabaseSelectClient({
      data: null,
      error: { code: '42501', message: 'permission denied for table shared_trips' },
    });

    const res = await pullLatestSharedTrip('SOLO-27', pilotTrip, {
      force: true,
      deps: {
        client: mockClient,
        isOnline: true,
      },
    });

    expect(res.status).toBe('error');
    expect(res.errorMessage).toContain('42501');
    expect(res.errorMessage).toContain('permission denied for table shared_trips');
    expect(formatSupabaseError(new Error('Failed to fetch'))).toBe('Failed to fetch');
    errSpy.mockRestore();
  });

  it('falls back to direct upsert when RPC is missing and surfaces real push error on failure', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    // 1. Missing RPC -> direct upsert succeeds
    const upsertOk = vi.fn().mockResolvedValue({ error: null });
    const clientFallbackOk = {
      rpc: vi.fn().mockResolvedValue({
        error: { code: 'PGRST202', message: 'Could not find the function public.create_or_mutate_trip' },
      }),
      from: vi.fn().mockReturnValue({ upsert: upsertOk }),
    } as unknown as SupabaseClient;

    const okRes = await pushOrQueueSharedTrip(pilotTrip, {
      client: clientFallbackOk,
      isOnline: true,
      enqueue: vi.fn(),
    });
    expect(okRes.status).toBe('synced');
    expect(upsertOk).toHaveBeenCalledTimes(1);

    // 2. PIN mismatch or RLS failure -> returns queued with real errorMessage
    const enqueueMock = vi.fn().mockResolvedValue({});
    const clientDenied = {
      rpc: vi.fn().mockResolvedValue({
        error: { code: 'P0001', message: 'Invalid crew edit PIN' },
      }),
    } as unknown as SupabaseClient;

    const failRes = await pushOrQueueSharedTrip(pilotTrip, {
      client: clientDenied,
      isOnline: true,
      enqueue: enqueueMock,
    });
    expect(failRes.status).toBe('queued');
    expect(failRes.errorMessage).toContain('Invalid crew edit PIN');
    expect(enqueueMock).toHaveBeenCalledTimes(1);

    warnSpy.mockRestore();
    errSpy.mockRestore();
  });

  it('blocks stale-device overwrites when Supabase already has a strictly newer updated_at, unless allowStaleOverwrite is true', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const newerCloudTrip: SharedTrip = {
      ...pilotTrip,
      title: 'Cloud Latest Crew Names',
      updatedAt: '2026-11-30T14:00:00.000Z',
    };
    const staleLocalTrip: SharedTrip = {
      ...pilotTrip,
      title: 'Old Cached Snapshot',
      updatedAt: '2026-12-01T09:11:03.581Z',
    };

    const maybeSingle = vi.fn().mockResolvedValue({
      data: { payload: newerCloudTrip, updated_at: '2026-11-30T14:00:00.000Z' },
      error: null,
    });
    const eq = vi.fn().mockReturnValue({ maybeSingle });
    const ilike = vi.fn().mockReturnValue({ maybeSingle });
    const select = vi.fn().mockReturnValue({ eq, ilike });
    const rpc = vi.fn().mockResolvedValue({ error: null });
    const client = {
      from: vi.fn().mockReturnValue({ select }),
      rpc,
    } as unknown as SupabaseClient;

    const persistMock = vi.fn().mockResolvedValue(undefined);
    const conflictRes = await pushOrQueueSharedTrip(staleLocalTrip, {
      client,
      isOnline: true,
      expectedUpdatedAt: '2026-11-24T08:00:00.000Z',
      persistShared: persistMock,
    });

    expect(conflictRes.status).toBe('conflict');
    expect(conflictRes.remoteTrip?.title).toBe('Cloud Latest Crew Names');
    expect(rpc).not.toHaveBeenCalled();
    expect(persistMock).toHaveBeenCalledTimes(1);

    // Intentional JSON backup restore with allowStaleOverwrite: true succeeds
    const forceRes = await pushOrQueueSharedTrip(staleLocalTrip, {
      client,
      isOnline: true,
      expectedUpdatedAt: '2026-11-24T08:00:00.000Z',
      allowStaleOverwrite: true,
      persistShared: persistMock,
    });
    expect(forceRes.status).toBe('synced');
    expect(rpc).toHaveBeenCalledTimes(1);

    warnSpy.mockRestore();
  });

  it("allows Chika's rapid consecutive Wallet edits even when Supabase server updated_at is ahead of phone clock (zero false conflict)", async () => {
    const cloudRev3: SharedTrip = {
      ...pilotTrip,
      revision: 3,
      updatedAt: "2026-12-08T10:00:02.900Z", // Supabase server clock ~2.8s ahead of phone
    };
    const chikaNextEdit: SharedTrip = {
      ...pilotTrip,
      revision: 4,
      transactions: [
        ...pilotTrip.transactions,
        {
          id: "tx-chika-new",
          tripId: pilotTrip.id,
          direction: "in",
          pocket: "pool",
          title: "Setoran Chika",
          amount: 250_000,
          date: "2026-12-08",
          createdAt: "2026-12-08T10:00:00.100Z",
          updatedAt: "2026-12-08T10:00:00.100Z",
        },
      ],
      updatedAt: "2026-12-08T10:00:00.100Z", // phone clock behind server!
    };

    const maybeSingle = vi.fn().mockResolvedValue({
      data: { payload: cloudRev3, updated_at: "2026-12-08T10:00:02.900Z" },
      error: null,
    });
    const eq = vi.fn().mockReturnValue({ maybeSingle });
    const ilike = vi.fn().mockReturnValue({ maybeSingle });
    const select = vi.fn().mockReturnValue({ eq, ilike });
    const rpc = vi.fn().mockResolvedValue({
      data: { ok: true, revision: 4, updated_at: "2026-12-08T10:00:03.400Z" },
      error: null,
    });
    const client = {
      from: vi.fn().mockReturnValue({ select }),
      rpc,
    } as unknown as SupabaseClient;

    const res = await pushOrQueueSharedTrip(chikaNextEdit, {
      client,
      isOnline: true,
      expectedRevision: 3,
      expectedUpdatedAt: "2026-12-08T10:00:00.050Z",
    });

    expect(res.status).toBe("synced");
    expect(res.serverRevision).toBe(4);
    expect(res.serverUpdatedAt).toBe("2026-12-08T10:00:03.400Z");
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("blocks stale unversioned or older-revision clients (e.g. GitHub Pages origin) and recovers cleanly from Postgres STALE_REVISION", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const cloudRev5: SharedTrip = {
      ...pilotTrip,
      revision: 5,
      title: "Latest Vercel Data Rev 5",
      updatedAt: "2026-12-08T09:00:00.000Z",
    };
    const staleOriginPayload: SharedTrip = {
      ...pilotTrip,
      revision: 0,
      title: "Stale GitHub Pages Snapshot",
      updatedAt: "2026-12-08T10:30:00.000Z", // even with a newer phone clock!
    };

    const maybeSingle = vi.fn().mockResolvedValue({
      data: { payload: cloudRev5, updated_at: "2026-12-08T09:00:00.000Z" },
      error: null,
    });
    const eq = vi.fn().mockReturnValue({ maybeSingle });
    const ilike = vi.fn().mockReturnValue({ maybeSingle });
    const select = vi.fn().mockReturnValue({ eq, ilike });
    const rpc = vi.fn().mockResolvedValue({
      error: { code: "P0001", message: "STALE_REVISION: cloud revision 5 is newer than incoming 1" },
    });
    const client = {
      from: vi.fn().mockReturnValue({ select }),
      rpc,
    } as unknown as SupabaseClient;

    const persistMock = vi.fn().mockResolvedValue(undefined);
    const enqueueMock = vi.fn().mockResolvedValue({});

    // 1. Pre-flight check blocks revision 0 against cloud revision 5 before RPC
    const preflightRes = await pushOrQueueSharedTrip(staleOriginPayload, {
      client,
      isOnline: true,
      expectedRevision: 0,
      persistShared: persistMock,
      enqueue: enqueueMock,
    });
    expect(preflightRes.status).toBe("conflict");
    expect(preflightRes.remoteTrip?.revision).toBe(5);
    expect(rpc).not.toHaveBeenCalled();
    expect(enqueueMock).not.toHaveBeenCalled();

    // 2. Even without expectedRevision, Postgres STALE_REVISION rejection pulls cloud instead of enqueueing stale data
    const serverGuardRes = await pushOrQueueSharedTrip(staleOriginPayload, {
      client,
      isOnline: true,
      persistShared: persistMock,
      enqueue: enqueueMock,
    });
    expect(serverGuardRes.status).toBe("conflict");
    expect(serverGuardRes.remoteTrip?.title).toBe("Latest Vercel Data Rev 5");
    expect(enqueueMock).not.toHaveBeenCalled();

    warnSpy.mockRestore();
  });

  it("always applies Chika's higher-revision remote update on Kris's device even if Kris's phone clock is ahead", () => {
    const krisLocal: SharedTrip = {
      ...pilotTrip,
      revision: 3,
      updatedAt: "2026-12-08T10:15:00.000Z", // Kris clock 10 minutes fast
    };
    const chikaRemote: SharedTrip = {
      ...pilotTrip,
      revision: 4,
      transactions: [
        ...pilotTrip.transactions,
        {
          id: "tx-chika-fund",
          tripId: pilotTrip.id,
          direction: "in",
          pocket: "fundraise",
          title: "Dana Usaha Chika",
          amount: 175_500,
          date: "2026-12-08",
          createdAt: "2026-12-08T10:05:00.000Z",
          updatedAt: "2026-12-08T10:05:00.000Z",
        },
      ],
      updatedAt: "2026-12-08T10:05:00.000Z",
    };

    expect(shouldApplyRemoteTrip(krisLocal, chikaRemote)).toBe(true);
    // Same revision & timestamp tie-breaker detects new transactions too
    expect(
      shouldApplyRemoteTrip(
        { ...krisLocal, revision: 4, updatedAt: chikaRemote.updatedAt },
        chikaRemote,
      ),
    ).toBe(true);
  });
});

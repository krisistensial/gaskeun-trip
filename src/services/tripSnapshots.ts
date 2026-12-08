import type { SupabaseClient } from '@supabase/supabase-js';
import type { SharedTrip } from '../types/trip';
import {
  formatSupabaseError,
  getSupabaseClient,
  normalizeSharedTripPayload,
} from './supabaseSync';

export interface TripSnapshotSummary {
  id: number;
  tripCode: string;
  revision: number;
  actorName: string;
  actionSummary: string;
  savedAt: string;
  txCount: number;
  ideasCount: number;
  stopsCount: number;
  membersCount: number;
}

export interface SnapshotListResult {
  ok: boolean;
  snapshots: TripSnapshotSummary[];
  notDeployed?: boolean;
  errorMessage?: string;
}

export interface SnapshotPayloadResult {
  ok: boolean;
  trip?: SharedTrip;
  errorMessage?: string;
}

export interface BackupDropWarning {
  field: 'transactions' | 'contentIdeas' | 'itinerary' | 'budgetPockets' | 'members' | 'groupPrep';
  label: string;
  currentCount: number;
  incomingCount: number;
  delta: number;
  message: string;
}

function isSnapshotSchemaMissing(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { code?: string; message?: string };
  const code = String(e.code ?? '').toUpperCase();
  const msg = String(e.message ?? '').toLowerCase();
  return (
    code === 'PGRST202' ||
    code === '42883' ||
    code === '42P01' ||
    msg.includes('list_trip_snapshots') ||
    msg.includes('shared_trips_history')
  );
}

/**
 * Compares the currently active shared trip against an incoming JSON backup (or snapshot)
 * and reports any collections that would lose items if restored.
 */
export function analyzeBackupDropRisks(
  currentTrip: SharedTrip | null | undefined,
  candidateTrip: SharedTrip | null | undefined,
): BackupDropWarning[] {
  if (!currentTrip || !candidateTrip) return [];

  const checks: Array<{
    field: BackupDropWarning['field'];
    label: string;
    currentCount: number;
    incomingCount: number;
  }> = [
    {
      field: 'transactions',
      label: 'Wallet Transactions',
      currentCount: Array.isArray(currentTrip.transactions) ? currentTrip.transactions.length : 0,
      incomingCount: Array.isArray(candidateTrip.transactions)
        ? candidateTrip.transactions.length
        : 0,
    },
    {
      field: 'contentIdeas',
      label: 'Content Ideas',
      currentCount: Array.isArray(currentTrip.contentIdeas) ? currentTrip.contentIdeas.length : 0,
      incomingCount: Array.isArray(candidateTrip.contentIdeas)
        ? candidateTrip.contentIdeas.length
        : 0,
    },
    {
      field: 'itinerary',
      label: 'Plan Stops',
      currentCount: Array.isArray(currentTrip.itinerary) ? currentTrip.itinerary.length : 0,
      incomingCount: Array.isArray(candidateTrip.itinerary) ? candidateTrip.itinerary.length : 0,
    },
    {
      field: 'budgetPockets',
      label: 'Budget Pockets',
      currentCount: Array.isArray(currentTrip.budgetPockets)
        ? currentTrip.budgetPockets.length
        : 0,
      incomingCount: Array.isArray(candidateTrip.budgetPockets)
        ? candidateTrip.budgetPockets.length
        : 0,
    },
    {
      field: 'members',
      label: 'Crew Members',
      currentCount: Array.isArray(currentTrip.members) ? currentTrip.members.length : 0,
      incomingCount: Array.isArray(candidateTrip.members) ? candidateTrip.members.length : 0,
    },
    {
      field: 'groupPrep',
      label: 'Group Prep Tasks',
      currentCount: Array.isArray(currentTrip.groupPrep) ? currentTrip.groupPrep.length : 0,
      incomingCount: Array.isArray(candidateTrip.groupPrep) ? candidateTrip.groupPrep.length : 0,
    },
  ];

  const warnings: BackupDropWarning[] = [];
  for (const c of checks) {
    if (c.incomingCount < c.currentCount) {
      const delta = c.currentCount - c.incomingCount;
      warnings.push({
        ...c,
        delta,
        message: `${c.label}: ${c.incomingCount} in backup vs ${c.currentCount} currently saved (-${delta})`,
      });
    }
  }
  return warnings;
}

/**
 * Compares the active trip against a lightweight cloud snapshot summary (before downloading its full payload).
 */
export function analyzeSnapshotSummaryDropRisks(
  currentTrip: SharedTrip | null | undefined,
  summary: TripSnapshotSummary | null | undefined,
): string[] {
  if (!currentTrip || !summary) return [];
  const items: string[] = [];
  const curTx = currentTrip.transactions?.length ?? 0;
  const curIdeas = currentTrip.contentIdeas?.length ?? 0;
  const curStops = currentTrip.itinerary?.length ?? 0;
  const curMembers = currentTrip.members?.length ?? 0;

  if (summary.txCount < curTx) {
    items.push(
      `Wallet Transactions: ${summary.txCount} in snapshot vs ${curTx} currently saved (-${curTx - summary.txCount})`,
    );
  }
  if (summary.ideasCount < curIdeas) {
    items.push(
      `Content Ideas: ${summary.ideasCount} in snapshot vs ${curIdeas} currently saved (-${curIdeas - summary.ideasCount})`,
    );
  }
  if (summary.stopsCount < curStops) {
    items.push(
      `Plan Stops: ${summary.stopsCount} in snapshot vs ${curStops} currently saved (-${curStops - summary.stopsCount})`,
    );
  }
  if (summary.membersCount < curMembers) {
    items.push(
      `Crew Members: ${summary.membersCount} in snapshot vs ${curMembers} currently saved (-${curMembers - summary.membersCount})`,
    );
  }
  return items;
}

/**
 * Lists metadata for recent automatic cloud snapshots (`shared_trips_history`) via lightweight RPC.
 */
export async function listCloudTripSnapshots(
  tripCode: string,
  options?: { limit?: number; client?: SupabaseClient | null },
): Promise<SnapshotListResult> {
  const client = options && 'client' in options ? options.client : getSupabaseClient();
  const cleanCode = tripCode.trim().toUpperCase();
  if (!client || !cleanCode) {
    return { ok: false, snapshots: [], errorMessage: 'Cloud sync not configured' };
  }

  try {
    const res = await client.rpc('list_trip_snapshots', {
      p_code: cleanCode,
      p_limit: options?.limit ?? 30,
    });

    if (res.error) {
      if (isSnapshotSchemaMissing(res.error)) {
        return {
          ok: false,
          snapshots: [],
          notDeployed: true,
          errorMessage: 'Cloud Restore Points SQL is not enabled on Supabase yet',
        };
      }
      return { ok: false, snapshots: [], errorMessage: formatSupabaseError(res.error) };
    }

    const rows = Array.isArray(res.data) ? res.data : [];
    const snapshots: TripSnapshotSummary[] = rows
      .map((r: Record<string, unknown>) => ({
        id: Number(r.id) || 0,
        tripCode: String(r.trip_code ?? cleanCode).toUpperCase(),
        revision: Number(r.revision) || 0,
        actorName: String(r.actor_name ?? 'Crew'),
        actionSummary: String(r.action_summary ?? 'Saved snapshot'),
        savedAt: String(r.saved_at ?? ''),
        txCount: Number(r.tx_count) || 0,
        ideasCount: Number(r.ideas_count) || 0,
        stopsCount: Number(r.stops_count) || 0,
        membersCount: Number(r.members_count) || 0,
      }))
      .filter((s) => s.id > 0);

    return { ok: true, snapshots };
  } catch (err) {
    return { ok: false, snapshots: [], errorMessage: formatSupabaseError(err) };
  }
}

/**
 * Fetches a single archived snapshot payload from `public.shared_trips_history` by ID.
 */
export async function fetchCloudTripSnapshotPayload(
  tripCode: string,
  snapshotId: number,
  options?: { client?: SupabaseClient | null },
): Promise<SnapshotPayloadResult> {
  const client = options && 'client' in options ? options.client : getSupabaseClient();
  const cleanCode = tripCode.trim().toUpperCase();
  if (!client || !cleanCode || !Number.isFinite(snapshotId) || snapshotId <= 0) {
    return { ok: false, errorMessage: 'Invalid snapshot request' };
  }

  try {
    const res = await client
      .from('shared_trips_history')
      .select('payload, saved_at')
      .eq('id', snapshotId)
      .eq('trip_code', cleanCode)
      .maybeSingle();

    if (res.error) {
      return { ok: false, errorMessage: formatSupabaseError(res.error) };
    }

    const row = res.data as { payload?: SharedTrip; saved_at?: string } | null;
    if (!row?.payload || !row.payload.id || !row.payload.code) {
      return { ok: false, errorMessage: 'Snapshot payload not found' };
    }

    const normalized = normalizeSharedTripPayload(row.payload, row.saved_at);
    return { ok: true, trip: normalized };
  } catch (err) {
    return { ok: false, errorMessage: formatSupabaseError(err) };
  }
}

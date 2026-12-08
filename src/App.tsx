import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import seedData from './data/seed-solo-jogja-2027.json';
import { Avatar, ConfirmDialog, GaskeunLoader, Toast, type ToastTone } from './components/atoms';
import { ExpandingGlassDock } from './components/organisms/ExpandingGlassDock';
import { OnboardingTour } from './components/organisms/OnboardingTour';
import { TripMenuSheet, type HomePhase } from './components/organisms/TripMenuSheet';
import { VideoSpotlightModal } from './components/organisms/VideoSpotlightModal';
import { OverlayProvider } from './context/OverlayContext';
import { useKeyboardOffset } from './hooks/useVisualViewport';
import { LandingGateScreen } from './features/gate/LandingGateScreen';
import { WhoAreYouScreen } from './features/gate/WhoAreYouScreen';
import { HomeScreen } from './features/home/HomeScreen';
import {
  createDefaultPersonalBags,
  ensureSeedTrip,
  getLocalPersonal,
  getSharedTripByCode,
  listSharedTrips,
  saveLocalAlbumPhotos,
  saveLocalPersonal,
  savePersonalBags,
  savePersonalPrep,
  saveSharedTrip,
  setActiveMemberLocal,
  upsertPersonalTransaction,
} from './services/db';
import { fetchDriveAlbumWithStatus, isAssetFileName } from './services/gdriveAlbum';
import { appendEditLog } from './services/activityLog';
import {
  countUnreadMessages,
  createChatPoll,
  createStickerChatMessage,
  createTextChatMessage,
  extractMentionedMemberIds,
  loadChatLastRead,
  filterVisibleMessagesForMember,
  filterVisiblePollsForMember,
  MAX_CHAT_MESSAGES,
  mergeChatDeliveryReceipts,
  mergeChatMessages,
  mergeChatPolls,
  mergeChatReadReceipts,
  saveChatLastRead,
  toggleMessageReaction,
  togglePollVote,
} from './services/chat';
import {
  appendClearedChatIds,
  enqueuePendingChatItem,
  fetchOlderRemoteChatMessages,
  fetchRemoteChatMessages,
  flushPendingChatQueue,
  getPendingChatMessageIds,
  loadClearedChatIds,
  loadLocalChatCache,
  markMultipleRemoteChatDeleted,
  patchRemoteChatReaction,
  removePendingChatItem,
  saveLocalChatCache,
  subscribeToCrewChat,
  upsertRemoteChatMessage,
  type CrewChatChannelController,
} from './services/chatSync';
import {
  buildCrewRadarTarget,
  getConvoyStatusInfo,
  mergeCrewLivePins,
  subscribeToCrewRadar,
  type CrewRadarController,
} from './services/crewRadar';
import { triggerFeedback } from './services/feedback';
import {
  clearDeviceNotificationsByTag,
  formatChatNotificationCopy,
  formatTripUpdateNotificationCopy,
  shouldFireOsNotification,
  showDeviceNotification,
} from './services/notifications';
import {
  dispatchBackgroundPush,
  ensureWebPushSubscription,
  type BackgroundPushDispatchPayload,
} from './services/pushNotifications';
import { uploadSharedImage } from './services/mediaUploader';
import {
  getMemberEditScopes,
  isHostMember,
  setMemberPasscodeInTrip,
  toggleMemberEditScopeByHost,
} from './services/permissions';
import type { CroppedImageResult } from './services/photoCrop';
import {
  hasCompletedTour,
  markTourCompleted,
} from './services/onboardingTour';
import { pwaHistory, useBackHandler } from './services/pwaHistory';
import {
  clearActiveSession,
  filterJoinedTrips,
  loadJoinedTripCodes,
  loadSavedSession,
  recordJoinedTripCode,
  saveActiveSession,
} from './services/session';
import {
  applyRemoteSharedTrip,
  fetchRemoteTripByCode,
  flushOfflineMutationQueue,
  pullLatestSharedTrip,
  pushOrQueueSharedTrip,
  shouldApplyRemoteTrip,
  subscribeToSharedTrip,
  subscribeToTripPresence,
} from './services/supabaseSync';
import { buildInviteUrl } from './services/tripFactory';
import {
  hasSeenSpotlightVideo,
  markSpotlightVideoSeen,
  type SpotlightVideoKind,
} from './services/videoModals';
import {
  analyzeBackupDropRisks,
  type TripSnapshotSummary,
} from './services/tripSnapshots';
import type {
  AlbumPhoto,
  ChatDeliveryReceipt,
  ChatMessage,
  ChatReadReceipt,
  ChatReplyPreview,
  ChatWallpaperConfig,
  DockTabId,
  LocalPersonalData,
  OnlinePresenceUser,
  PrepBag,
  PrepTask,
  RouteTarget,
  SharedTrip,
  Transaction,
  TripEditScope,
  ConvoyStatusKind,
  CrewLivePin,
} from './types/trip';
import './App.css';

// Route & Heavy Sheet Code-Splitting (keeps initial Home bundle lean & fast on mobile)
const PlanScreen = lazy(() =>
  import('./features/plan/PlanScreen').then((m) => ({ default: m.PlanScreen })),
);
const RouteMapView = lazy(() =>
  import('./features/plan/RouteMapView').then((m) => ({ default: m.RouteMapView })),
);
const WalletScreen = lazy(() =>
  import('./features/wallet/WalletScreen').then((m) => ({ default: m.WalletScreen })),
);
const AlbumScreen = lazy(() =>
  import('./features/album/AlbumScreen').then((m) => ({ default: m.AlbumScreen })),
);
const PrepScreen = lazy(() =>
  import('./features/prep/PrepScreen').then((m) => ({ default: m.PrepScreen })),
);
const CreateTripScreen = lazy(() =>
  import('./features/gate/CreateTripScreen').then((m) => ({ default: m.CreateTripScreen })),
);
const TripSettingsSheet = lazy(() =>
  import('./components/organisms/TripSettingsSheet').then((m) => ({
    default: m.TripSettingsSheet,
  })),
);
const CrewChatScreen = lazy(() =>
  import('./features/chat/CrewChatScreen').then((m) => ({
    default: m.CrewChatScreen,
  })),
);
const TripRecapSheet = lazy(() =>
  import('./components/organisms/TripRecapSheet').then((m) => ({
    default: m.TripRecapSheet,
  })),
);

type AppRoute = 'landing' | 'who' | 'create' | 'hub';

const pilotSeed = seedData as unknown as SharedTrip;
const defaultCoverPath = `${import.meta.env.BASE_URL}assets/default-cover.svg`;

const DRIVE_ALBUM_CACHE_PREFIX = 'gaskeun_drive_album_v1_';
const VIEW_ONLY_STORAGE_KEY = 'gaskeun_view_only_mode';

function loadViewOnlyMode(): boolean {
  try {
    return localStorage.getItem(VIEW_ONLY_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function loadCachedDrivePhotos(tripId: string): AlbumPhoto[] {
  try {
    const raw = localStorage.getItem(`${DRIVE_ALBUM_CACHE_PREFIX}${tripId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as AlbumPhoto[];
    return Array.isArray(parsed) ? parsed.filter((p) => p && typeof p.url === 'string') : [];
  } catch {
    return [];
  }
}

function saveCachedDrivePhotos(tripId: string, photos: AlbumPhoto[]): void {
  try {
    localStorage.setItem(`${DRIVE_ALBUM_CACHE_PREFIX}${tripId}`, JSON.stringify(photos.slice(0, 40)));
  } catch {
    // ignore storage quota errors
  }
}

export default function App() {
  useKeyboardOffset();

  const [route, setRoute] = useState<AppRoute>('landing');
  const [savedTrips, setSavedTrips] = useState<SharedTrip[]>([pilotSeed]);
  const [joinedTripCodes, setJoinedTripCodes] = useState<string[]>(() => loadJoinedTripCodes());
  const [activeTrip, setActiveTrip] = useState<SharedTrip>(pilotSeed);
  const [localData, setLocalData] = useState<LocalPersonalData | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [lastSyncError, setLastSyncError] = useState<string | null>(null);
  const [isSyncingCloud, setIsSyncingCloud] = useState<boolean>(false);
  const [onlineMembers, setOnlineMembers] = useState<OnlinePresenceUser[]>([]);
  const [liveRadarPins, setLiveRadarPins] = useState<Record<string, CrewLivePin>>({});
  const [driveAlbumPhotos, setDriveAlbumPhotos] = useState<AlbumPhoto[]>(() =>
    loadCachedDrivePhotos(pilotSeed.id),
  );

  const [activeTab, setActiveTab] = useState<DockTabId>('home');
  const [phase, setPhase] = useState<HomePhase>('pre-trip');
  const [hasRevealedDock, setHasRevealedDock] = useState<boolean>(false);
  const [viewOnlyMode, setViewOnlyMode] = useState<boolean>(() => loadViewOnlyMode());

  const [activeRouteTarget, setActiveRouteTarget] = useState<RouteTarget | null>(null);
  const [tourOpen, setTourOpen] = useState(false);
  const [bootstrapDone, setBootstrapDone] = useState(false);
  const [videoModal, setVideoModal] = useState<{
    open: boolean;
    kind: SpotlightVideoKind;
    autoOpened: boolean;
  }>({ open: false, kind: 'marketing', autoOpened: true });
  const [chatOpen, setChatOpen] = useState(false);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [hasMoreOlderChat, setHasMoreOlderChat] = useState(false);
  const [loadingOlderChat, setLoadingOlderChat] = useState(false);
  const [clearedChatIds, setClearedChatIds] = useState<string[]>(() =>
    loadClearedChatIds(pilotSeed.code, null),
  );
  const [chatReadReceipts, setChatReadReceipts] = useState<
    Record<string, ChatReadReceipt>
  >({});
  const [chatDeliveryReceipts, setChatDeliveryReceipts] = useState<
    Record<string, ChatDeliveryReceipt>
  >({});
  const [pendingChatIds, setPendingChatIds] = useState<Set<string>>(
    () => new Set(getPendingChatMessageIds(pilotSeed.code)),
  );
  const [chatLastReadIso, setChatLastReadIso] = useState<string>('');
  const [chatTypingMap, setChatTypingMap] = useState<
    Record<string, { memberName: string; expiresAt: number }>
  >({});
  const [menuOpen, setMenuOpen] = useState(false);
  const [recapOpen, setRecapOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [pendingImportTrip, setPendingImportTrip] = useState<SharedTrip | null>(null);
  const [toast, setToast] = useState<{ open: boolean; message: string; tone: ToastTone }>({
    open: false,
    message: '',
    tone: 'success',
  });
  const [chatHeadsUp, setChatHeadsUp] = useState<{
    id: string;
    senderName: string;
    body: string;
    initials: string;
    avatarDataUrl?: string;
    avatarBg: string;
    avatarColor: string;
  } | null>(null);

  const activeTripRef = useRef<SharedTrip>(activeTrip);
  activeTripRef.current = activeTrip;
  const activeTabRef = useRef<DockTabId>(activeTab);
  activeTabRef.current = activeTab;
  const chatOpenRef = useRef<boolean>(chatOpen);
  chatOpenRef.current = chatOpen;
  const chatChannelRef = useRef<CrewChatChannelController | null>(null);
  const radarChannelRef = useRef<CrewRadarController | null>(null);
  const useSharedTripChatFallbackRef = useRef(false);
  const lastAutoPullMsRef = useRef<number>(0);
  const cloudSyncedTripCodeRef = useRef<string | null>(null);
  const chatMessagesRef = useRef<ChatMessage[]>(chatMessages);
  chatMessagesRef.current = chatMessages;
  const chatLastReadIsoRef = useRef<string>(chatLastReadIso);
  chatLastReadIsoRef.current = chatLastReadIso;
  const activeMemberIdRef = useRef<string | null>(null);
  const notifyIncomingChatRef = useRef<
    (incoming: ChatMessage, currentCode: string, fromFetch?: boolean) => void
  >(() => {});
  const chatDeliveryReceiptsRef = useRef<Record<string, ChatDeliveryReceipt>>(chatDeliveryReceipts);
  chatDeliveryReceiptsRef.current = chatDeliveryReceipts;
  const acknowledgeChatDeliveredRef = useRef<(incoming: readonly ChatMessage[]) => void>(() => {});
  const flushPendingChatRef = useRef<(code: string) => Promise<void>>(async () => {});
  const lastPushSyncMsRef = useRef<number>(0);
  const lastTripNotifMsRef = useRef<number>(0);
  const lastPushTripBroadcastMsRef = useRef<number>(0);
  const pushChainRef = useRef<Promise<void>>(Promise.resolve());
  const shellRef = useRef<HTMLElement | null>(null);

  // Option B: Show Marketing promo video pop-up once on initial Landing Gate visit
  useEffect(() => {
    if (!bootstrapDone || route !== 'landing') return;
    if (hasSeenSpotlightVideo('marketing')) return;
    const timer = window.setTimeout(() => {
      setVideoModal({ open: true, kind: 'marketing', autoOpened: true });
    }, 420);
    return () => window.clearTimeout(timer);
  }, [bootstrapDone, route]);

  // Initialize root history marker (`depth: 0`) so Android/PWA hardware Back exits cleanly only at root
  useEffect(() => {
    pwaHistory.initRoot();
  }, []);

  // Register full-screen sub-views (`RouteMapView`, `CrewChatScreen`, `CreateTripScreen`, `WhoAreYouScreen`) on the back stack
  useBackHandler(
    route === 'hub' && Boolean(activeRouteTarget),
    () => setActiveRouteTarget(null),
    'view',
    'route-map',
  );
  useBackHandler(
    route === 'hub' && !activeRouteTarget && chatOpen,
    () => setChatOpen(false),
    'view',
    'crew-chat',
  );
  useBackHandler(route === 'create', () => setRoute('landing'), 'view', 'create-trip');
  useBackHandler(route === 'who', () => setRoute('landing'), 'view', 'who-are-you');

  // Clear tab history entries & chat view whenever leaving the main Hub so Landing/Gate back stack stays clean
  useEffect(() => {
    if (route !== 'hub') {
      pwaHistory.clearByKind('tab');
      setChatOpen(false);
    }
  }, [route]);

  const handleNavigateTab = useCallback((nextTab: DockTabId) => {
    const prevTab = activeTabRef.current;
    if (prevTab === nextTab) return;
    pwaHistory.push({
      kind: 'tab',
      key: nextTab,
      onBack: () => setActiveTab(prevTab),
    });
    setActiveTab(nextTab);
  }, []);

  // Permanently keep the Floating Glass Dock visible for the session once user leaves Home or enters Live Trail View
  useEffect(() => {
    if (activeTab !== 'home' || phase === 'on-trip') {
      setHasRevealedDock(true);
    }
  }, [activeTab, phase]);

  // Reset window & root scroll position synchronously on every tab/route change so scrolled Home offsets
  // never carry over and clip the top header of Plan, Wallet, Album, or Prep.
  useLayoutEffect(() => {
    if (typeof window !== 'undefined') {
      try {
        window.scrollTo({ top: 0, left: 0, behavior: 'instant' as ScrollBehavior });
      } catch {
        window.scrollTo(0, 0);
      }
    }
    if (typeof document !== 'undefined') {
      if (document.documentElement) document.documentElement.scrollTop = 0;
      if (document.body) document.body.scrollTop = 0;
    }
    if (shellRef.current) {
      shellRef.current.scrollTop = 0;
    }
  }, [activeTab, route, activeRouteTarget]);

  const showToast = useCallback((message: string, tone: ToastTone = 'success') => {
    setToast({ open: true, message, tone });
  }, []);

  /**
   * Pulls the latest Layer-1 `SharedTrip` payload (including shared `coverPhotoUrl`,
   * Plan card covers, `contentIdeas`, and crew passcodes) from Supabase and merges
   * cleanly without touching Layer 2 (`local_personal`).
   */
  const syncActiveTripFromCloud = useCallback(
    async (
      tripCode: string,
      localSnapshot: SharedTrip | null,
      options?: { force?: boolean; notify?: boolean },
    ) => {
      if (!tripCode) return;
      setIsSyncingCloud(true);
      try {
        const res = await pullLatestSharedTrip(tripCode, localSnapshot, {
          force: options?.force,
        });
        if (res.status === 'updated' && res.trip) {
          cloudSyncedTripCodeRef.current = res.trip.code.trim().toUpperCase();
          activeTripRef.current = res.trip;
          setActiveTrip(res.trip);
          setLastSyncedAt(res.syncedAt);
          setLastSyncError(null);
          void listSharedTrips().then(setSavedTrips);
          if (options?.notify) showToast('Synced latest trip updates', 'success');
        } else if (res.status === 'up-to-date') {
          cloudSyncedTripCodeRef.current = tripCode.trim().toUpperCase();
          setLastSyncedAt(res.syncedAt);
          setLastSyncError(null);
          if (options?.notify) showToast('Already up to date', 'info');
        } else if (res.status === 'error') {
          const reason = res.errorMessage || 'Unknown Supabase error';
          setLastSyncError(reason);
          console.error('[GASKEUN Sync] Sync failed:', reason);
          if (options?.notify) showToast(`Sync failed: ${reason}`, 'error');
        } else if (options?.notify) {
          if (res.status === 'offline') showToast('Device is offline', 'info');
          else if (res.status === 'unconfigured') showToast('Cloud sync not configured', 'info');
          else if (res.status === 'not-found') showToast('No cloud copy yet — saving locally', 'info');
        }
      } finally {
        setIsSyncingCloud(false);
      }
    },
    [showToast],
  );

  // Bootstrap IndexedDB pilot seed + URL ?code= deep-link + Auto-Restore remembered session + Cloud Pull
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        await ensureSeedTrip(pilotSeed);
        const all = await listSharedTrips();
        if (!alive) return;
        setSavedTrips(all);

        const params = new URLSearchParams(window.location.search);
        const queryCode = params.get('code')?.trim().toUpperCase();
        if (queryCode) {
          const remoteMatched = await fetchRemoteTripByCode(queryCode);
          const matched = remoteMatched ?? (await getSharedTripByCode(queryCode));
          if (matched && alive) {
            const refreshed = await listSharedTrips();
            setSavedTrips(refreshed);
            const local = await getLocalPersonal(matched.id);
            setJoinedTripCodes(recordJoinedTripCode(matched.code));
            setActiveTrip(matched);
            setLocalData(local);
            if (remoteMatched) {
              cloudSyncedTripCodeRef.current = matched.code.trim().toUpperCase();
              setLastSyncedAt(new Date().toISOString());
            }
            if (local.activeMemberId) {
              saveActiveSession({
                tripCode: matched.code,
                activeMemberId: local.activeMemberId,
                pinUnlockedCodes: [],
              });
              setRoute('hub');
            } else {
              setRoute('who');
            }
            return;
          }
        }

        // Auto-remember last login session so reopening the PWA lands straight on Home,
        // then immediately pull latest updates from Supabase in the background.
        const saved = loadSavedSession();
        if (saved) {
          const restored =
            (await getSharedTripByCode(saved.tripCode)) ??
            all.find((t) => t.code.toUpperCase() === saved.tripCode.toUpperCase());
          if (restored && alive) {
            const local = await getLocalPersonal(restored.id);
            const memberId = local.activeMemberId ?? saved.activeMemberId;
            const syncedLocal =
              local.activeMemberId === memberId
                ? local
                : await setActiveMemberLocal(restored.id, memberId);
            cloudSyncedTripCodeRef.current = null;
            setJoinedTripCodes(recordJoinedTripCode(restored.code));
            setActiveTrip(restored);
            setLocalData(syncedLocal);
            setRoute('hub');
            lastAutoPullMsRef.current = Date.now();
            void syncActiveTripFromCloud(restored.code, restored, {
              force: false,
              notify: false,
            });
          }
        }
      } catch {
        // Fallback cleanly to in-memory pilot seed
      } finally {
        if (alive) setBootstrapDone(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [syncActiveTripFromCloud]);

  // Dynamic Android/PWA status bar `theme-color`: dark (#141A18) while viewing Home Hero top,
  // switching seamlessly back to soft sage-white (#F6F8F5) past the hero or on any other tab/route.
  useEffect(() => {
    const metaEl =
      (document.getElementById('dynamic-theme-color') as HTMLMetaElement | null) ??
      (document.querySelector('meta[name="theme-color"]') as HTMLMetaElement | null);
    if (!metaEl) return;

    const isHomeHeroScreen =
      route === 'hub' && !activeRouteTarget && !chatOpen && activeTab === 'home';

    const updateThemeColor = () => {
      const heroThreshold = Math.max(240, window.innerHeight * 0.55);
      const nextColor =
        isHomeHeroScreen && window.scrollY < heroThreshold ? '#141A18' : '#F6F8F5';
      if (metaEl.getAttribute('content') !== nextColor) {
        metaEl.setAttribute('content', nextColor);
      }
    };

    updateThemeColor();
    if (!isHomeHeroScreen) return;

    window.addEventListener('scroll', updateThemeColor, { passive: true });
    window.addEventListener('resize', updateThemeColor, { passive: true });
    return () => {
      window.removeEventListener('scroll', updateThemeColor);
      window.removeEventListener('resize', updateThemeColor);
    };
  }, [route, activeTab, activeRouteTarget, chatOpen]);

  // Allow browser page zoom strictly on the Home screen; lock pinch & double-tap zoom on every other page.
  const allowPageZoom =
    route === 'hub' && activeTab === 'home' && !activeRouteTarget && !chatOpen;

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const viewportMeta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
    if (viewportMeta) {
      viewportMeta.setAttribute(
        'content',
        allowPageZoom
          ? 'width=device-width, initial-scale=1.0, viewport-fit=cover, interactive-widget=resizes-content'
          : 'width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover, interactive-widget=resizes-content',
      );
    }
    document.documentElement.dataset.pageZoom = allowPageZoom ? 'on' : 'off';

    if (allowPageZoom) return;

    const isInternalPinchAllowed = (target: EventTarget | null) =>
      target instanceof Element &&
      Boolean(target.closest('.cropper-frame, .leaflet-container'));

    const blockPinch = (e: TouchEvent) => {
      if (e.touches.length > 1 && !isInternalPinchAllowed(e.target)) {
        e.preventDefault();
      }
    };
    const blockGesture = (e: Event) => {
      if (!isInternalPinchAllowed(e.target)) {
        e.preventDefault();
      }
    };

    document.addEventListener('touchstart', blockPinch, { passive: false });
    document.addEventListener('touchmove', blockPinch, { passive: false });
    document.addEventListener('gesturestart', blockGesture, { passive: false });
    return () => {
      document.removeEventListener('touchstart', blockPinch);
      document.removeEventListener('touchmove', blockPinch);
      document.removeEventListener('gesturestart', blockGesture);
    };
  }, [allowPageZoom]);

  // Realtime Supabase subscription for active trip (`postgres_changes` on `shared_trips`)
  useEffect(() => {
    if (route !== 'hub' && route !== 'who') return;
    const code = activeTrip.code;
    if (!code) return;

    const unsubscribe = subscribeToSharedTrip(code, (remoteTrip) => {
      const current = activeTripRef.current;
      if (!shouldApplyRemoteTrip(current, remoteTrip)) return;
      const prevTopLogId = current.editLog?.[0]?.id;
      const nextTopLog = remoteTrip.editLog?.[0];
      void applyRemoteSharedTrip(remoteTrip).then((persisted) => {
        activeTripRef.current = persisted;
        setActiveTrip(persisted);
        setLastSyncedAt(new Date().toISOString());
        void listSharedTrips().then(setSavedTrips);
        if (
          nextTopLog &&
          nextTopLog.id !== prevTopLogId &&
          nextTopLog.actorId !== (activeMemberIdRef.current ?? 'guest') &&
          typeof document !== 'undefined'
        ) {
          const isHidden = document.visibilityState === 'hidden';
          const hasFocus =
            typeof document.hasFocus === 'function' ? document.hasFocus() : true;
          if (
            shouldFireOsNotification(isHidden, hasFocus) &&
            Date.now() - lastTripNotifMsRef.current >= 15_000
          ) {
            lastTripNotifMsRef.current = Date.now();
            const copy = formatTripUpdateNotificationCopy({
              tripTitle: remoteTrip.title,
              actorName: nextTopLog.actorName,
              action: nextTopLog.action,
            });
            void showDeviceNotification({
              title: copy.title,
              body: copy.body,
              tag: `trip-${remoteTrip.code}`,
              messageId: nextTopLog.id,
              groupKind: 'trip',
              renotify: true,
            });
          } else if (
            !shouldFireOsNotification(isHidden, hasFocus) &&
            Date.now() - lastTripNotifMsRef.current >= 8_000
          ) {
            lastTripNotifMsRef.current = Date.now();
            showToast(`${nextTopLog.actorName}: ${nextTopLog.action}`, 'info');
          }
        }
        if (useSharedTripChatFallbackRef.current && remoteTrip.chatMessages?.length) {
          const knownIds = new Set(chatMessagesRef.current.map((m) => m.id));
          const unseenFallback = remoteTrip.chatMessages.filter((m) => !knownIds.has(m.id));
          const newestFallback = unseenFallback[unseenFallback.length - 1];
          if (unseenFallback.length > 0) {
            acknowledgeChatDeliveredRef.current(unseenFallback);
          }
          if (newestFallback) {
            notifyIncomingChatRef.current(newestFallback, remoteTrip.code, true);
          }
        }
      });
    });

    return unsubscribe;
  }, [route, activeTrip.code, showToast]);

  // Auto-pull from Supabase when tab becomes visible or window regains focus
  useEffect(() => {
    if (route !== 'hub' && route !== 'who') return;

    const triggerPull = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now - lastAutoPullMsRef.current < 2500) return;
      lastAutoPullMsRef.current = now;
      const current = activeTripRef.current;
      void syncActiveTripFromCloud(current.code, current, { force: false, notify: false });
      if (route === 'hub' && current.code) {
        const pullCode = current.code;
        if (now - lastPushSyncMsRef.current >= 60_000) {
          lastPushSyncMsRef.current = now;
          void ensureWebPushSubscription(pullCode, activeMemberIdRef.current);
        }
        void flushPendingChatRef.current(pullCode);
        if (!useSharedTripChatFallbackRef.current) {
          void fetchRemoteChatMessages(pullCode).then((res) => {
            if (!res.ok || activeTripRef.current.code !== pullCode) return;
            acknowledgeChatDeliveredRef.current(res.messages);
            setChatMessages((prev) => {
              const prevIds = new Set(prev.map((m) => m.id));
              const merged = mergeChatMessages(prev, res.messages);
              saveLocalChatCache(pullCode, merged);
              const freshIncoming = res.messages.filter((m) => !prevIds.has(m.id));
              const newest = freshIncoming[freshIncoming.length - 1];
              if (newest) notifyIncomingChatRef.current(newest, pullCode, true);
              return merged;
            });
          });
        }
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') triggerPull();
    };

    window.addEventListener('focus', triggerPull);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('focus', triggerPull);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [route, syncActiveTripFromCloud]);

  // Silent throttled pull on tab switches (handles Android PWAs where background WebSockets sleep)
  useEffect(() => {
    if (route !== 'hub') return;
    const now = Date.now();
    if (now - lastAutoPullMsRef.current < 15_000) return;
    const current = activeTripRef.current;
    if (!current?.code) return;
    lastAutoPullMsRef.current = now;
    void syncActiveTripFromCloud(current.code, current, { force: false, notify: false });
  }, [route, activeTab, syncActiveTripFromCloud]);

  // Automatically flush offline queues, re-register Web Push, and pull missed chats when connectivity returns
  useEffect(() => {
    const handleOnline = () => {
      const current = activeTripRef.current;
      const code = current?.code;
      if (code) {
        lastPushSyncMsRef.current = Date.now();
        void ensureWebPushSubscription(code, activeMemberIdRef.current);
        void flushPendingChatRef.current(code);
      }
      void flushOfflineMutationQueue().then((flushedCount) => {
        if (flushedCount > 0) {
          showToast('Synced', 'success');
        }
        const latest = activeTripRef.current;
        if (latest?.code) {
          void syncActiveTripFromCloud(latest.code, latest, { force: false, notify: false });
          if (!useSharedTripChatFallbackRef.current) {
            const pullCode = latest.code;
            void fetchRemoteChatMessages(pullCode).then((res) => {
              if (!res.ok || activeTripRef.current.code !== pullCode) return;
              acknowledgeChatDeliveredRef.current(res.messages);
              setChatMessages((prev) => {
                const prevIds = new Set(prev.map((m) => m.id));
                const merged = mergeChatMessages(prev, res.messages);
                saveLocalChatCache(pullCode, merged);
                const freshIncoming = res.messages.filter((m) => !prevIds.has(m.id));
                const newest = freshIncoming[freshIncoming.length - 1];
                if (newest) notifyIncomingChatRef.current(newest, pullCode, true);
                return merged;
              });
            });
          }
        }
      });
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [showToast, syncActiveTripFromCloud]);

  // Load cached Drive album photos immediately on trip change & silently refresh in background
  // so the Home ALBUM collage displays live photos right away without visiting the Album tab first.
  useEffect(() => {
    setDriveAlbumPhotos(loadCachedDrivePhotos(activeTrip.id));
  }, [activeTrip.id]);

  useEffect(() => {
    if (route !== 'hub') return;
    const scriptUrl = activeTrip.gdriveScriptUrl?.trim();
    if (!scriptUrl) return;

    let alive = true;
    const folderUrl = activeTrip.gdriveFolderUrl || activeTrip.albumUrl;
    const runFetch = () => {
      if (!alive) return;
      void fetchDriveAlbumWithStatus(scriptUrl, activeTrip.id, folderUrl).then((res) => {
        if (!alive || !res.ok) return;
        setDriveAlbumPhotos(res.photos);
        saveCachedDrivePhotos(activeTrip.id, res.photos);
      });
    };

    // On Album tab fetch immediately; on initial Home load defer until idle so Hero LCP wins bandwidth
    if (activeTab === 'album') {
      runFetch();
      return () => {
        alive = false;
      };
    }

    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof win.requestIdleCallback === 'function') {
      const idleId = win.requestIdleCallback(runFetch, { timeout: 3500 });
      return () => {
        alive = false;
        win.cancelIdleCallback?.(idleId);
      };
    }
    const timerId = window.setTimeout(runFetch, 2000);
    return () => {
      alive = false;
      window.clearTimeout(timerId);
    };
  }, [
    route,
    activeTab,
    activeTrip.id,
    activeTrip.gdriveScriptUrl,
    activeTrip.gdriveFolderUrl,
    activeTrip.albumUrl,
  ]);

  const handleDrivePhotosSync = useCallback(
    (photos: AlbumPhoto[]) => {
      setDriveAlbumPhotos(photos);
      saveCachedDrivePhotos(activeTrip.id, photos);
    },
    [activeTrip.id],
  );

  // Merged non-asset Album photos (Drive + Local) sorted newest-first for the Home ALBUM collage
  const homeAlbumPhotos = useMemo(() => {
    const seen = new Set<string>();
    const combined: AlbumPhoto[] = [];
    for (const p of [...driveAlbumPhotos, ...(localData?.localAlbumPhotos ?? [])]) {
      if (!p?.id || !p.url || seen.has(p.id)) continue;
      if (isAssetFileName(p.caption)) continue;
      seen.add(p.id);
      combined.push(p);
    }
    return combined.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [driveAlbumPhotos, localData?.localAlbumPhotos]);

  // Home Hero Cover is Layer 1 (`SharedTrip.coverPhotoUrl`) so every device displays the same cover
  const sharedCoverUrl = activeTrip.coverPhotoUrl || activeTrip.heroCoverUrl || '';
  const hasCustomCoverPhoto = Boolean(sharedCoverUrl);
  const effectiveCoverUrl = sharedCoverUrl || defaultCoverPath;

  const activeMemberId = localData?.activeMemberId ?? null;
  activeMemberIdRef.current = activeMemberId;
  const activeMember = useMemo(
    () =>
      activeMemberId && activeMemberId !== 'guest'
        ? activeTrip.members.find((m) => m.id === activeMemberId)
        : undefined,
    [activeTrip.members, activeMemberId],
  );
  const activeMemberName = activeMember?.name ?? 'Guest';

  // Keep this device registered for Background Web Push & open Crew Chat when tapping an OS chat notification
  useEffect(() => {
    if (route !== 'hub' || !activeTrip.code) return;
    void ensureWebPushSubscription(activeTrip.code, activeMemberId);

    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('open') === 'chat') {
        setChatOpen(true);
        params.delete('open');
        const nextQuery = params.toString();
        const nextUrl = `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ''}${window.location.hash}`;
        window.history.replaceState(window.history.state, '', nextUrl);
      }
    }
  }, [route, activeTrip.code, activeMemberId]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const onSwMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; openChat?: boolean } | null;
      if (data?.type === 'GASKEUN_NOTIFICATION_CLICK' && data.openChat) {
        setChatOpen(true);
      }
    };
    navigator.serviceWorker.addEventListener('message', onSwMessage);
    return () => {
      navigator.serviceWorker.removeEventListener('message', onSwMessage);
    };
  }, []);

  // Live Supabase Realtime Presence so crew see who else is currently active on Home
  useEffect(() => {
    if (route !== 'hub' || !activeTrip.code || !activeMemberId) {
      setOnlineMembers([]);
      return;
    }

    const memberSnapshot = activeTripRef.current.members.find((m) => m.id === activeMemberId);
    const selfPayload = memberSnapshot
      ? {
          memberId: memberSnapshot.id,
          name: memberSnapshot.name,
          initials: memberSnapshot.initials,
          avatarBg: memberSnapshot.avatarBg,
          avatarColor: memberSnapshot.avatarColor,
          isGuest: false,
        }
      : {
          memberId: activeMemberId,
          name: 'Guest',
          initials: 'G',
          avatarBg: '#EAEFED',
          avatarColor: '#546860',
          isGuest: true,
        };

    return subscribeToTripPresence(
      activeTrip.code,
      selfPayload,
      () => activeTripRef.current.members,
      setOnlineMembers,
    );
  }, [route, activeTrip.code, activeMemberId]);

  // Seed Crew Chat, Delivery & Read Receipts from local cache + SharedTrip whenever trip/member changes
  useEffect(() => {
    if (!activeTrip.code) {
      setChatMessages([]);
      setClearedChatIds([]);
      setChatReadReceipts({});
      setChatDeliveryReceipts({});
      setPendingChatIds(new Set());
      setChatLastReadIso('');
      return;
    }
    setClearedChatIds(loadClearedChatIds(activeTrip.code, activeMemberId));
    setPendingChatIds(new Set(getPendingChatMessageIds(activeTrip.code)));
    setChatLastReadIso(loadChatLastRead(activeTrip.code, activeMemberId ?? 'guest'));
    setChatMessages((prev) => {
      const cached = loadLocalChatCache(activeTrip.code);
      const shared = activeTrip.chatMessages ?? [];
      return mergeChatMessages(prev.filter((m) => m.tripCode === activeTrip.code), [
        ...cached,
        ...shared,
      ]);
    });
    setChatReadReceipts((prev) =>
      mergeChatReadReceipts(prev, activeTrip.chatReadReceipts),
    );
    setChatDeliveryReceipts((prev) =>
      mergeChatDeliveryReceipts(prev, activeTrip.chatDeliveryReceipts),
    );
  }, [
    activeTrip.code,
    activeTrip.chatMessages,
    activeTrip.chatReadReceipts,
    activeTrip.chatDeliveryReceipts,
    activeMemberId,
  ]);

  const notifyIncomingChat = useCallback(
    (incoming: ChatMessage, currentCode: string, fromFetch = false) => {
      const createdMs = Date.parse(incoming.createdAt);
      const msgAgeMs = Date.now() - createdMs;
      const lastReadMs = chatLastReadIsoRef.current
        ? Date.parse(chatLastReadIsoRef.current)
        : 0;
      const maxAgeMs =
        fromFetch && Number.isFinite(lastReadMs) && lastReadMs > 0
          ? 86_400_000
          : fromFetch
            ? 900_000
            : 300_000;
      const isHidden =
        typeof document !== 'undefined' && document.visibilityState === 'hidden';
      const hasFocus =
        typeof document !== 'undefined' && typeof document.hasFocus === 'function'
          ? document.hasFocus()
          : true;
      const currentMemberId = activeMemberIdRef.current;
      if (
        incoming.deleted ||
        incoming.senderId === (currentMemberId ?? 'guest') ||
        !Number.isFinite(createdMs) ||
        !Number.isFinite(msgAgeMs) ||
        msgAgeMs > maxAgeMs ||
        (fromFetch &&
          Number.isFinite(lastReadMs) &&
          lastReadMs > 0 &&
          createdMs <= lastReadMs)
      ) {
        return;
      }

      const tripSnapshot = activeTripRef.current;
      const isMentioned = Boolean(
        currentMemberId &&
          currentMemberId !== 'guest' &&
          incoming.kind === 'text' &&
          extractMentionedMemberIds(incoming.text, tripSnapshot.members).includes(currentMemberId),
      );
      const copy = formatChatNotificationCopy({
        tripTitle: tripSnapshot.title || currentCode,
        senderName: incoming.senderName,
        kind: incoming.kind,
        text: incoming.text,
        unreadFromOthers: 1,
        isMentioned,
      });

      // Alert OS tray when backgrounded OR unfocused — grouped into 1 expandable WA-style chat card per trip
      if (shouldFireOsNotification(isHidden, hasFocus)) {
        void showDeviceNotification({
          title: copy.title,
          body: copy.body,
          tag: `chat-${currentCode}`,
          messageId: incoming.id,
          groupKind: 'chat',
          openChat: true,
          renotify: true,
        });
      }

      if (!chatOpenRef.current) {
        const sender = tripSnapshot.members.find(
          (m) => m.id === incoming.senderId,
        );
        triggerFeedback(isMentioned ? 'complete' : 'success');
        setChatHeadsUp({
          id: incoming.id,
          senderName: incoming.senderName,
          body: isMentioned ? `Mentioned you: ${incoming.text}` : incoming.kind === 'sticker' ? 'Sent a sticker ✨' : incoming.text,
          initials: sender?.initials ?? incoming.senderName.slice(0, 2).toUpperCase(),
          avatarDataUrl: sender?.avatarDataUrl,
          avatarBg: sender?.avatarBg ?? '#E3EDE6',
          avatarColor: sender?.avatarColor ?? '#2D4A42',
        });
      }
    },
    [],
  );
  notifyIncomingChatRef.current = notifyIncomingChat;

  useEffect(() => {
    if (!chatHeadsUp) return;
    const t = window.setTimeout(() => setChatHeadsUp(null), 4400);
    return () => window.clearTimeout(t);
  }, [chatHeadsUp]);

  // Live Supabase Realtime Crew Chat (`trip_messages` + Broadcast channel for <50ms typing/reactions/stickers)
  useEffect(() => {
    if (route !== 'hub' || !activeTrip.code) {
      chatChannelRef.current = null;
      return;
    }
    const code = activeTrip.code;
    let alive = true;

    void flushPendingChatRef.current(code);
    void fetchRemoteChatMessages(code).then((res) => {
      if (!alive) return;
      if (res.ok) {
        useSharedTripChatFallbackRef.current = false;
        setHasMoreOlderChat(res.messages.length >= MAX_CHAT_MESSAGES);
        acknowledgeChatDeliveredRef.current(res.messages);
        setChatMessages((prev) => {
          const prevIds = new Set(prev.map((m) => m.id));
          const merged = mergeChatMessages(prev, res.messages);
          saveLocalChatCache(code, merged);
          const freshIncoming = res.messages.filter((m) => !prevIds.has(m.id));
          const newest = freshIncoming[freshIncoming.length - 1];
          if (newest) notifyIncomingChat(newest, code, true);
          return merged;
        });
      } else if (res.tableMissing) {
        useSharedTripChatFallbackRef.current = true;
      }
    });

    const sender = activeMemberId
      ? { memberId: activeMemberId, memberName: activeMemberName }
      : null;

    const controller = subscribeToCrewChat(code, sender, {
      onMessage: (incoming) => {
        acknowledgeChatDeliveredRef.current([incoming]);
        setChatMessages((prev) => {
          const alreadyKnown = prev.some((m) => m.id === incoming.id);
          const next = mergeChatMessages(prev, [incoming]);
          saveLocalChatCache(code, next);
          if (!alreadyKnown) {
            notifyIncomingChat(incoming, code);
          }
          return next;
        });
      },
      onReaction: ({ id, reactions }) => {
        setChatMessages((prev) => {
          const next = prev.map((m) => (m.id === id ? { ...m, reactions } : m));
          saveLocalChatCache(code, next);
          return next;
        });
      },
      onDelete: ({ ids }) => {
        const idSet = new Set(ids);
        setChatMessages((prev) => {
          const next = prev.map((m) =>
            idSet.has(m.id) ? { ...m, deleted: true, text: '', reactions: {} } : m,
          );
          saveLocalChatCache(code, next);
          return next;
        });
      },
      onTyping: ({ memberId, memberName, isTyping }) => {
        setChatTypingMap((prev) => {
          const next = { ...prev };
          if (!isTyping) {
            delete next[memberId];
          } else {
            next[memberId] = { memberName, expiresAt: Date.now() + 3400 };
          }
          return next;
        });
      },
      onDelivered: (receipt) => {
        setChatDeliveryReceipts((prev) =>
          mergeChatDeliveryReceipts(prev, { [receipt.memberId]: receipt }),
        );
      },
      onSeen: (receipt) => {
        setChatReadReceipts((prev) =>
          mergeChatReadReceipts(prev, { [receipt.memberId]: receipt }),
        );
      },
      onReconnect: () => {
        if (!alive) return;
        void ensureWebPushSubscription(code, activeMemberIdRef.current);
        void flushPendingChatRef.current(code);
        if (!useSharedTripChatFallbackRef.current) {
          void fetchRemoteChatMessages(code).then((res) => {
            if (!alive || !res.ok || activeTripRef.current.code !== code) return;
            acknowledgeChatDeliveredRef.current(res.messages);
            setChatMessages((prev) => {
              const prevIds = new Set(prev.map((m) => m.id));
              const merged = mergeChatMessages(prev, res.messages);
              saveLocalChatCache(code, merged);
              const freshIncoming = res.messages.filter((m) => !prevIds.has(m.id));
              const newest = freshIncoming[freshIncoming.length - 1];
              if (newest) notifyIncomingChat(newest, code, true);
              return merged;
            });
          });
        }
      },
      onPoll: (incomingPoll) => {
        const alreadyKnown = (activeTripRef.current.chatPolls ?? []).some(
          (p) => p.id === incomingPoll.id,
        );
        setActiveTrip((prev) => ({
          ...prev,
          chatPolls: mergeChatPolls(prev.chatPolls ?? [], [incomingPoll]),
        }));
        const currentMemberId = activeMemberIdRef.current ?? 'guest';
        const pollAgeMs = Date.now() - Date.parse(incomingPoll.createdAt);
        if (
          !alreadyKnown &&
          !incomingPoll.closed &&
          incomingPoll.createdBy !== currentMemberId &&
          Number.isFinite(pollAgeMs) &&
          pollAgeMs <= 300_000
        ) {
          const tripSnapshot = activeTripRef.current;
          const isHidden =
            typeof document !== 'undefined' && document.visibilityState === 'hidden';
          const hasFocus =
            typeof document !== 'undefined' && typeof document.hasFocus === 'function'
              ? document.hasFocus()
              : true;
          if (shouldFireOsNotification(isHidden, hasFocus)) {
            const pollCopy = formatChatNotificationCopy({
              tripTitle: tripSnapshot.title || code,
              senderName: incomingPoll.createdByName,
              kind: 'poll',
              text: incomingPoll.question,
            });
            void showDeviceNotification({
              title: pollCopy.title,
              body: pollCopy.body,
              tag: `chat-${code}`,
              messageId: incomingPoll.id,
              groupKind: 'chat',
              openChat: true,
              renotify: true,
            });
          }
          if (!chatOpenRef.current) {
            const creator = tripSnapshot.members.find(
              (m) => m.id === incomingPoll.createdBy,
            );
            triggerFeedback('success');
            setChatHeadsUp({
              id: incomingPoll.id,
              senderName: incomingPoll.createdByName,
              body: `Started a poll: ${incomingPoll.question}`,
              initials:
                creator?.initials ?? incomingPoll.createdByName.slice(0, 2).toUpperCase(),
              avatarDataUrl: creator?.avatarDataUrl,
              avatarBg: creator?.avatarBg ?? '#E3EDE6',
              avatarColor: creator?.avatarColor ?? '#2D4A42',
            });
          }
        }
      },
      onPin: ({ messageId }) => {
        setActiveTrip((prev) => ({
          ...prev,
          pinnedChatMessageId: messageId ?? undefined,
        }));
      },
    });
    chatChannelRef.current = controller;

    const radarController = subscribeToCrewRadar(code, (incomingPin) => {
      setLiveRadarPins((prev) =>
        mergeCrewLivePins(prev, { [incomingPin.memberId]: incomingPin }),
      );
    });
    radarChannelRef.current = radarController;

    return () => {
      alive = false;
      controller.unsubscribe();
      radarController.unsubscribe();
      if (chatChannelRef.current === controller) {
        chatChannelRef.current = null;
      }
      if (radarChannelRef.current === radarController) {
        radarChannelRef.current = null;
      }
    };
  }, [route, activeTrip.code, activeMemberId, activeMemberName]);

  // Prune stale typing indicators
  useEffect(() => {
    const entries = Object.entries(chatTypingMap);
    if (entries.length === 0) return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      setChatTypingMap((prev) => {
        let changed = false;
        const next: typeof prev = {};
        for (const [id, info] of Object.entries(prev)) {
          if (info.expiresAt > now) {
            next[id] = info;
          } else {
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }, 900);
    return () => window.clearInterval(timer);
  }, [chatTypingMap]);

  const typingUsers = useMemo(
    () =>
      Object.entries(chatTypingMap).map(([memberId, info]) => ({
        memberId,
        memberName: info.memberName,
      })),
    [chatTypingMap],
  );

  const clearedChatSet = useMemo(() => new Set(clearedChatIds), [clearedChatIds]);

  const allowChatHistoryForNewMembers = activeTrip.chatHistoryForNewMembers !== false;

  const visibleChatMessages = useMemo(
    () =>
      filterVisibleMessagesForMember(
        chatMessages.filter((m) => !clearedChatSet.has(m.id)),
        activeMember,
        allowChatHistoryForNewMembers,
      ),
    [chatMessages, clearedChatSet, activeMember, allowChatHistoryForNewMembers],
  );

  const visibleChatPolls = useMemo(
    () =>
      filterVisiblePollsForMember(
        activeTrip.chatPolls ?? [],
        activeMember,
        allowChatHistoryForNewMembers,
      ),
    [activeTrip.chatPolls, activeMember, allowChatHistoryForNewMembers],
  );

  const unreadChatCount = useMemo(
    () =>
      chatOpen ? 0 : countUnreadMessages(visibleChatMessages, chatLastReadIso, activeMemberId),
    [chatOpen, visibleChatMessages, chatLastReadIso, activeMemberId],
  );
  const unreadChatCountRef = useRef<number>(unreadChatCount);
  unreadChatCountRef.current = unreadChatCount;

  const handleMarkChatRead = useCallback(() => {
    const code = activeTripRef.current.code;
    if (!code) return;
    const latestMsg = chatMessages[chatMessages.length - 1];
    const latestIso = latestMsg?.createdAt ?? new Date().toISOString();
    const memberKey = activeMemberId ?? 'guest';

    saveChatLastRead(code, memberKey, latestIso);
    setChatLastReadIso(latestIso);
    void clearDeviceNotificationsByTag(`chat-${code}`);

    if (activeMemberId && activeMemberId !== 'guest' && latestMsg) {
      const prevReceipt = chatReadReceipts[activeMemberId];
      const shouldAdvance =
        !prevReceipt?.lastReadAt ||
        Date.parse(latestIso) > Date.parse(prevReceipt.lastReadAt);

      if (shouldAdvance) {
        const nextReceipt: ChatReadReceipt = {
          memberId: activeMemberId,
          lastReadAt: latestIso,
          lastMessageId: latestMsg.id,
        };
        setChatReadReceipts((prev) =>
          mergeChatReadReceipts(prev, { [activeMemberId]: nextReceipt }),
        );
        chatChannelRef.current?.sendSeenReceipt(nextReceipt);
        if (cloudSyncedTripCodeRef.current === code.trim().toUpperCase()) {
          handleUpdateTrip(
            (prev) => ({
              ...prev,
              chatReadReceipts: mergeChatReadReceipts(prev.chatReadReceipts, {
                [activeMemberId]: nextReceipt,
              }),
            }),
            undefined,
            { skipLog: true },
          );
        }
      }
    }
  }, [activeMemberId, chatMessages, chatReadReceipts]);

  const isHost = isHostMember(activeTrip, activeMemberId);
  const activeEditScopes = getMemberEditScopes(activeTrip, activeMemberId);
  const hasEditRights = activeEditScopes.length > 0;
  const isViewOnlyActive = hasEditRights && viewOnlyMode;
  const canEditCrew = !isViewOnlyActive && activeEditScopes.includes('crew');
  const canEditPlan = !isViewOnlyActive && activeEditScopes.includes('plan');
  const canEditWallet = !isViewOnlyActive && activeEditScopes.includes('wallet');
  const canEditPrep = !isViewOnlyActive && activeEditScopes.includes('prep');
  const canEdit = canEditCrew || canEditPlan || canEditWallet || canEditPrep;
  const canDeleteIdeas = !isViewOnlyActive && (isHost || activeEditScopes.includes('plan'));

  const handleToggleViewOnlyMode = (next: boolean) => {
    triggerFeedback('toggle');
    setViewOnlyMode(next);
    try {
      localStorage.setItem(VIEW_ONLY_STORAGE_KEY, String(next));
    } catch {
      // ignore storage quota errors
    }
    showToast(
      next ? 'View-Only Mode enabled — edit controls hidden' : 'Edit controls restored',
      'info',
    );
  };

  const persistSession = (tripCode: string, memberId: string) => {
    saveActiveSession({
      tripCode,
      activeMemberId: memberId,
      pinUnlockedCodes: [],
    });
  };

  const handleUpdateTrip = (
    updater: (prev: SharedTrip) => SharedTrip,
    toastMsg?: string,
    options?: { skipLog?: boolean },
  ) => {
    const actor = {
      id: activeMemberId ?? 'guest',
      name: activeMemberName,
    };

    const prev = activeTripRef.current;
    const baseRevision = prev.revision ?? 0;
    const baseUpdatedAt = prev.updatedAt;
    const nowIso = new Date().toISOString();
    const updatedBody = updater(prev);
    const next: SharedTrip = {
      ...updatedBody,
      revision: baseRevision + 1,
      editLog: options?.skipLog
        ? updatedBody.editLog
        : appendEditLog(prev, updatedBody, actor, toastMsg, nowIso),
      updatedAt: nowIso,
    };

    activeTripRef.current = next;
    setActiveTrip(next);

    const alignWithServer = async (
      pushed: SharedTrip,
      serverUpdatedAt?: string,
      serverRevision?: number,
    ) => {
      const nextServerRev = serverRevision ?? pushed.revision;
      const nextServerUpdatedAt = serverUpdatedAt ?? pushed.updatedAt;
      if (
        activeTripRef.current.id === pushed.id &&
        activeTripRef.current.revision === pushed.revision &&
        (activeTripRef.current.updatedAt !== nextServerUpdatedAt ||
          activeTripRef.current.revision !== nextServerRev)
      ) {
        const aligned: SharedTrip = {
          ...activeTripRef.current,
          revision: nextServerRev,
          updatedAt: nextServerUpdatedAt,
        };
        activeTripRef.current = aligned;
        setActiveTrip(aligned);
        await saveSharedTrip(aligned);
      }
    };

    pushChainRef.current = pushChainRef.current
      .catch(() => {})
      .then(async () => {
        await saveSharedTrip(next);
        void listSharedTrips().then(setSavedTrips);

        const res = await pushOrQueueSharedTrip(next, {
          expectedRevision: baseRevision,
          expectedUpdatedAt: baseUpdatedAt,
        });

        if (res.status === 'synced') {
          cloudSyncedTripCodeRef.current = next.code.trim().toUpperCase();
          await alignWithServer(next, res.serverUpdatedAt, res.serverRevision);
          setLastSyncedAt(new Date().toISOString());
          setLastSyncError(null);
        } else if (res.status === 'conflict' && res.remoteTrip) {
          // Automatically rebase this pure mutation once onto the newer cloud snapshot
          // so concurrent edits (e.g. Chika's Wallet update vs Kris's delivery receipt) NEVER silently drop!
          const remoteBase = res.remoteTrip;
          const rebasedBaseRev = remoteBase.revision ?? 0;
          const rebasedIso = new Date().toISOString();
          const rebasedBody = updater(remoteBase);
          const rebased: SharedTrip = {
            ...rebasedBody,
            revision: rebasedBaseRev + 1,
            editLog: options?.skipLog
              ? rebasedBody.editLog
              : appendEditLog(remoteBase, rebasedBody, actor, toastMsg, rebasedIso),
            updatedAt: rebasedIso,
          };

          activeTripRef.current = rebased;
          setActiveTrip(rebased);
          await saveSharedTrip(rebased);
          void listSharedTrips().then(setSavedTrips);

          const retryRes = await pushOrQueueSharedTrip(rebased, {
            expectedRevision: rebasedBaseRev,
            expectedUpdatedAt: remoteBase.updatedAt,
          });

          if (retryRes.status === 'synced') {
            cloudSyncedTripCodeRef.current = rebased.code.trim().toUpperCase();
            await alignWithServer(rebased, retryRes.serverUpdatedAt, retryRes.serverRevision);
            setLastSyncedAt(new Date().toISOString());
            setLastSyncError(null);
          } else if (retryRes.status === 'conflict' && retryRes.remoteTrip) {
            cloudSyncedTripCodeRef.current = retryRes.remoteTrip.code.trim().toUpperCase();
            activeTripRef.current = retryRes.remoteTrip;
            setActiveTrip(retryRes.remoteTrip);
            setLastSyncedAt(new Date().toISOString());
            setLastSyncError(null);
            void listSharedTrips().then(setSavedTrips);
            if (!options?.skipLog) {
              showToast('Synced newer cloud data — please re-apply your change', 'info');
            }
          } else if (retryRes.status === 'queued' && retryRes.errorMessage) {
            setLastSyncError(retryRes.errorMessage);
            console.error('[GASKEUN Sync] Cloud push failed after rebase:', retryRes.errorMessage);
            showToast(`Cloud save failed: ${retryRes.errorMessage}`, 'error');
          }
        } else if (res.status === 'queued' && res.errorMessage) {
          setLastSyncError(res.errorMessage);
          console.error('[GASKEUN Sync] Cloud push failed:', res.errorMessage);
          showToast(`Cloud save failed: ${res.errorMessage}`, 'error');
        }
      });

    const latestLog = next.editLog?.[0];
    if (
      !options?.skipLog &&
      latestLog &&
      Date.now() - lastPushTripBroadcastMsRef.current >= 10_000
    ) {
      lastPushTripBroadcastMsRef.current = Date.now();
      const copy = formatTripUpdateNotificationCopy({
        tripTitle: next.title || next.code,
        actorName: latestLog.actorName,
        action: latestLog.action,
      });
      void dispatchBackgroundPush({
        tripCode: next.code,
        senderId: actor.id,
        title: copy.title,
        body: copy.body,
        tag: `trip-${next.code}`,
        messageId: latestLog.id,
        groupKind: 'trip',
      });
    }
    if (toastMsg) showToast(toastMsg, 'success');
  };

  acknowledgeChatDeliveredRef.current = (incomingMsgs: readonly ChatMessage[]) => {
    const memberId = activeMemberIdRef.current;
    if (!memberId || memberId === 'guest' || incomingMsgs.length === 0) return;

    let latestMsg: ChatMessage | null = null;
    let latestMs = 0;
    for (const m of incomingMsgs) {
      if (!m || m.deleted || m.senderId === memberId) continue;
      const ms = Date.parse(m.createdAt);
      if (Number.isFinite(ms) && ms > latestMs) {
        latestMs = ms;
        latestMsg = m;
      }
    }
    if (!latestMsg) return;

    const prevReceipt = chatDeliveryReceiptsRef.current[memberId];
    const prevMs = prevReceipt?.lastDeliveredAt ? Date.parse(prevReceipt.lastDeliveredAt) : 0;
    if (Number.isFinite(prevMs) && latestMs <= prevMs) return;

    const nextReceipt: ChatDeliveryReceipt = {
      memberId,
      lastDeliveredAt: latestMsg.createdAt,
      lastMessageId: latestMsg.id,
    };
    setChatDeliveryReceipts((prev) =>
      mergeChatDeliveryReceipts(prev, { [memberId]: nextReceipt }),
    );
    chatChannelRef.current?.sendDeliveredReceipt(nextReceipt);
    const activeCode = activeTripRef.current.code.trim().toUpperCase();
    if (activeCode && cloudSyncedTripCodeRef.current === activeCode) {
      handleUpdateTrip(
        (prev) => ({
          ...prev,
          chatDeliveryReceipts: mergeChatDeliveryReceipts(prev.chatDeliveryReceipts, {
            [memberId]: nextReceipt,
          }),
        }),
        undefined,
        { skipLog: true },
      );
    }
  };

  flushPendingChatRef.current = async (code: string) => {
    const res = await flushPendingChatQueue(code, {
      onBroadcast: (msg) => chatChannelRef.current?.broadcastMessage(msg),
    });
    setPendingChatIds(new Set(res.remainingIds));
    if (res.tableMissing) {
      useSharedTripChatFallbackRef.current = true;
      handleUpdateTrip(
        (prev) => ({ ...prev, chatMessages: chatMessagesRef.current }),
        undefined,
        { skipLog: true },
      );
    }
  };

  const handleClearEditLog = () => {
    if (!isHost) return;
    triggerFeedback('warning');
    handleUpdateTrip(
      (prev) => ({
        ...prev,
        editLog: [],
      }),
      'Activity log cleared',
      { skipLog: true },
    );
  };

  const openTripSettingsGated = () => {
    if (isHost && !isViewOnlyActive) {
      setSettingsOpen(true);
    } else {
      showToast(
        isViewOnlyActive
          ? 'Turn off View-Only Mode to open Trip Settings'
          : 'Only the Trip Host can open Trip Settings',
        'info',
      );
    }
  };

  const handleJoinCode = async (code: string): Promise<boolean> => {
    // Try Supabase pull first (if configured & online) -> caches to Layer 1 only!
    const remote = await fetchRemoteTripByCode(code);
    const found =
      remote ??
      (await getSharedTripByCode(code)) ??
      savedTrips.find((t) => t.code.toUpperCase() === code.toUpperCase());
    if (!found) return false;

    if (remote) {
      cloudSyncedTripCodeRef.current = remote.code.trim().toUpperCase();
      setLastSyncedAt(new Date().toISOString());
      const refreshed = await listSharedTrips();
      setSavedTrips(refreshed);
    } else {
      cloudSyncedTripCodeRef.current = null;
    }

    const local = await getLocalPersonal(found.id);
    setJoinedTripCodes(recordJoinedTripCode(found.code));
    setActiveTrip(found);
    setLocalData(local);
    setActiveRouteTarget(null);
    setActiveTab('home');
    setRoute('who');
    return true;
  };

  const handleSelectProfile = async (
    memberId: string,
    opts?: { justSetPasscode?: boolean },
  ) => {
    const nextLocal = await setActiveMemberLocal(activeTrip.id, memberId);
    setLocalData(nextLocal);
    persistSession(activeTrip.code, memberId);
    setActiveRouteTarget(null);
    setChatOpen(false);
    setActiveTab('home');
    setRoute('hub');
    lastAutoPullMsRef.current = Date.now();
    void syncActiveTripFromCloud(activeTrip.code, activeTrip, { force: false, notify: false });
    const name =
      memberId === 'guest'
        ? 'Guest'
        : activeTrip.members.find((m) => m.id === memberId)?.name ?? 'Guest';
    showToast(`Welcome, ${name}`, 'success');

    if (
      memberId !== 'guest' &&
      (opts?.justSetPasscode || !hasCompletedTour(activeTrip.code, memberId))
    ) {
      window.setTimeout(() => {
        setTourOpen(true);
      }, 360);
    }
  };

  const handleUpdateMemberAvatar = (memberId: string, avatarDataUrl: string) => {
    handleUpdateTrip(
      (prev) => ({
        ...prev,
        members: prev.members.map((m) => (m.id === memberId ? { ...m, avatarDataUrl } : m)),
      }),
      'Profile photo updated',
    );
  };

  const handleSetMemberPasscode = (
    memberId: string,
    passcode: string | undefined,
    toastMsg?: string,
  ) => {
    handleUpdateTrip(
      (prev) => setMemberPasscodeInTrip(prev, memberId, passcode),
      toastMsg,
    );
  };

  const handleToggleMemberScope = (memberId: string, scope: TripEditScope) => {
    handleUpdateTrip((prev) => {
      const res = toggleMemberEditScopeByHost(prev, activeMemberId, memberId, scope);
      return res.ok ? res.trip : prev;
    }, 'Member permissions updated');
  };

  const handleLeaveTrip = () => {
    cloudSyncedTripCodeRef.current = null;
    clearActiveSession();
    pwaHistory.clearAll();
    setActiveRouteTarget(null);
    setRoute('landing');
    showToast('Returned to Landing Gate', 'info');
  };

  const handleTripCreated = async (newTrip: SharedTrip) => {
    await saveSharedTrip(newTrip);
    void pushOrQueueSharedTrip(newTrip).then((res) => {
      if (res.status === 'synced') {
        setLastSyncedAt(new Date().toISOString());
        setLastSyncError(null);
      } else if (res.status === 'queued' && res.errorMessage) {
        setLastSyncError(res.errorMessage);
        showToast(`Cloud save failed: ${res.errorMessage}`, 'error');
      }
    });
    const all = await listSharedTrips();
    setSavedTrips(all);
    setJoinedTripCodes(recordJoinedTripCode(newTrip.code));
    const creatorId = newTrip.members[0]?.id ?? 'guest';
    const local = await setActiveMemberLocal(newTrip.id, creatorId);
    setActiveTrip(newTrip);
    setLocalData(local);
    persistSession(newTrip.code, creatorId);
  };

  const handleCopyText = (text: string, label: string) => {
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text);
    }
    showToast(`${label} copied`, 'success');
  };

  const handleCopyInvite = (url?: string) => {
    const target = url ?? buildInviteUrl(activeTrip.code);
    handleCopyText(target, `Invite link for ${activeTrip.code}`);
  };

  const handleUploadCover = async (cropped: CroppedImageResult) => {
    if (!canEditCrew) {
      showToast('Ask your Trip Host for Crew edit access to update the cover', 'info');
      return;
    }

    try {
      // Optimistically show the cropped photo right away so mobile feels instant
      setActiveTrip((prev) => ({
        ...prev,
        coverPhotoUrl: cropped.dataUrl,
        heroCoverUrl: cropped.dataUrl,
      }));

      const uploaded = await uploadSharedImage(cropped, {
        kind: 'hero',
        trip: activeTrip,
        caption: activeTrip.title,
        uploaderName: activeMemberName,
        fileName: 'hero-cover.jpg',
      });
      const finalUrl = uploaded.url || cropped.dataUrl;
      const msg =
        uploaded.source === 'supabase'
          ? 'Shared cover updated for the crew'
          : uploaded.reason
            ? `Saved locally (${uploaded.reason})`
            : 'Shared cover saved locally';

      handleUpdateTrip(
        (prev) => ({
          ...prev,
          coverPhotoUrl: finalUrl,
          heroCoverUrl: finalUrl,
        }),
        msg,
      );
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Could not process that photo';
      console.warn('[GASKEUN handleUploadCover] Failed:', err);
      showToast(`Cover upload failed (${detail})`, 'error');
    }
  };

  const handleUpsertPersonalTx = async (tx: Transaction, isNew: boolean) => {
    const nextLocal = await upsertPersonalTransaction(activeTrip.id, tx);
    setLocalData(nextLocal);
    showToast(isNew ? 'Personal expense saved locally' : 'Personal expense updated', 'success');
  };

  const handleDeletePersonalTx = async (txId: string) => {
    const current = localData ?? (await getLocalPersonal(activeTrip.id));
    const nextLocal: LocalPersonalData = {
      ...current,
      personalTransactions: current.personalTransactions.filter((t) => t.id !== txId),
    };
    await saveLocalPersonal(nextLocal);
    setLocalData(nextLocal);
    showToast('Personal expense deleted', 'info');
  };

  const handleUpdatePersonalPrep = async (tasks: PrepTask[], toastMsg?: string) => {
    const nextLocal = await savePersonalPrep(activeTrip.id, tasks);
    setLocalData(nextLocal);
    if (toastMsg) showToast(toastMsg, 'success');
  };

  const handleUpdatePersonalBags = async (
    bags: PrepBag[],
    tasksOverride?: PrepTask[],
    toastMsg?: string,
  ) => {
    const nextLocal = await savePersonalBags(activeTrip.id, bags, tasksOverride);
    setLocalData(nextLocal);
    if (toastMsg) showToast(toastMsg, 'success');
  };

  const handleSaveLocalAlbumPhotos = async (photos: AlbumPhoto[], toastMsg?: string) => {
    const nextLocal = await saveLocalAlbumPhotos(activeTrip.id, photos);
    setLocalData(nextLocal);
    if (toastMsg) showToast(toastMsg, 'success');
  };

  const handleExportExcel = async () => {
    try {
      const { exportTripToExcel } = await import('./services/excelExporter');
      await exportTripToExcel(activeTrip);
      showToast(`Exported gaskeun-${activeTrip.code.toLowerCase()}.xlsx`, 'success');
    } catch {
      showToast('Could not export Excel workbook', 'error');
    }
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(activeTrip, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `gaskeun-${activeTrip.code.toLowerCase()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`Exported ${activeTrip.code} shared backup`, 'success');
  };

  const handleImportJsonFile = async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text()) as SharedTrip;
      if (!parsed.id || !parsed.code || !Array.isArray(parsed.members)) {
        showToast('Invalid trip backup file', 'error');
        return;
      }
      setPendingImportTrip(parsed);
    } catch {
      showToast('Could not read JSON file', 'error');
    }
  };

  const confirmImportJson = async () => {
    if (!pendingImportTrip) return;
    const restored: SharedTrip = {
      ...pendingImportTrip,
      revision: Math.max(pendingImportTrip.revision ?? 0, activeTripRef.current.revision ?? 0) + 1,
      updatedAt: new Date().toISOString(),
    };
    await saveSharedTrip(restored);
    const all = await listSharedTrips();
    setSavedTrips(all);
    activeTripRef.current = restored;
    setActiveTrip(restored);
    setPendingImportTrip(null);
    const pushRes = await pushOrQueueSharedTrip(restored, { allowStaleOverwrite: true });
    if (pushRes.status === 'synced') {
      const syncedRestored: SharedTrip = {
        ...restored,
        revision: pushRes.serverRevision ?? restored.revision,
        updatedAt: pushRes.serverUpdatedAt ?? restored.updatedAt,
      };
      activeTripRef.current = syncedRestored;
      setActiveTrip(syncedRestored);
      await saveSharedTrip(syncedRestored);
      cloudSyncedTripCodeRef.current = syncedRestored.code.trim().toUpperCase();
      setLastSyncedAt(new Date().toISOString());
      setLastSyncError(null);
      showToast('Backup restored & synced to cloud', 'success');
    } else {
      showToast('Shared trip updated locally — personal data stayed untouched', 'success');
    }
  };

  const handleRestoreCloudSnapshot = async (
    snapshotTrip: SharedTrip,
    summary: TripSnapshotSummary,
  ) => {
    const nowIso = new Date().toISOString();
    const actor = {
      id: activeMemberId ?? 'guest',
      name: activeMemberName,
    };
    const actionText = `Restored cloud snapshot Rev #${summary.revision || 1}`;
    const restored: SharedTrip = {
      ...snapshotTrip,
      revision: Math.max(snapshotTrip.revision ?? 0, activeTripRef.current.revision ?? 0) + 1,
      editLog: appendEditLog(activeTripRef.current, snapshotTrip, actor, actionText, nowIso),
      updatedAt: nowIso,
    };
    await saveSharedTrip(restored);
    const all = await listSharedTrips();
    setSavedTrips(all);
    activeTripRef.current = restored;
    setActiveTrip(restored);
    const pushRes = await pushOrQueueSharedTrip(restored, { allowStaleOverwrite: true });
    if (pushRes.status === 'synced') {
      const syncedRestored: SharedTrip = {
        ...restored,
        revision: pushRes.serverRevision ?? restored.revision,
        updatedAt: pushRes.serverUpdatedAt ?? restored.updatedAt,
      };
      activeTripRef.current = syncedRestored;
      setActiveTrip(syncedRestored);
      await saveSharedTrip(syncedRestored);
      cloudSyncedTripCodeRef.current = syncedRestored.code.trim().toUpperCase();
      setLastSyncedAt(new Date().toISOString());
      setLastSyncError(null);
      showToast(`Restored Rev #${summary.revision || 1} & synced to cloud`, 'success');
    } else {
      showToast(
        pushRes.errorMessage
          ? `Restore sync failed: ${pushRes.errorMessage}`
          : 'Restored locally — will sync when online',
        pushRes.errorMessage ? 'error' : 'info',
      );
    }
  };

  const persistChatMutation = (nextMessages: ChatMessage[], remoteWork: () => Promise<{ tableMissing?: boolean }>) => {
    saveLocalChatCache(activeTrip.code, nextMessages);
    void remoteWork().then((res) => {
      if (res?.tableMissing || useSharedTripChatFallbackRef.current) {
        useSharedTripChatFallbackRef.current = true;
        handleUpdateTrip(
          (prev) => ({ ...prev, chatMessages: nextMessages }),
          undefined,
          { skipLog: true },
        );
      }
    });
  };

  const dispatchOutgoingChatMessage = (
    msg: ChatMessage,
    pushPayload: BackgroundPushDispatchPayload,
  ) => {
    const code = activeTrip.code;
    const next = mergeChatMessages(chatMessages, [msg]);
    setChatMessages(next);
    saveLocalChatCache(code, next);

    enqueuePendingChatItem(code, { message: msg, pushPayload });
    setPendingChatIds((prev) => {
      const copy = new Set(prev);
      copy.add(msg.id);
      return copy;
    });

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return;
    }

    chatChannelRef.current?.broadcastMessage(msg);
    void upsertRemoteChatMessage(msg).then((res) => {
      if (res.ok) {
        removePendingChatItem(code, msg.id);
        setPendingChatIds((prev) => {
          const copy = new Set(prev);
          copy.delete(msg.id);
          return copy;
        });
        void dispatchBackgroundPush(pushPayload);
      } else if (res.tableMissing || useSharedTripChatFallbackRef.current) {
        useSharedTripChatFallbackRef.current = true;
        removePendingChatItem(code, msg.id);
        setPendingChatIds((prev) => {
          const copy = new Set(prev);
          copy.delete(msg.id);
          return copy;
        });
        handleUpdateTrip(
          (prev) => ({ ...prev, chatMessages: mergeChatMessages(prev.chatMessages ?? [], [msg]) }),
          undefined,
          { skipLog: true },
        );
        void dispatchBackgroundPush(pushPayload);
      }
      // On transient network error, keep queued in pendingChatOutbox so online/reconnect retries cleanly
    });
  };

  const handleSendChatText = (text: string, replyTo?: ChatReplyPreview) => {
    const msg = createTextChatMessage({
      tripCode: activeTrip.code,
      senderId: activeMemberId ?? 'guest',
      senderName: activeMemberName,
      text,
      replyTo,
    });
    if (!msg) return;
    const mentionedIds = extractMentionedMemberIds(msg.text, activeTrip.members);
    const pushCopy = formatChatNotificationCopy({
      tripTitle: activeTrip.title || activeTrip.code,
      senderName: msg.senderName,
      kind: msg.kind,
      text: msg.text,
      unreadFromOthers: 1,
      isMentioned: mentionedIds.length > 0,
    });
    dispatchOutgoingChatMessage(msg, {
      tripCode: activeTrip.code,
      senderId: msg.senderId,
      title: pushCopy.title,
      body: pushCopy.body,
      tag: `chat-${activeTrip.code}`,
      messageId: msg.id,
      groupKind: 'chat',
      renotify: true,
      openChat: true,
    });
  };

  const handleSendChatSticker = (
    payload: { stickerId?: string; stickerUrl?: string; stickerCaption?: string },
    replyTo?: ChatReplyPreview,
  ) => {
    const msg = createStickerChatMessage({
      tripCode: activeTrip.code,
      senderId: activeMemberId ?? 'guest',
      senderName: activeMemberName,
      stickerId: payload.stickerId,
      stickerUrl: payload.stickerUrl,
      stickerCaption: payload.stickerCaption,
      replyTo,
    });
    if (!msg) return;
    const pushCopy = formatChatNotificationCopy({
      tripTitle: activeTrip.title || activeTrip.code,
      senderName: msg.senderName,
      kind: msg.kind,
      text: msg.text,
      unreadFromOthers: 1,
    });
    dispatchOutgoingChatMessage(msg, {
      tripCode: activeTrip.code,
      senderId: msg.senderId,
      title: pushCopy.title,
      body: pushCopy.body,
      tag: `chat-${activeTrip.code}`,
      messageId: msg.id,
      groupKind: 'chat',
      renotify: true,
      openChat: true,
    });
  };

  const handleToggleChatReaction = (messageId: string, emoji: string) => {
    const actorId = activeMemberId ?? 'guest';
    const current = chatMessages.find((m) => m.id === messageId);
    if (!current || current.deleted) return;
    const updatedMsg = toggleMessageReaction(current, emoji, actorId);
    const next = chatMessages.map((m) => (m.id === messageId ? updatedMsg : m));
    setChatMessages(next);
    chatChannelRef.current?.broadcastReaction(
      updatedMsg.id,
      updatedMsg.reactions,
    );
    persistChatMutation(next, () => patchRemoteChatReaction(updatedMsg));
  };

  const handleUnsendMultipleChatMessages = (messageIds: string[]) => {
    const actor = activeMemberId ?? 'guest';
    const eligibleIds = messageIds.filter((id) => {
      const m = chatMessages.find((item) => item.id === id);
      return Boolean(m && !m.deleted && (m.senderId === actor || isHost));
    });
    if (eligibleIds.length === 0) return;

    const idSet = new Set(eligibleIds);
    const next = chatMessages.map((m) =>
      idSet.has(m.id) ? { ...m, deleted: true, text: '', reactions: {} } : m,
    );
    setChatMessages(next);
    chatChannelRef.current?.broadcastDelete(eligibleIds);
    persistChatMutation(next, () =>
      markMultipleRemoteChatDeleted(eligibleIds, activeTrip.code),
    );
    showToast(
      eligibleIds.length === 1
        ? 'Message unsent'
        : `${eligibleIds.length} messages unsent`,
      'info',
    );
  };

  const handleUnsendChatMessage = (messageId: string) => {
    handleUnsendMultipleChatMessages([messageId]);
  };

  const handleDeleteSelectedChatMessages = (messageIds: string[]) => {
    if (messageIds.length === 0 || !activeTrip.code) return;
    const next = appendClearedChatIds(activeTrip.code, activeMemberId, messageIds);
    setClearedChatIds(next);
    showToast(
      messageIds.length === 1
        ? 'Message cleared from chat'
        : `${messageIds.length} messages cleared from chat`,
      'info',
    );
  };

  const handleCreateChatPoll = (payload: {
    question: string;
    options: string[];
    allowMultiple: boolean;
  }) => {
    const poll = createChatPoll({
      tripCode: activeTrip.code,
      question: payload.question,
      optionLabels: payload.options,
      allowMultiple: payload.allowMultiple,
      createdBy: activeMemberId ?? 'guest',
      createdByName: activeMemberName,
    });
    if (!poll) return;
    chatChannelRef.current?.broadcastPoll(poll);
    handleUpdateTrip(
      (prev) => ({
        ...prev,
        chatPolls: mergeChatPolls(prev.chatPolls ?? [], [poll]),
      }),
      'Poll posted',
      { skipLog: true },
    );
    const pollPushCopy = formatChatNotificationCopy({
      tripTitle: activeTrip.title || activeTrip.code,
      senderName: poll.createdByName,
      kind: 'poll',
      text: poll.question,
    });
    void dispatchBackgroundPush({
      tripCode: activeTrip.code,
      senderId: poll.createdBy,
      title: pollPushCopy.title,
      body: pollPushCopy.body,
      tag: `chat-${activeTrip.code}`,
      messageId: poll.id,
      groupKind: 'chat',
      renotify: true,
      openChat: true,
    });
  };

  const handleVoteChatPoll = (pollId: string, optionId: string) => {
    const voterId = activeMemberId ?? 'guest';
    if (voterId === 'guest') {
      showToast('Select a crew profile to vote', 'info');
      return;
    }
    const existing = (activeTrip.chatPolls ?? []).find((p) => p.id === pollId);
    if (!existing) return;
    const nextPoll = togglePollVote(existing, optionId, voterId);
    chatChannelRef.current?.broadcastPoll(nextPoll);
    handleUpdateTrip(
      (prev) => ({
        ...prev,
        chatPolls: mergeChatPolls(prev.chatPolls ?? [], [nextPoll]),
      }),
      undefined,
      { skipLog: true },
    );
  };

  const handleToggleCloseChatPoll = (pollId: string) => {
    const existing = (activeTrip.chatPolls ?? []).find((p) => p.id === pollId);
    if (!existing) return;
    const nextPoll = { ...existing, closed: !existing.closed };
    chatChannelRef.current?.broadcastPoll(nextPoll);
    handleUpdateTrip(
      (prev) => ({
        ...prev,
        chatPolls: mergeChatPolls(prev.chatPolls ?? [], [nextPoll]),
      }),
      nextPoll.closed ? 'Poll closed' : 'Poll reopened',
      { skipLog: true },
    );
  };

  const handleTogglePinChatMessage = (messageId: string | null) => {
    chatChannelRef.current?.broadcastPin(messageId);
    handleUpdateTrip(
      (prev) => ({
        ...prev,
        pinnedChatMessageId: messageId ?? undefined,
      }),
      messageId ? 'Message pinned' : 'Pin removed',
      { skipLog: true },
    );
  };

  const mergedCrewPins = useMemo(
    () => mergeCrewLivePins(activeTrip.crewLivePins, liveRadarPins),
    [activeTrip.crewLivePins, liveRadarPins],
  );

  const handleUpsertCrewPin = (
    pin: CrewLivePin,
    options?: { syncLayer1?: boolean; toastMsg?: string },
  ) => {
    setLiveRadarPins((prev) => mergeCrewLivePins(prev, { [pin.memberId]: pin }));
    radarChannelRef.current?.broadcastPin(pin);
    if (options?.syncLayer1 !== false) {
      handleUpdateTrip(
        (prev) => ({
          ...prev,
          crewLivePins: mergeCrewLivePins(prev.crewLivePins, { [pin.memberId]: pin }),
        }),
        options?.toastMsg,
        { skipLog: true },
      );
    } else if (options?.toastMsg) {
      showToast(options.toastMsg, 'success');
    }
  };

  const handleClearOwnCrewPin = () => {
    if (!activeMemberId || activeMemberId === 'guest') return;
    const prevPin = mergedCrewPins[activeMemberId];
    const cleared: CrewLivePin = {
      memberId: activeMemberId,
      memberName: activeMemberName,
      convoyStatus: prevPin?.convoyStatus,
      isLiveStreaming: false,
      updatedAt: new Date().toISOString(),
    };
    setLiveRadarPins((prev) => ({ ...prev, [activeMemberId]: cleared }));
    radarChannelRef.current?.broadcastPin(cleared);
    handleUpdateTrip(
      (prev) => ({
        ...prev,
        crewLivePins: {
          ...(prev.crewLivePins ?? {}),
          [activeMemberId]: cleared,
        },
      }),
      'GPS pin cleared from map',
      { skipLog: true },
    );
  };

  const handleSetConvoyStatus = (nextStatus: ConvoyStatusKind) => {
    if (!activeMemberId || activeMemberId === 'guest') return;
    const curr = mergedCrewPins[activeMemberId];
    const toggled = curr?.convoyStatus === nextStatus ? undefined : nextStatus;
    handleUpsertCrewPin(
      {
        memberId: activeMemberId,
        memberName: activeMemberName,
        lat: curr?.lat,
        lng: curr?.lng,
        accuracyMeters: curr?.accuracyMeters,
        isLiveStreaming: curr?.isLiveStreaming,
        convoyStatus: toggled,
        updatedAt: new Date().toISOString(),
      },
      {
        syncLayer1: true,
        toastMsg: toggled
          ? `Status: ${getConvoyStatusInfo(toggled)?.label ?? toggled}`
          : 'Status cleared',
      },
    );
  };

  const handleChatTypingChange = useCallback((isTyping: boolean) => {
    chatChannelRef.current?.sendTypingPing(isTyping);
  }, []);

  const handleLoadOlderChatMessages = useCallback(async () => {
    const code = activeTripRef.current.code;
    if (!code || loadingOlderChat) return;
    const oldest = chatMessagesRef.current[0];
    if (!oldest?.createdAt) {
      setHasMoreOlderChat(false);
      return;
    }
    setLoadingOlderChat(true);
    try {
      const res = await fetchOlderRemoteChatMessages(code, oldest.createdAt, 80);
      if (res.ok) {
        if (res.messages.length === 0) {
          setHasMoreOlderChat(false);
          showToast('You have reached the beginning of this chat', 'info');
        } else {
          setHasMoreOlderChat(res.hasMore);
          setChatMessages((prev) =>
            mergeChatMessages(prev, res.messages, prev.length + res.messages.length + 20),
          );
        }
      } else {
        showToast(res.error || 'Could not load older messages', 'info');
      }
    } finally {
      setLoadingOlderChat(false);
    }
  }, [loadingOlderChat, showToast]);

  const handleUpdateChatWallpaper = (wallpaper: ChatWallpaperConfig | undefined) => {
    if (!isHost) return;
    handleUpdateTrip(
      (prev) => ({
        ...prev,
        chatWallpaper: wallpaper,
      }),
      wallpaper ? 'Chat wallpaper updated for crew' : 'Chat wallpaper reset to default',
    );
  };

  const handleToggleChatHistoryForNewMembers = (allow: boolean) => {
    if (!isHost) return;
    handleUpdateTrip(
      (prev) => ({
        ...prev,
        chatHistoryForNewMembers: allow,
      }),
      allow
        ? 'New crew can now read earlier chat history'
        : 'New crew will only see messages after joining',
    );
  };

  const handleStartTour = () => {
    setMenuOpen(false);
    setChatOpen(false);
    setActiveRouteTarget(null);
    setActiveTab('home');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    window.setTimeout(() => {
      setTourOpen(true);
    }, 180);
  };

  const visibleSavedTrips = useMemo(
    () => filterJoinedTrips(savedTrips, joinedTripCodes),
    [savedTrips, joinedTripCodes],
  );

  const showDock = route === 'hub' && !activeRouteTarget && !chatOpen;
  const isDockVisible = hasRevealedDock || phase === 'on-trip' || activeTab !== 'home';
  const dockHiddenForHero =
    route === 'hub' &&
    !activeRouteTarget &&
    !chatOpen &&
    activeTab === 'home' &&
    phase === 'pre-trip' &&
    !isDockVisible;

  const isPlanBottomBleed =
    route === 'hub' && !activeRouteTarget && !chatOpen && activeTab === 'plan';

  const ambientTheme =
    route === 'hub' && !activeRouteTarget && !chatOpen ? activeTab : 'home';

  return (
    <OverlayProvider>
      <div className="app-viewport">
        <div className="ambient-mesh" data-ambient={ambientTheme} aria-hidden="true">
          <div className="ambient-blob ambient-blob--matcha" />
          <div className="ambient-blob ambient-blob--sunlight" />
          <div className="ambient-blob ambient-blob--mint" />
        </div>

        <main
          ref={shellRef}
          className="app-shell"
          style={
            isPlanBottomBleed
              ? { paddingBottom: 0 }
              : !showDock
                ? { paddingBottom: 'calc(var(--safe-bottom) + 20px)' }
                : undefined
          }
        >
          {route === 'landing' && (
            <LandingGateScreen
              savedTrips={visibleSavedTrips}
              onJoinCode={handleJoinCode}
              onOpenCreate={() => setRoute('create')}
              onWatchPromo={() =>
                setVideoModal({ open: true, kind: 'marketing', autoOpened: false })
              }
            />
          )}

          {route === 'who' && (
            <WhoAreYouScreen
              trip={activeTrip}
              selectedMemberId={activeMemberId}
              onSelectProfile={handleSelectProfile}
              onSetMemberPasscode={handleSetMemberPasscode}
              onBack={() => setRoute('landing')}
            />
          )}

          <Suspense fallback={<GaskeunLoader />}>
            {route === 'create' && (
              <CreateTripScreen
                onCreated={handleTripCreated}
                onOpenTrip={(trip) => {
                  setActiveTrip(trip);
                  setActiveTab('home');
                  setRoute('hub');
                }}
                onCopyInvite={(url) => handleCopyInvite(url)}
                onBack={() => setRoute('landing')}
              />
            )}

            {route === 'hub' && activeRouteTarget && (
              <RouteMapView
                target={activeRouteTarget}
                trip={activeTrip}
                activeMemberId={activeMemberId}
                activeMemberName={activeMemberName}
                livePins={mergedCrewPins}
                onUpsertCrewPin={handleUpsertCrewPin}
                onClearOwnPin={handleClearOwnCrewPin}
                onNotify={showToast}
                onBack={() => setActiveRouteTarget(null)}
                onSelectPlanItem={(stop) => {
                  setActiveRouteTarget((prev) =>
                    prev
                      ? {
                          ...prev,
                          title: stop.title,
                          subtitle: stop.locationHint,
                          address: stop.address,
                          parkingNote: stop.parkingNote,
                          mapsUrl: stop.mapsUrl,
                          coords: stop.coords,
                          focusedItemId: stop.id,
                        }
                      : null,
                  );
                }}
              />
            )}

            {route === 'hub' && !activeRouteTarget && chatOpen && (
              <CrewChatScreen
                trip={activeTrip}
                messages={visibleChatMessages}
                polls={visibleChatPolls}
                pinnedMessageId={activeTrip.pinnedChatMessageId}
                readReceipts={chatReadReceipts}
                deliveryReceipts={chatDeliveryReceipts}
                pendingMessageIds={pendingChatIds}
                activeMemberId={activeMemberId}
                activeMember={activeMember}
                activeMemberName={activeMemberName}
                isHost={isHost}
                onlineMembers={onlineMembers}
                typingUsers={typingUsers}
                onSendText={handleSendChatText}
                onSendSticker={handleSendChatSticker}
                onToggleReaction={handleToggleChatReaction}
                onUnsendMessage={handleUnsendChatMessage}
                onUnsendMultiple={handleUnsendMultipleChatMessages}
                onDeleteSelected={handleDeleteSelectedChatMessages}
                onCreatePoll={handleCreateChatPoll}
                onVotePoll={handleVoteChatPoll}
                onToggleClosePoll={handleToggleCloseChatPoll}
                onTogglePinMessage={handleTogglePinChatMessage}
                onUpdateChatWallpaper={handleUpdateChatWallpaper}
                onToggleChatHistoryForNewMembers={handleToggleChatHistoryForNewMembers}
                hasMoreOlder={hasMoreOlderChat && !useSharedTripChatFallbackRef.current}
                loadingOlder={loadingOlderChat}
                onLoadOlderMessages={() => void handleLoadOlderChatMessages()}
                onTypingChange={handleChatTypingChange}
                onMarkRead={handleMarkChatRead}
                onNotify={showToast}
                onBack={() => setChatOpen(false)}
              />
            )}

            {route === 'hub' && !activeRouteTarget && !chatOpen && activeTab === 'plan' && (
              <PlanScreen
                trip={activeTrip}
                homePhase={phase}
                activeMemberId={activeMemberId}
                activeMemberName={activeMemberName}
                canEdit={canEditPlan}
                canDeleteIdeas={canDeleteIdeas}
                onRequestUnlockPin={() =>
                  showToast('Ask your Trip Host for Plan edit access', 'info')
                }
                onOpenRoute={(target) => setActiveRouteTarget(target)}
                onUpdateTrip={handleUpdateTrip}
                onNotify={showToast}
              />
            )}

            {route === 'hub' && !activeRouteTarget && !chatOpen && activeTab === 'wallet' && (
              <WalletScreen
                trip={activeTrip}
                personalTransactions={localData?.personalTransactions ?? []}
                canEdit={canEditWallet}
                isHost={isHost}
                viewOnlyMode={isViewOnlyActive}
                onOpenMenu={() => setMenuOpen(true)}
                onRequestUnlockPin={() =>
                  showToast('Ask your Trip Host for Wallet edit access', 'info')
                }
                onUpdateTrip={handleUpdateTrip}
                onUpsertPersonalTx={(tx, isNew) => void handleUpsertPersonalTx(tx, isNew)}
                onDeletePersonalTx={(id) => void handleDeletePersonalTx(id)}
              />
            )}

            {route === 'hub' && !activeRouteTarget && !chatOpen && activeTab === 'album' && (
              <AlbumScreen
                trip={activeTrip}
                localPhotos={localData?.localAlbumPhotos ?? []}
                cachedDrivePhotos={driveAlbumPhotos}
                activeMemberId={activeMemberId}
                activeMemberName={activeMemberName}
                canEdit={canEditPlan}
                canEditSettings={!isViewOnlyActive && isHost}
                canDeleteIdeas={canDeleteIdeas}
                viewOnlyMode={isViewOnlyActive}
                onDrivePhotosSync={handleDrivePhotosSync}
                onSaveLocalPhotos={(photos, msg) => void handleSaveLocalAlbumPhotos(photos, msg)}
                onUpdateTrip={handleUpdateTrip}
                onOpenSettings={openTripSettingsGated}
                onNotify={showToast}
              />
            )}

            {route === 'hub' && !activeRouteTarget && !chatOpen && activeTab === 'prep' && (
              <PrepScreen
                trip={activeTrip}
                personalPrep={localData?.personalPrep ?? []}
                personalBags={
                  localData?.personalBags !== undefined
                    ? localData.personalBags
                    : createDefaultPersonalBags()
                }
                canEdit={canEditPrep}
                viewOnlyMode={isViewOnlyActive}
                onOpenMenu={() => setMenuOpen(true)}
                onRequestUnlockPin={() =>
                  showToast('Ask your Trip Host for Group Prep edit access', 'info')
                }
                onUpdatePersonalPrep={(tasks, msg) => void handleUpdatePersonalPrep(tasks, msg)}
                onUpdatePersonalBags={(bags, tasksOverride, msg) =>
                  void handleUpdatePersonalBags(bags, tasksOverride, msg)
                }
                onUpdateGroupPrep={(tasks, msg) =>
                  handleUpdateTrip((prev) => ({ ...prev, groupPrep: tasks }), msg)
                }
              />
            )}
          </Suspense>

          {route === 'hub' && !activeRouteTarget && !chatOpen && activeTab === 'home' && (
            <HomeScreen
              trip={activeTrip}
              phase={phase}
              coverUrl={effectiveCoverUrl}
              hasCoverPhoto={hasCustomCoverPhoto}
              albumPhotos={homeAlbumPhotos}
              activeMemberId={activeMemberId}
              activeMember={activeMember}
              activeMemberName={activeMemberName}
              onlineMembers={onlineMembers}
              radarPins={mergedCrewPins}
              unreadChatCount={unreadChatCount}
              canEdit={canEditCrew}
              viewOnlyMode={isViewOnlyActive}
              onOpenMenu={() => setMenuOpen(true)}
              onOpenChat={() => setChatOpen(true)}
              onOpenRadar={() => setActiveRouteTarget(buildCrewRadarTarget(activeTrip))}
              onOpenRecap={() => setRecapOpen(true)}
              onSetConvoyStatus={handleSetConvoyStatus}
              onOpenTripSettings={openTripSettingsGated}
              onSwitchTrip={handleLeaveTrip}
              onNavigateTab={handleNavigateTab}
              isDockVisible={isDockVisible}
              onRevealDock={() => setHasRevealedDock(true)}
              onUploadCover={(cropped) => void handleUploadCover(cropped)}
              onRequestUnlockPin={() =>
                showToast('Ask your Trip Host for Crew edit access', 'info')
              }
              onNotify={showToast}
              onOpenRoute={(target) => setActiveRouteTarget(target)}
              onUpdateTrip={handleUpdateTrip}
            />
          )}
        </main>

        {showDock && (
          <ExpandingGlassDock
            activeTab={activeTab}
            hidden={dockHiddenForHero}
            unreadChatCount={unreadChatCount}
            onOpenChat={() => setChatOpen(true)}
            onChange={handleNavigateTab}
          />
        )}

        <TripMenuSheet
          open={menuOpen}
          trip={activeTrip}
          phase={phase}
          canEdit={canEdit}
          hasEditRights={hasEditRights}
          viewOnlyMode={isViewOnlyActive}
          isHost={isHost}
          activeMember={activeMember}
          activeMemberName={activeMemberName}
          lastSyncedAt={lastSyncedAt}
          lastSyncError={lastSyncError}
          isSyncingCloud={isSyncingCloud}
          unreadChatCount={unreadChatCount}
          onForceSync={() =>
            void syncActiveTripFromCloud(activeTrip.code, activeTrip, {
              force: true,
              notify: true,
            })
          }
          onOpenChat={() => setChatOpen(true)}
          onOpenRecap={() => setRecapOpen(true)}
          onStartTour={handleStartTour}
          onWatchVideo={(kind) => setVideoModal({ open: true, kind, autoOpened: false })}
          onToggleViewOnlyMode={handleToggleViewOnlyMode}
          onPhaseChange={(next) => {
            triggerFeedback('tap');
            setPhase(next);
            showToast(
              next === 'pre-trip' ? 'Switched to Countdown View' : 'Switched to Live Trail View',
              'info',
            );
          }}
          onUpdateActiveAvatar={(avatarDataUrl) => {
            if (activeMember) {
              handleUpdateMemberAvatar(activeMember.id, avatarDataUrl);
            }
          }}
          onSetMemberPasscode={handleSetMemberPasscode}
          onToggleMemberScope={handleToggleMemberScope}
          onClearEditLog={handleClearEditLog}
          onOpenTripSettings={openTripSettingsGated}
          onCopyInvite={() => handleCopyInvite()}
          onSwitchProfile={() => setRoute('who')}
          onLeaveTrip={handleLeaveTrip}
          onExportExcel={() => void handleExportExcel()}
          onExportJson={handleExportJson}
          onImportJson={handleImportJsonFile}
          onRestoreCloudSnapshot={handleRestoreCloudSnapshot}
          onNotify={showToast}
          onClose={() => setMenuOpen(false)}
        />

        {recapOpen && (
          <Suspense fallback={null}>
            <TripRecapSheet
              open={recapOpen}
              trip={activeTrip}
              messages={visibleChatMessages}
              polls={activeTrip.chatPolls ?? []}
              albumPhotos={homeAlbumPhotos}
              onNotify={showToast}
              onClose={() => setRecapOpen(false)}
            />
          </Suspense>
        )}

        {settingsOpen && (
          <Suspense fallback={null}>
            <TripSettingsSheet
              key={`ts-${activeTrip.id}`}
              open={settingsOpen}
              trip={activeTrip}
              onSave={(patch) => {
                handleUpdateTrip(
                  (prev) => ({
                    ...prev,
                    title: patch.title,
                    subtitle: patch.subtitle,
                    departureAt: patch.departureAt,
                    albumUrl: patch.gdriveFolderUrl || prev.albumUrl,
                    gdriveFolderUrl: patch.gdriveFolderUrl,
                    gdriveScriptUrl: patch.gdriveScriptUrl,
                    chatHistoryForNewMembers: patch.chatHistoryForNewMembers,
                    financeConfig: {
                      ...prev.financeConfig,
                      poolTargetPerPerson: patch.poolTargetPerPerson,
                      fundraiseTarget: patch.fundraiseTarget,
                      minimumDpPerPerson: patch.minimumDpPerPerson,
                    },
                  }),
                  'Trip settings updated',
                );
              }}
              onCopyText={handleCopyText}
              onClose={() => setSettingsOpen(false)}
            />
          </Suspense>
        )}

        {(() => {
          const importDropRisks = analyzeBackupDropRisks(activeTrip, pendingImportTrip);
          return (
            <ConfirmDialog
              open={Boolean(pendingImportTrip)}
              title="Import shared trip backup?"
              description={
                pendingImportTrip
                  ? `Update "${pendingImportTrip.title}" (${pendingImportTrip.code})? Your personal wallet and private packing list stay untouched, and your current cloud copy is archived automatically.`
                  : ''
              }
              warningTitle="Warning: this backup has fewer items than your current trip"
              warningItems={importDropRisks.map((w) => w.message)}
              confirmLabel={importDropRisks.length > 0 ? 'Import Anyway' : 'Import Update'}
              destructive={importDropRisks.length > 0}
              onCancel={() => setPendingImportTrip(null)}
              onConfirm={() => void confirmImportJson()}
            />
          );
        })()}

        <Toast
          open={toast.open}
          message={toast.message}
          tone={toast.tone}
          onClose={() => setToast((prev) => ({ ...prev, open: false }))}
        />

        {chatHeadsUp &&
          !chatOpen &&
          typeof document !== 'undefined' &&
          createPortal(
            <button
              type="button"
              className="gk-chat-heads-up tactile"
              onClick={() => {
                triggerFeedback('tap');
                setChatHeadsUp(null);
                setChatOpen(true);
              }}
            >
              <Avatar
                initials={chatHeadsUp.initials}
                name={chatHeadsUp.senderName}
                src={chatHeadsUp.avatarDataUrl}
                size="sm"
                bg={chatHeadsUp.avatarBg}
                color={chatHeadsUp.avatarColor}
                variant="solid"
              />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)' }}>
                  {chatHeadsUp.senderName}
                </div>
                <div
                  style={{
                    fontSize: 12,
                    color: 'var(--text-secondary)',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {chatHeadsUp.body}
                </div>
              </div>
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  color: 'var(--brand-matcha)',
                  flexShrink: 0,
                }}
              >
                Reply
              </span>
            </button>,
            document.body,
          )}
        <OnboardingTour
          open={tourOpen && route === 'hub' && !chatOpen && !activeRouteTarget}
          tripCode={activeTrip.code}
          tripTitle={activeTrip.title}
          activeMemberId={activeMemberId}
          memberName={activeMemberName}
          access={{
            isHost,
            canEditCrew,
            canEditPlan,
            canEditWallet,
            canEditPrep,
          }}
          onNavigateTab={(tab) => setActiveTab(tab)}
          onRevealDock={() => setHasRevealedDock(true)}
          onNotify={showToast}
          onFinish={() => {
            markTourCompleted(activeTrip.code, activeMemberId);
            setTourOpen(false);
            setActiveTab('home');
            window.scrollTo({ top: 0, behavior: 'smooth' });
            showToast('You are all set! Have an awesome trip', 'success');
            if (!hasSeenSpotlightVideo('tutorial')) {
              window.setTimeout(() => {
                setVideoModal({ open: true, kind: 'tutorial', autoOpened: true });
              }, 360);
            }
          }}
          onSkip={() => {
            markTourCompleted(activeTrip.code, activeMemberId);
            setTourOpen(false);
            setActiveTab('home');
            window.scrollTo({ top: 0, behavior: 'smooth' });
            if (!hasSeenSpotlightVideo('tutorial')) {
              window.setTimeout(() => {
                setVideoModal({ open: true, kind: 'tutorial', autoOpened: true });
              }, 360);
            }
          }}
        />

        <VideoSpotlightModal
          open={videoModal.open}
          kind={videoModal.kind}
          autoOpened={videoModal.autoOpened}
          onClose={() => {
            markSpotlightVideoSeen(videoModal.kind);
            setVideoModal((prev) => ({ ...prev, open: false }));
          }}
        />
      </div>
    </OverlayProvider>
  );
}

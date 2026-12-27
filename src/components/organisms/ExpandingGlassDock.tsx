import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  Calendar,
  Home,
  Images,
  ListChecks,
  MessageCircle,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { LiquidTabBar } from 'quick-liquid';
import { useHasActiveOverlay } from '../../context/OverlayContext';
import { triggerFeedback } from '../../services/feedback';
import type { DockTabId } from '../../types/trip';
import { LiquidGlassSurface } from '../atoms/LiquidGlassSurface';
import { hitTestDockTabIndex } from './dockPhysics';
import './ExpandingGlassDock.css';

interface DockItemConfig {
  id: DockTabId;
  label: string;
  Icon: LucideIcon;
}

const DOCK_ITEMS: DockItemConfig[] = [
  { id: 'home', label: 'Home', Icon: Home },
  { id: 'plan', label: 'Plan', Icon: Calendar },
  { id: 'wallet', label: 'Wallet', Icon: Wallet },
  { id: 'album', label: 'Album', Icon: Images },
  { id: 'prep', label: 'Prep', Icon: ListChecks },
];

const LIQUID_TAB_SPRING = { stiffness: 360, damping: 23, mass: 0.95 };

export interface ExpandingGlassDockProps {
  activeTab: DockTabId;
  hidden?: boolean;
  unreadChatCount?: number;
  onOpenChat?: () => void;
  onChange: (tab: DockTabId) => void;
}

export function ExpandingGlassDock({
  activeTab,
  hidden = false,
  unreadChatCount = 0,
  onOpenChat,
  onChange,
}: ExpandingGlassDockProps) {
  const hasOverlay = useHasActiveOverlay();
  const isDockHidden = hidden || hasOverlay;
  const isChatHidden = hasOverlay;

  const navRef = useRef<HTMLElement | null>(null);
  const tabBarRef = useRef<LiquidTabBar | null>(null);
  const activeIndex = useMemo(() => {
    const idx = DOCK_ITEMS.findIndex((item) => item.id === activeTab);
    return idx >= 0 ? idx : 0;
  }, [activeTab]);
  const activeIndexRef = useRef(activeIndex);
  activeIndexRef.current = activeIndex;

  const [scrubIndex, setScrubIndex] = useState<number | null>(null);
  const scrubRef = useRef<{
    pointerId: number | null;
    startX: number;
    active: boolean;
    previewIndex: number;
  }>({ pointerId: null, startX: 0, active: false, previewIndex: activeIndex });
  const suppressClickUntilRef = useRef(0);

  // Mount quick-liquid `LiquidTabBar` for spring + jelly-stretch droplet indicator
  useEffect(() => {
    const navEl = navRef.current;
    if (!navEl) return;
    const itemEls = Array.from(navEl.querySelectorAll<HTMLElement>('.gk-dock__item'));
    if (itemEls.length === 0) return;

    const bar = new LiquidTabBar(navEl, itemEls, {
      orientation: 'horizontal',
      stretch: 0.26,
      spring: LIQUID_TAB_SPRING,
      hoverFollower: false,
      glass: false,
    });
    bar.selectImmediate(activeIndexRef.current);
    tabBarRef.current = bar;

    let alive = true;
    const realign = () => {
      if (alive) bar.selectImmediate(activeIndexRef.current);
    };
    document.fonts?.ready.then(realign).catch(() => {});

    return () => {
      alive = false;
      bar.destroy();
      tabBarRef.current = null;
    };
  }, []);

  // Glide liquid droplet whenever active tab changes normally
  useEffect(() => {
    if (scrubRef.current.active) return;
    tabBarRef.current?.select(activeIndex);
  }, [activeIndex]);

  // Clean up scrubbing if dock hides mid-gesture
  useEffect(() => {
    if (!isDockHidden) return;
    if (scrubRef.current.pointerId !== null) {
      scrubRef.current = {
        pointerId: null,
        startX: 0,
        active: false,
        previewIndex: activeIndexRef.current,
      };
      setScrubIndex(null);
    }
  }, [isDockHidden]);

  const handlePointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    if (isDockHidden || e.button > 0) return;
    scrubRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      active: false,
      previewIndex: activeIndex,
    };
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLElement>) => {
    const st = scrubRef.current;
    if (st.pointerId !== e.pointerId || !navRef.current) return;

    if (!st.active) {
      if (Math.abs(e.clientX - st.startX) < 10) return;
      st.active = true;
      try {
        navRef.current.setPointerCapture(e.pointerId);
      } catch {
        // ignore synthetic test events without active pointer capture
      }
    }

    const rect = navRef.current.getBoundingClientRect();
    const nextIdx = hitTestDockTabIndex(e.clientX, rect.left, rect.width, DOCK_ITEMS.length);
    if (nextIdx !== st.previewIndex) {
      st.previewIndex = nextIdx;
      setScrubIndex(nextIdx);
      tabBarRef.current?.select(nextIdx);
      triggerFeedback('tick');
    }
  };

  const finishScrub = (e: ReactPointerEvent<HTMLElement>, commitSelection: boolean) => {
    const st = scrubRef.current;
    if (st.pointerId !== e.pointerId) return;
    const wasScrubbing = st.active;
    const targetIdx = st.previewIndex;

    scrubRef.current = {
      pointerId: null,
      startX: 0,
      active: false,
      previewIndex: activeIndexRef.current,
    };
    setScrubIndex(null);

    if (wasScrubbing) {
      suppressClickUntilRef.current = Date.now() + 80;
      try {
        if (navRef.current?.hasPointerCapture(e.pointerId)) {
          navRef.current.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }
      if (commitSelection) {
        const nextItem = DOCK_ITEMS[targetIdx];
        if (nextItem && targetIdx !== activeIndexRef.current) {
          triggerFeedback('tap');
          onChange(nextItem.id);
        } else {
          tabBarRef.current?.select(activeIndexRef.current);
        }
      } else {
        tabBarRef.current?.select(activeIndexRef.current);
      }
    }
  };

  const visualActiveIndex = scrubIndex ?? activeIndex;

  return (
    <div className="gk-dock-bar">
      {/* Main 5-Tab Liquid Glass Capsule with quick-liquid Snell Refraction & Jelly Droplet */}
      <div
        data-tour="glass-dock"
        className={`gk-dock-pill-slot ${isDockHidden ? 'gk-dock-slot--hidden' : ''}`}
        aria-hidden={isDockHidden}
      >
        <LiquidGlassSurface
          cornerRadius={999}
          displacementScale={32}
          bezelWidth={26}
          thickness={24}
          magnification={1.06}
          chromaticAberration={0.2}
          blurAmount={0.5}
          saturation={155}
          tintOpacity={0.025}
          edgeHighlight={0.98}
          specularStrength={0.44}
          fresnelPower={2.1}
          elevation={1.1}
          appearance="light"
          hoverLighting
          cursorTracking
          className="gk-dock-lgr-host"
          fallbackClassName="gk-dock-fallback"
        >
          <nav
            ref={navRef}
            className="gk-dock"
            aria-label="Main navigation"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={(e) => finishScrub(e, true)}
            onPointerCancel={(e) => finishScrub(e, false)}
          >
            {DOCK_ITEMS.map(({ id, label, Icon }, idx) => {
              const isSelected = activeTab === id;
              const isVisualActive = visualActiveIndex === idx;
              return (
                <button
                  key={id}
                  type="button"
                  tabIndex={isDockHidden ? -1 : 0}
                  className={`gk-dock__item ${isVisualActive ? 'gk-dock__item--active' : ''}`}
                  onClick={() => {
                    if (Date.now() < suppressClickUntilRef.current) return;
                    if (!isSelected) triggerFeedback('tap');
                    onChange(id);
                  }}
                  aria-current={isSelected ? 'page' : undefined}
                  aria-label={label}
                >
                  <Icon size={18.5} strokeWidth={isVisualActive ? 2.2 : 1.8} />
                  <span className="gk-dock__label">{label}</span>
                </button>
              );
            })}
          </nav>
        </LiquidGlassSurface>
      </div>

      {/* Detached Circular Liquid Glass Crew Chat Orb with Liquid Press Squish */}
      {onOpenChat && (
        <div
          data-tour="home-chat"
          className={`gk-dock-chat-slot ${isChatHidden ? 'gk-dock-slot--hidden' : ''}`}
          aria-hidden={isChatHidden}
        >
          <LiquidGlassSurface
            cornerRadius={999}
            displacementScale={32}
            bezelWidth={22}
            thickness={24}
            magnification={1.07}
            chromaticAberration={0.2}
            blurAmount={0.5}
            saturation={155}
            tintOpacity={0.025}
            edgeHighlight={0.98}
            specularStrength={0.46}
            fresnelPower={2.1}
            elevation={1.1}
            appearance="light"
            hoverLighting
            cursorTracking
            liquidPress={{ scale: 0.88, squish: 0.04 }}
            className="gk-dock-chat-lgr-host"
            fallbackClassName="gk-dock-chat-fallback"
          >
            <button
              type="button"
              tabIndex={isChatHidden ? -1 : 0}
              className="gk-dock-chat-btn"
              aria-label={
                unreadChatCount > 0
                  ? `Open crew chat (${unreadChatCount} unread)`
                  : 'Open crew chat'
              }
              title="Crew Chat"
              onClick={() => {
                triggerFeedback('tap');
                onOpenChat();
              }}
            >
              <MessageCircle size={20.5} strokeWidth={1.95} />
            </button>
          </LiquidGlassSurface>
          {unreadChatCount > 0 && (
            <span className="gk-dock-chat-badge" aria-hidden="true">
              {unreadChatCount > 99 ? '99+' : unreadChatCount}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

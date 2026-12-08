import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Volume2, VolumeX, X } from 'lucide-react';
import { useRegisterOverlay } from '../../context/OverlayContext';
import { triggerFeedback } from '../../services/feedback';
import { useBackHandler } from '../../services/pwaHistory';
import { getSpotlightVideoUrl, type SpotlightVideoKind } from '../../services/videoModals';
import { Button } from '../atoms';
import './videoSpotlight.css';

export interface VideoSpotlightModalProps {
  open: boolean;
  kind: SpotlightVideoKind;
  /** True when opened automatically (starts muted for mobile autoplay policy); false when opened via user tap */
  autoOpened?: boolean;
  onClose: () => void;
}

const MODAL_COPY: Record<
  SpotlightVideoKind,
  { badge: string; title: string; caption: string; cta: string }
> = {
  marketing: {
    badge: 'Promo',
    title: 'Meet GASKEUN!',
    caption: 'Your crew travel hub',
    cta: 'Explore App',
  },
  tutorial: {
    badge: 'Guide',
    title: 'Quick Video Walkthrough',
    caption: 'Plan, Wallet, Album & Crew Chat',
    cta: 'Got It',
  },
};

export function VideoSpotlightModal({
  open,
  kind,
  autoOpened = true,
  onClose,
}: VideoSpotlightModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [muted, setMuted] = useState(autoOpened);

  useRegisterOverlay(open);
  useBackHandler(open, onClose, 'sheet', `video-${kind}`);

  useEffect(() => {
    if (!open) return;
    setMuted(autoOpened);
    const el = videoRef.current;
    if (!el) return;
    el.currentTime = 0;
    el.muted = autoOpened;
    void el.play().catch(() => {
      // Fallback: retry muted if browser blocked unmuted autoplay
      el.muted = true;
      setMuted(true);
      void el.play().catch(() => {});
    });
  }, [open, kind, autoOpened]);

  if (!open || typeof document === 'undefined') return null;

  const copy = MODAL_COPY[kind];
  const src = getSpotlightVideoUrl(kind);

  const handleToggleMute = () => {
    triggerFeedback('tap');
    const nextMuted = !muted;
    setMuted(nextMuted);
    if (videoRef.current) {
      videoRef.current.muted = nextMuted;
      if (videoRef.current.paused) {
        void videoRef.current.play().catch(() => {});
      }
    }
  };

  return createPortal(
    <div
      className="gk-video-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="gk-video-modal-title"
      onClick={onClose}
    >
      <div className="gk-video-modal" onClick={(e) => e.stopPropagation()}>
        <div className="gk-video-modal__header">
          <div className="gk-video-modal__heading">
            <span className="gk-video-modal__badge">{copy.badge}</span>
            <h2 id="gk-video-modal-title" className="gk-video-modal__title">
              {copy.title}
            </h2>
          </div>
          <button
            type="button"
            className="gk-video-modal__close tactile"
            aria-label="Close video"
            onClick={() => {
              triggerFeedback('tap');
              onClose();
            }}
          >
            <X size={16} strokeWidth={2.2} />
          </button>
        </div>

        <div className="gk-video-stage">
          <video
            ref={videoRef}
            className="gk-video-stage__player"
            src={src}
            playsInline
            autoPlay
            muted={muted}
            controls
            preload="metadata"
          />
          <button
            type="button"
            className="gk-video-stage__sound-pill tactile"
            aria-label={muted ? 'Unmute video' : 'Mute video'}
            onClick={handleToggleMute}
          >
            {muted ? <VolumeX size={13} strokeWidth={2.2} /> : <Volume2 size={13} strokeWidth={2.2} />}
            <span>{muted ? 'Tap for sound' : 'Sound on'}</span>
          </button>
        </div>

        <div className="gk-video-modal__footer">
          <span className="gk-video-modal__caption">{copy.caption}</span>
          <Button
            variant="matcha"
            size="sm"
            onClick={() => {
              triggerFeedback('tap');
              onClose();
            }}
          >
            {copy.cta}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

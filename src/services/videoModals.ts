const MARKETING_VIDEO_SEEN_KEY = 'gaskeun_seen_marketing_video_v1';
const TUTORIAL_VIDEO_SEEN_KEY = 'gaskeun_seen_tutorial_video_v1';

export type SpotlightVideoKind = 'marketing' | 'tutorial';

export function hasSeenSpotlightVideo(kind: SpotlightVideoKind): boolean {
  try {
    const key = kind === 'marketing' ? MARKETING_VIDEO_SEEN_KEY : TUTORIAL_VIDEO_SEEN_KEY;
    return window.localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

export function markSpotlightVideoSeen(kind: SpotlightVideoKind): void {
  try {
    const key = kind === 'marketing' ? MARKETING_VIDEO_SEEN_KEY : TUTORIAL_VIDEO_SEEN_KEY;
    window.localStorage.setItem(key, '1');
  } catch {
    // ignore storage quota / private-mode errors
  }
}

export function getSpotlightVideoUrl(kind: SpotlightVideoKind): string {
  const base = import.meta.env.BASE_URL || '/';
  const cleanBase = base.endsWith('/') ? base : `${base}/`;
  return kind === 'marketing'
    ? `${cleanBase}videos/gaskeun-marketing.mp4?v=2`
    : `${cleanBase}videos/gaskeun-tutorial.mp4?v=1`;
}

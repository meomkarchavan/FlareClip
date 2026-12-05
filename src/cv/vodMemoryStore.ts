import { DetectedEvent, HighlightClip } from './types';

export const VOD_MEMORY_STORAGE_KEY = 'flareclip_vod_memory_v1';
const MAX_STORED_VODS = 25;

export interface VodMemoryEntry {
  id: string;
  title: string;
  sourceType: 'local' | 'youtube';
  sourceRef: string;
  durationSec: number;
  usernameAliases: string;
  clips: HighlightClip[];
  detectedEvents: DetectedEvent[];
  montageClipIds: string[];
  lastScannedSec: number;
  updatedAt: number;
}

export function getVodKeyForFile(file: File): string {
  return `file:${file.name}::${file.size}`;
}

export function extractYouTubeVideoId(url: string): string | null {
  const trimmed = url.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.hostname.includes('youtu.be')) {
      const id = parsed.pathname.replace(/^\//, '').split('/')[0];
      return id || null;
    }
    const v = parsed.searchParams.get('v');
    if (v) return v;
    const parts = parsed.pathname.split('/').filter(Boolean);
    const liveOrShortsIdx = parts.findIndex((p) => p === 'shorts' || p === 'live' || p === 'embed');
    if (liveOrShortsIdx >= 0 && parts[liveOrShortsIdx + 1]) {
      return parts[liveOrShortsIdx + 1];
    }
  } catch {
    // fallback regex if URL constructor fails
    const m = trimmed.match(/(?:v=|youtu\.be\/|shorts\/|live\/)([A-Za-z0-9_-]{6,})/);
    if (m) return m[1];
  }
  return null;
}

export function getVodKeyForYouTube(url: string): string {
  const id = extractYouTubeVideoId(url);
  return id ? `yt:${id}` : `yt:${url.trim()}`;
}

function readAllEntries(): Record<string, VodMemoryEntry> {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(VOD_MEMORY_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, VodMemoryEntry>;
    }
  } catch {
    // ignore corrupted storage
  }
  return {};
}

function writeAllEntries(map: Record<string, VodMemoryEntry>): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  // Prune to MAX_STORED_VODS newest entries
  let entries = Object.values(map).sort((a, b) => b.updatedAt - a.updatedAt);
  if (entries.length > MAX_STORED_VODS) {
    entries = entries.slice(0, MAX_STORED_VODS);
  }

  while (entries.length >= 0) {
    const nextMap: Record<string, VodMemoryEntry> = {};
    for (const item of entries) {
      nextMap[item.id] = item;
    }
    try {
      window.localStorage.setItem(VOD_MEMORY_STORAGE_KEY, JSON.stringify(nextMap));
      return;
    } catch {
      // QuotaExceededError: drop oldest entry and retry
      if (entries.length <= 1) {
        try {
          window.localStorage.removeItem(VOD_MEMORY_STORAGE_KEY);
        } catch {
          // ignore
        }
        return;
      }
      entries = entries.slice(0, entries.length - 1);
    }
  }
}

export function loadVodMemory(id: string): VodMemoryEntry | null {
  if (!id) return null;
  const map = readAllEntries();
  return map[id] ?? null;
}

export function saveVodMemory(entry: VodMemoryEntry): void {
  if (!entry.id) return;
  const map = readAllEntries();
  map[entry.id] = {
    ...entry,
    updatedAt: entry.updatedAt || Date.now(),
  };
  writeAllEntries(map);
}

export function listRecentVods(): VodMemoryEntry[] {
  const map = readAllEntries();
  return Object.values(map).sort((a, b) => b.updatedAt - a.updatedAt);
}

export function deleteVodMemory(id: string): void {
  if (!id) return;
  const map = readAllEntries();
  if (id in map) {
    delete map[id];
    writeAllEntries(map);
  }
}

export function clearAllVodMemory(): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.removeItem(VOD_MEMORY_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function exportMemoryBackupJson(): string {
  const map = readAllEntries();
  return JSON.stringify(
    {
      version: 1,
      exportedAt: Date.now(),
      entries: Object.values(map),
    },
    null,
    2,
  );
}

export function importMemoryBackupJson(jsonText: string): number {
  const parsed = JSON.parse(jsonText);
  const incoming: VodMemoryEntry[] = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.entries)
      ? parsed.entries
      : [];
  if (incoming.length === 0) return 0;

  const map = readAllEntries();
  let count = 0;
  for (const item of incoming) {
    if (item && typeof item.id === 'string' && Array.isArray(item.clips)) {
      map[item.id] = item;
      count += 1;
    }
  }
  writeAllEntries(map);
  return count;
}

export function formatRelativeTime(epochMs: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - epochMs) / 1000));
  if (diffSec < 60) return 'just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

import {
  AspectPreset,
  DetectedEvent,
  HighlightClip,
  NormalizedPoint,
  NormalizedRect,
} from './types';

// Always use the literal IPv4 loopback: on Windows `localhost` can resolve to
// `::1` first, which the engine (bound to 127.0.0.1) does not listen on, making
// every request stall until the timeout.
export const DEFAULT_LOCAL_ENGINE_URL = 'http://127.0.0.1:8765';

export interface LocalEngineHealth {
  ok: boolean;
  ffmpeg: boolean;
  ytdlp: boolean;
  gpuEncoder: string;
}

export interface CriticalOpsRois {
  killFeedRoi: NormalizedRect;
  medalLabelRoi: NormalizedRect;
  roundBannerRoi: NormalizedRect;
  topRightHpRoi: NormalizedRect;
  leftAlivePips: NormalizedPoint[];
  rightAlivePips: NormalizedPoint[];
}

export interface LocalScanStartRequest {
  sourceType: 'local' | 'youtube';
  source: string;
  usernameAliases: string[];
  rois: CriticalOpsRois;
  rangeStartSec?: number;
  rangeEndSec?: number;
}

export interface LocalScanStartResponse {
  jobId: string;
}

export interface LocalScanProgress {
  progress: number;
  currentSec?: number;
  etaSec?: number;
  message?: string;
}

export interface LocalScanCallbacks {
  onProgress?: (data: LocalScanProgress) => void;
  onEvent?: (event: DetectedEvent) => void;
  onClips?: (clips: HighlightClip[]) => void;
  onDone?: (clips?: HighlightClip[]) => void;
  onError?: (error: string) => void;
}

export interface LocalExportClipInput {
  id: string;
  title: string;
  startSec: number;
  endSec: number;
  aspectPreset: AspectPreset;
}

export interface LocalExportRequest {
  sourceType: 'local' | 'youtube';
  source: string;
  mode: 'clips' | 'montage';
  aspectPreset: AspectPreset;
  clips: LocalExportClipInput[];
  outputDir?: string;
  filename?: string;
}

export interface LocalExportResponse {
  ok: boolean;
  paths: string[];
  gpuEncoder?: string;
  error?: string;
}

let configuredBaseUrl = DEFAULT_LOCAL_ENGINE_URL;

export function getLocalEngineBaseUrl(): string {
  return configuredBaseUrl;
}

export function setLocalEngineBaseUrl(url: string): void {
  configuredBaseUrl = url.replace(/\/+$/, '') || DEFAULT_LOCAL_ENGINE_URL;
}

export function getYoutubeStreamUrl(
  youtubeUrl: string,
  baseUrl: string = getLocalEngineBaseUrl(),
): string {
  return `${baseUrl}/youtube/stream?url=${encodeURIComponent(youtubeUrl)}`;
}

export interface PickedLocalFile {
  path: string;
  name: string;
  size: number;
}

/**
 * Ask the local engine to show a native OS file picker. Returns the real path on
 * disk, which lets the engine scan/export multi-GB VODs without uploading them
 * through the browser.
 */
export async function pickLocalFile(
  baseUrl: string = configuredBaseUrl
): Promise<PickedLocalFile | null> {
  const res = await fetch(`${baseUrl}/pick-file`, { method: 'GET' });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(text || `Local engine /pick-file failed (${res.status})`);
  }
  const data = (await res.json()) as Partial<PickedLocalFile> & {
    cancelled?: boolean;
  };
  if (data.cancelled || !data.path) return null;
  return {
    path: data.path,
    name: data.name || data.path.replace(/^.*[\\/]/, ''),
    size: typeof data.size === 'number' ? data.size : 0,
  };
}

/** Range-streamable preview URL for a file already on disk. */
export function getMediaUrl(
  diskPath: string,
  baseUrl: string = getLocalEngineBaseUrl(),
): string {
  return `${baseUrl}/media?path=${encodeURIComponent(diskPath)}`;
}

export async function checkHealth(
  baseUrl: string = configuredBaseUrl
): Promise<LocalEngineHealth | null> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetch(`${baseUrl}/health`, {
      method: 'GET',
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as LocalEngineHealth;
    return data?.ok ? data : null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timeout);
  }
}

export async function startScan(
  request: LocalScanStartRequest,
  baseUrl: string = configuredBaseUrl
): Promise<LocalScanStartResponse> {
  const res = await fetch(`${baseUrl}/scan/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(text || `Local engine /scan/start failed (${res.status})`);
  }
  return (await res.json()) as LocalScanStartResponse;
}

export function subscribeScanEvents(
  jobId: string,
  callbacks: LocalScanCallbacks,
  baseUrl: string = configuredBaseUrl
): () => void {
  const es = new EventSource(`${baseUrl}/scan/${encodeURIComponent(jobId)}/events`);
  let closed = false;

  const close = () => {
    if (!closed) {
      closed = true;
      es.close();
    }
  };

  es.addEventListener('progress', (e) => {
    try {
      const data = JSON.parse((e as MessageEvent).data) as LocalScanProgress;
      callbacks.onProgress?.(data);
    } catch {
      // ignore malformed progress
    }
  });

  es.addEventListener('event', (e) => {
    try {
      const data = JSON.parse((e as MessageEvent).data) as DetectedEvent;
      callbacks.onEvent?.(data);
    } catch {
      // ignore malformed event
    }
  });

  es.addEventListener('clips', (e) => {
    try {
      const data = JSON.parse((e as MessageEvent).data) as
        | HighlightClip[]
        | { clips: HighlightClip[] };
      const clips = Array.isArray(data) ? data : data.clips;
      if (Array.isArray(clips)) {
        callbacks.onClips?.(clips);
      }
    } catch {
      // ignore malformed clips
    }
  });

  es.addEventListener('done', (e) => {
    try {
      const raw = (e as MessageEvent).data;
      if (raw) {
        const parsed = JSON.parse(raw) as HighlightClip[] | { clips?: HighlightClip[] };
        const clips = Array.isArray(parsed) ? parsed : parsed.clips;
        callbacks.onDone?.(clips);
      } else {
        callbacks.onDone?.();
      }
    } catch {
      callbacks.onDone?.();
    } finally {
      close();
    }
  });

  es.addEventListener('error', (e) => {
    const msgEvent = e as MessageEvent;
    if (msgEvent.data) {
      try {
        const parsed = JSON.parse(msgEvent.data) as { message?: string; error?: string };
        callbacks.onError?.(parsed.message || parsed.error || 'Local engine scan error');
      } catch {
        callbacks.onError?.(String(msgEvent.data));
      }
      close();
    } else if (es.readyState === EventSource.CLOSED && !closed) {
      callbacks.onError?.('Local engine SSE connection closed');
      close();
    }
  });

  return close;
}

export async function stopScan(
  jobId: string,
  baseUrl: string = configuredBaseUrl
): Promise<HighlightClip[]> {
  const res = await fetch(`${baseUrl}/scan/${encodeURIComponent(jobId)}/stop`, {
    method: 'POST',
  });
  if (!res.ok) {
    throw new Error(`Local engine /scan/${jobId}/stop failed (${res.status})`);
  }
  const data = (await res.json()) as HighlightClip[] | { clips?: HighlightClip[] };
  return Array.isArray(data) ? data : data.clips ?? [];
}

export async function exportClips(
  request: LocalExportRequest,
  baseUrl: string = configuredBaseUrl
): Promise<LocalExportResponse> {
  const res = await fetch(`${baseUrl}/export`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(text || `Local engine /export failed (${res.status})`);
  }
  return (await res.json()) as LocalExportResponse;
}

export async function uploadLocalFile(
  file: File,
  baseUrl: string = configuredBaseUrl
): Promise<string> {
  const form = new FormData();
  form.append('file', file, file.name);
  const res = await fetch(`${baseUrl}/upload`, {
    method: 'POST',
    body: form,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(text || `Local engine /upload failed (${res.status})`);
  }
  const data = (await res.json()) as { ok?: boolean; path?: string };
  if (!data?.path) {
    throw new Error('Local engine /upload did not return a file path');
  }
  return data.path;
}

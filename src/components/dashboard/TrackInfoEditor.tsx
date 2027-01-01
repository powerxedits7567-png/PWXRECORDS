import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Download,
  Lock,
  Pause,
  Play,
  RefreshCw,
} from 'lucide-react';
import {
  uploadDirectFile,
  useResolvedMediaUrl,
  useStorageStatus,
} from '../../lib/firestoreMedia';
import type { TrackDetail } from '../../types';
import PwxLogo from '../PwxLogo';
import CreditsEditor from './CreditsEditor';
import { formatMmSs, LANGUAGES } from './constants';

interface TrackInfoEditorProps {
  userId: string;
  track: TrackDetail;
  trackNumber: number;
  releaseTitle: string;
  isPartialEdit?: boolean;
  isAdminPreview?: boolean;
  saving?: boolean;
  onBack: () => void;
  onSave: (updated: TrackDetail) => void | Promise<void>;
}

export default function TrackInfoEditor({
  userId,
  track,
  trackNumber,
  releaseTitle,
  isPartialEdit = false,
  isAdminPreview = false,
  saving = false,
  onBack,
  onSave,
}: TrackInfoEditorProps) {
  const [draft, setDraft] = useState<TrackDetail>(() => ({
    ...track,
    artists: track.artists.map((a) => ({ ...a })),
    contributors: track.contributors.map((c) => ({ ...c, roles: [...c.roles] })),
  }));

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [localAudioPreview, setLocalAudioPreview] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [audioStatus, setAudioStatus] = useState<{
    message: string;
    tone: 'ok' | 'err' | 'info';
  } | null>(null);
  const [showUrlFallback, setShowUrlFallback] = useState(false);
  const [showExtraMeta, setShowExtraMeta] = useState(false);
  const [error, setError] = useState('');
  const storageStatus = useStorageStatus();

  useEffect(() => {
    return () => {
      if (localAudioPreview) URL.revokeObjectURL(localAudioPreview);
    };
  }, [localAudioPreview]);

  const resolvedDraftAudio = useResolvedMediaUrl(draft.audioUrl);
  const activeAudioSrc = localAudioPreview || resolvedDraftAudio;

  useEffect(() => {
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);
  }, [activeAudioSrc]);

  const togglePlay = async () => {
    const el = audioRef.current;
    if (!el || !activeAudioSrc) return;
    if (el.paused) {
      try {
        await el.play();
        setIsPlaying(true);
      } catch {
        setAudioStatus({
          message: 'Audio preview could not be played from this source.',
          tone: 'err',
        });
      }
    } else {
      el.pause();
      setIsPlaying(false);
    }
  };

  const handleSeek = (nextSec: number) => {
    const el = audioRef.current;
    const clamped = Math.max(0, duration > 0 ? Math.min(nextSec, duration) : nextSec);
    setCurrentTime(clamped);
    if (el && Number.isFinite(clamped)) {
      el.currentTime = clamped;
    }
  };

  const handlePreviewFromTikTokStart = async () => {
    const el = audioRef.current;
    if (!el || !activeAudioSrc) return;
    const target = Math.max(
      0,
      duration > 0 ? Math.min(draft.tiktokStartSeconds, duration) : draft.tiktokStartSeconds,
    );
    el.currentTime = target;
    setCurrentTime(target);
    try {
      await el.play();
      setIsPlaying(true);
    } catch {
      setAudioStatus({
        message: 'Could not start clip preview from this audio link.',
        tone: 'err',
      });
    }
  };

  const handleReplaceFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const ext = file.name.toLowerCase().split('.').pop() || '';
    const allowedExts = ['wav', 'flac', 'aiff', 'aif', 'alac'];
    if (!allowedExts.includes(ext)) {
      setAudioStatus({
        message:
          'Lossy files (MP3/M4A/AAC/OGG) are rejected. Choose a lossless WAV, FLAC, AIFF, or ALAC file.',
        tone: 'err',
      });
      return;
    }
    const maxAudioBytes = storageStatus.maxAudioMb * 1024 * 1024;
    if (file.size > maxAudioBytes) {
      setAudioStatus({
        message:
          storageStatus.mode === 'r2'
            ? `File exceeds the ${storageStatus.maxAudioMb} MB maximum upload limit.`
            : `File exceeds the ${storageStatus.maxAudioMb} MB free database limit (try FLAC, or connect Cloudflare R2 in Admin for up to 250 MB).`,
        tone: 'err',
      });
      return;
    }

    if (localAudioPreview) URL.revokeObjectURL(localAudioPreview);
    const previewUrl = URL.createObjectURL(file);
    setLocalAudioPreview(previewUrl);
    setDraft((prev) => ({ ...prev, audioFileName: file.name }));
    setUploading(true);
    setUploadProgress(0);
    setAudioStatus({
      message: `Uploading ${file.name} (${(file.size / 1048576).toFixed(1)} MB)...`,
      tone: 'info',
    });

    const contentType =
      file.type ||
      (ext === 'flac' ? 'audio/flac' : ext === 'aiff' || ext === 'aif' ? 'audio/aiff' : 'audio/wav');

    uploadDirectFile(file, 'audio', userId, contentType, (pct, part) => {
      setUploadProgress(pct);
      setAudioStatus({
        message: `Uploading ${file.name}... ${pct}%${part ? ` (${part})` : ''}`,
        tone: 'info',
      });
    })
      .then((mediaRef) => {
        setDraft((prev) => ({ ...prev, audioUrl: mediaRef, audioFileName: file.name }));
        setUploading(false);
        setUploadProgress(100);
        setAudioStatus({
          message: `Uploaded ${file.name} (${(file.size / 1048576).toFixed(1)} MB) directly.`,
          tone: 'ok',
        });
      })
      .catch((err) => {
        setUploading(false);
        setAudioStatus({
          message: err instanceof Error ? err.message : 'Could not upload audio file.',
          tone: 'err',
        });
      });
  };

  const handleSave = () => {
    setError('');
    if (uploading) {
      setError('Please wait for the audio upload to finish before saving.');
      return;
    }
    if (!isAdminPreview && !isPartialEdit) {
      if (!draft.title.trim()) {
        setShowExtraMeta(true);
        setError('Enter a track title before saving.');
        return;
      }
      if (draft.isrc.trim() && !/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/i.test(draft.isrc.trim())) {
        setShowExtraMeta(true);
        setError('ISRC must be 12 characters (e.g. GBABC2700001), or enable auto-assign.');
        return;
      }
    }
    const maxClipStart = duration > 0 ? Math.max(0, Math.floor(duration - 1)) : 3600;
    const cleaned: TrackDetail = {
      ...draft,
      title: draft.title.trim().slice(0, 140),
      version: draft.version.trim().slice(0, 60),
      audioUrl: draft.audioUrl.trim().slice(0, 1000),
      isrc: draft.autoAssignIsrc ? '' : draft.isrc.trim().toUpperCase().slice(0, 12),
      tiktokStartSeconds: draft.tiktokStartEnabled
        ? Math.min(maxClipStart, Math.max(0, Math.floor(Number(draft.tiktokStartSeconds) || 0)))
        : 0,
      artists: draft.artists.map((a) => ({
        ...a,
        name: a.name.trim().slice(0, 100),
      })),
      contributors: draft.contributors.map((c) => ({
        ...c,
        name: c.name.trim().slice(0, 120),
        roles: c.roles.map((r) => r.trim().slice(0, 40)).filter(Boolean),
      })),
    };
    void onSave(cleaned);
  };

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const maxStartSeconds = duration > 0 ? Math.max(0, Math.floor(duration)) : 600;

  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-[#054a25] bg-[radial-gradient(ellipse_90%_680px_at_50%_0%,rgba(31,179,90,0.55)_0%,transparent_70%),radial-gradient(ellipse_65%_860px_at_100%_55%,rgba(31,179,90,0.25)_0%,transparent_70%),linear-gradient(180deg,#0a6a34_0%,#054a25_44%,#032a15_100%)] text-[#f4fff8]">
      {activeAudioSrc && (
        <audio
          ref={audioRef}
          preload="metadata"
          src={activeAudioSrc}
          onLoadedMetadata={(e) => {
            const el = e.currentTarget;
            if (Number.isFinite(el.duration)) setDuration(el.duration);
          }}
          onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
          onEnded={() => setIsPlaying(false)}
          onPause={() => setIsPlaying(false)}
          onPlay={() => setIsPlaying(true)}
          className="hidden"
        />
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept=".wav,.flac,.aiff,.aif,.alac,audio/wav,audio/flac,audio/aiff"
        onChange={handleReplaceFile}
        className="hidden"
      />

      {/* Minimal Top Bar matching screenshot */}
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-white/12 bg-[#021c0d]/85 px-5 backdrop-blur-lg md:px-7">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 text-xs font-bold text-[#b5dcc3] transition-colors hover:text-[#d6ff4d]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Back to track list</span>
        </button>

        <div className="flex items-center gap-3">
          <span className="hidden text-xs text-[#8fc4a2] sm:inline">
            Track {String(trackNumber).padStart(2, '0')} · {releaseTitle || 'New release'}
          </span>
          {isAdminPreview && (
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#d6ff4d]">
              · Admin preview
            </span>
          )}
          <PwxLogo className="hidden h-5 md:block" />
        </div>
      </header>

      {/* Main Content — exact screenshot order & spacing */}
      <div className="flex-1 overflow-y-auto px-5 py-10 md:px-8">
        <div className="mx-auto w-full max-w-[700px] space-y-6">
          <h1 className="text-[28px] font-extrabold tracking-tight text-white">
            Track information
          </h1>

          {error && (
            <div className="flex items-start gap-2.5 rounded-xl border border-rose-400/45 bg-rose-500/15 px-4 py-3 text-xs text-rose-100">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {/* Partial editing only banner */}
          {isPartialEdit && (
            <div className="flex items-start gap-3 rounded-xl border border-white/15 bg-[#021c0d]/70 px-4 py-3.5 text-xs leading-relaxed text-[#b5dcc3] backdrop-blur-sm">
              <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[#d6ff4d]" aria-hidden="true" />
              <div>
                <p className="font-bold text-white">Partial editing only</p>
                <p className="mt-0.5">
                  This release has already been delivered to platforms. Only cover art, audio file,
                  or credit changes are allowed. For any other changes, please contact us.
                </p>
              </div>
            </div>
          )}

          {/* ── AUDIO SECTION (exact screenshot card) ─────────────────────── */}
          <section>
            <h2 className="mb-3 text-base font-bold text-white">Audio</h2>

            <div className="overflow-hidden rounded-xl border border-white/12 bg-[#021c0d]/75 shadow-lg backdrop-blur-md">
              <div className="flex items-center gap-4 px-5 py-5">
                <button
                  type="button"
                  onClick={() => void togglePlay()}
                  disabled={!activeAudioSrc}
                  aria-label={isPlaying ? 'Pause audio' : 'Play audio'}
                  className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#d6ff4d] text-[#05260e] transition-transform hover:scale-105 hover:bg-white disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {isPlaying ? (
                    <Pause className="h-4 w-4 fill-current" aria-hidden="true" />
                  ) : (
                    <Play className="ml-0.5 h-4 w-4 fill-current" aria-hidden="true" />
                  )}
                </button>

                <span className="font-mono-tabular w-11 shrink-0 text-xs text-[#b5dcc3]">
                  {formatMmSs(currentTime)}
                </span>

                <div className="relative flex flex-1 items-center">
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/15">
                    <div
                      className="h-full rounded-full bg-[#d6ff4d] transition-all"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                  <input
                    type="range"
                    aria-label="Audio playback scrubber"
                    min={0}
                    max={duration > 0 ? duration : 1}
                    step={0.1}
                    value={Math.min(currentTime, duration > 0 ? duration : 1)}
                    onChange={(e) => handleSeek(Number(e.target.value))}
                    disabled={!activeAudioSrc || duration <= 0}
                    className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-default"
                  />
                </div>

                <span className="font-mono-tabular w-11 shrink-0 text-right text-xs text-[#b5dcc3]">
                  {formatMmSs(duration)}
                </span>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 bg-black/25 px-5 py-3">
                <button
                  type="button"
                  onClick={() => setShowUrlFallback((v) => !v)}
                  className="text-[11px] font-bold text-[#8fc4a2] underline-offset-4 hover:text-[#d6ff4d] hover:underline"
                >
                  {draft.audioFileName
                    ? draft.audioFileName
                    : showUrlFallback
                      ? 'Hide HTTPS link'
                      : 'Use HTTPS link instead'}
                </button>

                <div className="flex items-center gap-5">
                  {activeAudioSrc ? (
                    <a
                      href={activeAudioSrc}
                      download={draft.audioFileName || `${draft.title || 'track'}.wav`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs font-bold text-[#b5dcc3] transition-colors hover:text-white"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Download</span>
                    </a>
                  ) : (
                    <span className="inline-flex cursor-not-allowed items-center gap-1.5 text-xs font-bold text-white/30">
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Download</span>
                    </span>
                  )}

                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={uploading}
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-[#d6ff4d] transition-colors hover:text-white disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${uploading ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    <span>{uploading ? `Uploading ${uploadProgress}%` : 'Replace'}</span>
                  </button>
                </div>
              </div>
            </div>

            {uploading && (
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full bg-[#d6ff4d] transition-all"
                  style={{ width: `${uploadProgress}%` }}
                />
              </div>
            )}

            {audioStatus && (
              <p
                className={`mt-2 text-[11px] leading-snug ${
                  audioStatus.tone === 'ok'
                    ? 'text-[#4ade80]'
                    : audioStatus.tone === 'err'
                      ? 'text-rose-300'
                      : 'text-[#d6ff4d]'
                }`}
              >
                {audioStatus.message}
              </p>
            )}

            {showUrlFallback && (
              <input
                type="url"
                maxLength={1000}
                value={draft.audioUrl}
                onChange={(e) => setDraft((prev) => ({ ...prev, audioUrl: e.target.value }))}
                placeholder="https://.../master.wav"
                className="mt-2.5 h-10 w-full rounded-lg border border-white/20 bg-black/35 px-3 text-xs text-white placeholder:text-white/35 focus:border-[#d6ff4d] focus:outline-none"
              />
            )}

            {/* TikTok Start Point Checkbox directly under Audio card */}
            <label className="mt-4 flex cursor-pointer items-center gap-2.5 text-sm text-white">
              <input
                type="checkbox"
                checked={draft.tiktokStartEnabled}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    tiktokStartEnabled: e.target.checked,
                    tiktokStartSeconds:
                      e.target.checked && prev.tiktokStartSeconds === 0
                        ? Math.min(29, maxStartSeconds)
                        : prev.tiktokStartSeconds,
                  }))
                }
                className="h-4 w-4 accent-[#d6ff4d]"
              />
              <span>Define the audio start point (only for TikTok)</span>
            </label>

            {draft.tiktokStartEnabled && (
              <div className="mt-3 rounded-xl border border-white/12 bg-[#021c0d]/70 p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <span className="text-xs font-bold text-[#b5dcc3]">Clip start time</span>
                    <input
                      type="number"
                      min={0}
                      max={maxStartSeconds}
                      value={draft.tiktokStartSeconds}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          tiktokStartSeconds: Math.max(
                            0,
                            Math.min(maxStartSeconds, Math.floor(Number(e.target.value) || 0)),
                          ),
                        }))
                      }
                      className="font-mono-tabular h-9 w-20 rounded-lg border border-white/20 bg-[#042312] px-2.5 text-xs text-white focus:border-[#d6ff4d] focus:outline-none"
                    />
                    <span className="font-mono-tabular text-xs font-bold text-[#d6ff4d]">
                      ({formatMmSs(draft.tiktokStartSeconds)})
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setDraft((prev) => ({
                          ...prev,
                          tiktokStartSeconds: Math.floor(currentTime),
                        }))
                      }
                      disabled={!activeAudioSrc}
                      className="h-8 rounded-lg border border-white/20 bg-black/30 px-2.5 text-[11px] font-bold text-[#b5dcc3] hover:border-[#d6ff4d] hover:text-white disabled:opacity-40"
                    >
                      Use current time
                    </button>
                    <button
                      type="button"
                      onClick={() => void handlePreviewFromTikTokStart()}
                      disabled={!activeAudioSrc}
                      className="h-8 rounded-lg border border-[#d6ff4d]/50 bg-[#d6ff4d]/15 px-2.5 text-[11px] font-bold text-[#d6ff4d] hover:bg-[#d6ff4d] hover:text-[#05260e] disabled:opacity-40"
                    >
                      Preview from {formatMmSs(draft.tiktokStartSeconds)}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* ── CREDITS SECTION (exact screenshot order: directly below Audio) */}
          <section className="pt-2">
            <CreditsEditor
              artists={draft.artists}
              contributors={draft.contributors}
              instrumental={draft.instrumental}
              onArtistsChange={(artists) => setDraft((prev) => ({ ...prev, artists }))}
              onContributorsChange={(contributors) =>
                setDraft((prev) => ({ ...prev, contributors }))
              }
              onError={setError}
            />
          </section>

          {/* ── Collapsible extra track details (ISRC, version, explicit, instrumental) */}
          <section className="border-t border-white/10 pt-4">
            <button
              type="button"
              onClick={() => setShowExtraMeta((v) => !v)}
              className="flex w-full items-center justify-between text-left text-xs font-bold text-[#8fc4a2] hover:text-[#d6ff4d]"
            >
              <span>
                Track title, version, language, ISRC &amp; explicit flags
                {isPartialEdit ? ' (locked after delivery)' : ''}
              </span>
              {showExtraMeta ? (
                <ChevronUp className="h-4 w-4" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-4 w-4" aria-hidden="true" />
              )}
            </button>

            {showExtraMeta && (
              <div className="mt-4 space-y-4 rounded-xl border border-white/12 bg-[#021c0d]/70 p-5">
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="block">
                    <span className="mb-1.5 block text-xs font-bold text-[#b5dcc3]">
                      Track title *
                    </span>
                    <input
                      type="text"
                      maxLength={140}
                      disabled={isPartialEdit}
                      value={draft.title}
                      onChange={(e) => setDraft((prev) => ({ ...prev, title: e.target.value }))}
                      placeholder="Exact track title"
                      className="h-10 w-full rounded-lg border border-white/15 bg-black/35 px-3 text-sm text-white placeholder:text-white/35 focus:border-[#d6ff4d] focus:outline-none disabled:cursor-not-allowed disabled:opacity-55"
                    />
                  </label>

                  <label className="block">
                    <span className="mb-1.5 block text-xs font-bold text-[#b5dcc3]">
                      Version / mix (optional)
                    </span>
                    <input
                      type="text"
                      maxLength={60}
                      disabled={isPartialEdit}
                      value={draft.version}
                      onChange={(e) => setDraft((prev) => ({ ...prev, version: e.target.value }))}
                      placeholder="e.g. Radio Edit, Remix, Live"
                      className="h-10 w-full rounded-lg border border-white/15 bg-black/35 px-3 text-sm text-white placeholder:text-white/35 focus:border-[#d6ff4d] focus:outline-none disabled:cursor-not-allowed disabled:opacity-55"
                    />
                  </label>

                  <label className="block">
                    <span className="mb-1.5 block text-xs font-bold text-[#b5dcc3]">
                      Track language
                    </span>
                    <select
                      disabled={isPartialEdit}
                      value={draft.language}
                      onChange={(e) => {
                        const lang = e.target.value;
                        setDraft((prev) => ({
                          ...prev,
                          language: lang,
                          instrumental: lang === 'Instrumental' ? true : prev.instrumental,
                        }));
                      }}
                      className="h-10 w-full rounded-lg border border-white/15 bg-[#042312] px-3 text-sm text-white focus:border-[#d6ff4d] focus:outline-none disabled:cursor-not-allowed disabled:opacity-55"
                    >
                      {LANGUAGES.map((lang) => (
                        <option key={lang} value={lang}>
                          {lang}
                        </option>
                      ))}
                    </select>
                  </label>

                  <div>
                    <span className="mb-1.5 block text-xs font-bold text-[#b5dcc3]">ISRC code</span>
                    <input
                      type="text"
                      maxLength={12}
                      disabled={isPartialEdit || draft.autoAssignIsrc}
                      value={draft.autoAssignIsrc ? '' : draft.isrc}
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, isrc: e.target.value.toUpperCase() }))
                      }
                      placeholder={
                        draft.autoAssignIsrc ? 'Auto-assigned on delivery' : 'e.g. GBABC2700001'
                      }
                      className="font-mono-tabular h-10 w-full rounded-lg border border-white/15 bg-black/35 px-3 text-sm text-white placeholder:text-white/35 focus:border-[#d6ff4d] focus:outline-none disabled:cursor-not-allowed disabled:opacity-55"
                    />
                    {!isPartialEdit && (
                      <label className="mt-1.5 flex cursor-pointer items-center gap-2 text-[11px] text-[#8fc4a2]">
                        <input
                          type="checkbox"
                          checked={draft.autoAssignIsrc}
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              autoAssignIsrc: e.target.checked,
                              isrc: e.target.checked ? '' : prev.isrc,
                            }))
                          }
                          className="h-3.5 w-3.5 accent-[#d6ff4d]"
                        />
                        <span>I don&apos;t have an ISRC — assign one automatically</span>
                      </label>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap gap-6 border-t border-white/10 pt-3 text-xs text-white">
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      disabled={isPartialEdit}
                      checked={draft.explicit}
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, explicit: e.target.checked }))
                      }
                      className="h-4 w-4 accent-[#d6ff4d] disabled:cursor-not-allowed"
                    />
                    <span>Explicit lyrics</span>
                  </label>

                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      disabled={isPartialEdit}
                      checked={draft.instrumental}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          instrumental: e.target.checked,
                        }))
                      }
                      className="h-4 w-4 accent-[#d6ff4d] disabled:cursor-not-allowed"
                    />
                    <span>Instrumental (no lyrics — lyricist not required)</span>
                  </label>
                </div>
              </div>
            )}
          </section>

          {/* Bottom right CTA matching screenshot */}
          <div className="flex items-center justify-end gap-3 pb-8 pt-2">
            <button
              type="button"
              disabled={saving || uploading}
              onClick={handleSave}
              className="h-10 rounded-lg bg-[#d6ff4d] px-6 text-xs font-extrabold text-[#05260e] transition-colors hover:bg-white disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save and go back'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

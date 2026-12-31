import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { addDoc, collection, doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import {
  AlertTriangle,
  CheckCircle2,
  Disc3,
  Lock,
  Plus,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import { db } from '../../firebase';
import { handleFirestoreError, OperationType } from '../../lib/firestoreErrors';
import type { ArtistRelease } from '../../types';
import {
  getMinReleaseDateIso,
  getRecommendedReleaseDateIso,
  validateReleaseCompliance,
} from './compliance';
import type { ArtworkProbeResult } from './compliance';
import {
  GENRES,
  getLockedCLine,
  getLockedPLine,
  isValidHttpsUrl,
  LANGUAGES,
  LOCKED_LABEL,
} from './constants';

interface SubmitReleaseFormProps {
  userId: string;
  defaultArtistName: string;
  editingRelease: ArtistRelease | null;
  onCancelEdit: () => void;
  onSubmitted: () => void;
}

export default function SubmitReleaseForm({
  userId,
  defaultArtistName,
  editingRelease,
  onCancelEdit,
  onSubmitted,
}: SubmitReleaseFormProps) {
  const [artistName, setArtistName] = useState(defaultArtistName);
  const [title, setTitle] = useState('');
  const [releaseType, setReleaseType] = useState<'Single' | 'EP' | 'Album'>('Single');
  const [genre, setGenre] = useState(GENRES[0]);
  const [language, setLanguage] = useState(LANGUAGES[0]);
  const [releaseDate, setReleaseDate] = useState(getRecommendedReleaseDateIso);
  const [explicit, setExplicit] = useState(false);
  const [audioUrl, setAudioUrl] = useState('');
  const [artworkUrl, setArtworkUrl] = useState('');
  const [songwriterCredits, setSongwriterCredits] = useState('');
  const [trackTitles, setTrackTitles] = useState<string[]>(['']);
  const [artworkProbe, setArtworkProbe] = useState<ArtworkProbeResult>({ status: 'idle' });

  const [rightsOwnedConfirmed, setRightsOwnedConfirmed] = useState(false);
  const [artworkRulesConfirmed, setArtworkRulesConfirmed] = useState(false);
  const [audioRulesConfirmed, setAudioRulesConfirmed] = useState(false);
  const [copyrightLockedConfirmed, setCopyrightLockedConfirmed] = useState(false);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const lockedPLine = getLockedPLine(releaseDate);
  const lockedCLine = getLockedCLine(releaseDate);
  const minReleaseDate = getMinReleaseDateIso();

  useEffect(() => {
    if (editingRelease) {
      setArtistName(editingRelease.artistName);
      setTitle(editingRelease.title);
      setReleaseType(editingRelease.releaseType);
      setGenre(editingRelease.genre);
      setLanguage(editingRelease.language || LANGUAGES[0]);
      setReleaseDate(editingRelease.releaseDate);
      setExplicit(editingRelease.explicit);
      setAudioUrl(editingRelease.audioUrl);
      setArtworkUrl(editingRelease.artworkUrl);
      setSongwriterCredits(editingRelease.songwriterCredits || '');
      setTrackTitles(editingRelease.trackTitles.length > 0 ? editingRelease.trackTitles : ['']);
      setRightsOwnedConfirmed(false);
      setArtworkRulesConfirmed(false);
      setAudioRulesConfirmed(false);
      setCopyrightLockedConfirmed(false);
    } else {
      setArtistName(defaultArtistName);
    }
  }, [editingRelease, defaultArtistName]);

  // Real client-side cover art resolution & square check
  useEffect(() => {
    const trimmed = artworkUrl.trim();
    if (!isValidHttpsUrl(trimmed)) {
      setArtworkProbe({ status: 'idle' });
      return;
    }

    let cancelled = false;
    setArtworkProbe({ status: 'loading' });
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    img.onload = () => {
      if (cancelled) return;
      setArtworkProbe({
        status: 'loaded',
        width: img.naturalWidth,
        height: img.naturalHeight,
      });
    };
    img.onerror = () => {
      if (cancelled) return;
      setArtworkProbe({ status: 'blocked' });
    };
    img.src = trimmed;

    return () => {
      cancelled = true;
    };
  }, [artworkUrl]);

  const effectiveTracks = useMemo(() => {
    const clean = trackTitles.map((t) => t.trim().slice(0, 140));
    if (clean.length === 1 && !clean[0] && title.trim()) return [title.trim()];
    return clean;
  }, [trackTitles, title]);

  const compliance = useMemo(
    () =>
      validateReleaseCompliance({
        title,
        artistName,
        releaseType,
        releaseDate,
        language,
        songwriterCredits,
        audioUrl,
        artworkUrl,
        artworkProbe,
        trackTitles: effectiveTracks,
        rightsOwnedConfirmed,
        artworkRulesConfirmed,
        audioRulesConfirmed,
        copyrightLockedConfirmed,
      }),
    [
      title,
      artistName,
      releaseType,
      releaseDate,
      language,
      songwriterCredits,
      audioUrl,
      artworkUrl,
      artworkProbe,
      effectiveTracks,
      rightsOwnedConfirmed,
      artworkRulesConfirmed,
      audioRulesConfirmed,
      copyrightLockedConfirmed,
    ],
  );

  const updateTrack = (index: number, value: string) => {
    setTrackTitles((prev) => prev.map((t, i) => (i === index ? value : t)));
  };

  const addTrack = () => {
    const maxTracks = releaseType === 'Single' ? 3 : releaseType === 'EP' ? 6 : 20;
    setTrackTitles((prev) => (prev.length < maxTracks ? [...prev, ''] : prev));
  };

  const removeTrack = (index: number) => {
    setTrackTitles((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== index) : prev));
  };

  const handleReleaseTypeChange = (nextType: 'Single' | 'EP' | 'Album') => {
    setReleaseType(nextType);
    if (nextType === 'Single' && trackTitles.length > 3) {
      setTrackTitles((prev) => prev.slice(0, 3));
    } else if (nextType === 'EP' && trackTitles.length > 6) {
      setTrackTitles((prev) => prev.slice(0, 6));
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');

    if (!compliance.canSubmit) {
      setError(compliance.errors[0] || 'Resolve the SpaceMedia compliance checks before submitting.');
      return;
    }

    const cleanArtist = artistName.trim().slice(0, 100);
    const cleanTitle = title.trim().slice(0, 140);
    const cleanLanguage = language.trim().slice(0, 40) || 'English';
    const cleanWriters = songwriterCredits.trim().slice(0, 300);
    const cleanAudio = audioUrl.trim().slice(0, 500);
    const cleanArt = artworkUrl.trim().slice(0, 500);
    const finalTracks = effectiveTracks.filter(Boolean).slice(0, 20);
    const pLine = getLockedPLine(releaseDate);
    const cLine = getLockedCLine(releaseDate);

    setSaving(true);
    try {
      if (editingRelease) {
        const path = `releases/${editingRelease.id}`;
        try {
          await updateDoc(doc(db, 'releases', editingRelease.id), {
            artistName: cleanArtist,
            title: cleanTitle,
            releaseType,
            genre,
            language: cleanLanguage,
            releaseDate,
            explicit,
            audioUrl: cleanAudio,
            artworkUrl: cleanArt,
            copyrightLine: cLine,
            pLine,
            cLine,
            songwriterCredits: cleanWriters,
            complianceAccepted: true,
            trackTitles: finalTracks,
            status: 'pending_push',
            workerNote: editingRelease.workerNote,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, path);
        }
      } else {
        try {
          await addDoc(collection(db, 'releases'), {
            ownerId: userId,
            artistName: cleanArtist,
            title: cleanTitle,
            releaseType,
            genre,
            language: cleanLanguage,
            releaseDate,
            explicit,
            label: LOCKED_LABEL,
            audioUrl: cleanAudio,
            artworkUrl: cleanArt,
            copyrightLine: cLine,
            pLine,
            cLine,
            songwriterCredits: cleanWriters,
            complianceAccepted: true,
            trackTitles: finalTracks,
            status: 'pending_push',
            upc: '',
            isrc: '',
            spotifyUrl: '',
            appleMusicUrl: '',
            streams: 0,
            earningsGbp: 0,
            workerNote: '',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, 'releases');
        }
      }

      setTitle('');
      setAudioUrl('');
      setArtworkUrl('');
      setSongwriterCredits('');
      setTrackTitles(['']);
      setRightsOwnedConfirmed(false);
      setArtworkRulesConfirmed(false);
      setAudioRulesConfirmed(false);
      setCopyrightLockedConfirmed(false);
      onCancelEdit();
      onSubmitted();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message.includes('permission') || err.message.includes('PERMISSION_DENIED')
            ? 'Submission blocked by compliance or verification rules. Confirm your email is verified and all fields match SpaceMedia requirements.'
            : 'Could not save release. Double-check your metadata and links and try again.'
          : 'Could not save release.',
      );
    } finally {
      setSaving(false);
    }
  };

  const maxTracks = releaseType === 'Single' ? 3 : releaseType === 'EP' ? 6 : 20;

  return (
    <form onSubmit={handleSubmit} className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
      <div className="space-y-6">
        <div className="rounded-2xl border border-white/15 bg-[#021c0d]/80 p-6 md:p-7">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/12 pb-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.2em] text-[#d6ff4d]">
                CMS Release Builder
              </p>
              <h2 className="mt-1 text-2xl font-extrabold text-white">
                {editingRelease ? `Edit & Re-Queue "${editingRelease.title}"` : 'New Distribution Release'}
              </h2>
            </div>
            {editingRelease && (
              <button
                type="button"
                onClick={onCancelEdit}
                className="min-h-[38px] rounded-lg border border-white/20 px-3.5 py-1.5 text-xs font-bold text-white hover:border-[#d6ff4d] hover:text-[#d6ff4d]"
              >
                Cancel Edit
              </button>
            )}
          </div>

          {error && (
            <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-rose-400/40 bg-rose-500/15 px-4 py-3 text-sm text-rose-200">
              <XCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {/* Section 1: Metadata */}
          <div className="mt-6">
            <h3 className="mb-4 text-xs font-bold uppercase tracking-[0.16em] text-[#8fc4a2]">
              1. Release Metadata
            </h3>
            <div className="grid gap-4 md:grid-cols-2">
              <label className="block">
                <span className="mb-1.5 block text-xs font-bold text-[#b5dcc3]">
                  Release Title *
                </span>
                <input
                  type="text"
                  required
                  maxLength={140}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Midnight Signals"
                  className="w-full rounded-lg border border-white/15 bg-black/30 px-3.5 py-2.5 text-sm text-white placeholder:text-white/35 focus:border-[#d6ff4d] focus:outline-none"
                />
              </label>

              <label className="block">
                <span className="mb-1.5 block text-xs font-bold text-[#b5dcc3]">
                  Primary Artist *
                </span>
                <input
                  type="text"
                  required
                  maxLength={100}
                  value={artistName}
                  onChange={(e) => setArtistName(e.target.value)}
                  placeholder="Artist or band name"
                  className="w-full rounded-lg border border-white/15 bg-black/30 px-3.5 py-2.5 text-sm text-white placeholder:text-white/35 focus:border-[#d6ff4d] focus:outline-none"
                />
              </label>

              <label className="block">
                <span className="mb-1.5 block text-xs font-bold text-[#b5dcc3]">
                  Release Type *
                </span>
                <select
                  value={releaseType}
                  onChange={(e) =>
                    handleReleaseTypeChange(e.target.value as 'Single' | 'EP' | 'Album')
                  }
                  className="w-full rounded-lg border border-white/15 bg-[#042312] px-3.5 py-2.5 text-sm text-white focus:border-[#d6ff4d] focus:outline-none"
                >
                  <option value="Single">Single (1–3 tracks)</option>
                  <option value="EP">EP (2–6 tracks)</option>
                  <option value="Album">Album (7–20 tracks)</option>
                </select>
              </label>

              <label className="block">
                <span className="mb-1.5 block text-xs font-bold text-[#b5dcc3]">
                  Primary Genre *
                </span>
                <select
                  value={genre}
                  onChange={(e) => setGenre(e.target.value)}
                  className="w-full rounded-lg border border-white/15 bg-[#042312] px-3.5 py-2.5 text-sm text-white focus:border-[#d6ff4d] focus:outline-none"
                >
                  {GENRES.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="mb-1.5 block text-xs font-bold text-[#b5dcc3]">Language *</span>
                <select
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                  className="w-full rounded-lg border border-white/15 bg-[#042312] px-3.5 py-2.5 text-sm text-white focus:border-[#d6ff4d] focus:outline-none"
                >
                  {LANGUAGES.map((lang) => (
                    <option key={lang} value={lang}>
                      {lang}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="mb-1.5 block text-xs font-bold text-[#b5dcc3]">
                  Target Release Date * (min. {minReleaseDate})
                </span>
                <input
                  type="date"
                  required
                  min={minReleaseDate}
                  value={releaseDate}
                  onChange={(e) => setReleaseDate(e.target.value)}
                  className="font-mono-tabular w-full rounded-lg border border-white/15 bg-black/30 px-3.5 py-2.5 text-sm text-white focus:border-[#d6ff4d] focus:outline-none"
                />
              </label>
            </div>
          </div>

          {/* Section 2: Tracklist */}
          <div className="mt-7 border-t border-white/12 pt-6">
            <div className="mb-4 flex items-center justify-between gap-4">
              <h3 className="text-xs font-bold uppercase tracking-[0.16em] text-[#8fc4a2]">
                2. Tracklist ({trackTitles.length}/{maxTracks})
              </h3>
              <button
                type="button"
                onClick={addTrack}
                disabled={trackTitles.length >= maxTracks}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-white/15 bg-black/25 px-3 py-1 text-xs font-bold text-white hover:border-[#d6ff4d] hover:text-[#d6ff4d] disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Add Track</span>
              </button>
            </div>
            <div className="space-y-2.5">
              {trackTitles.map((track, idx) => (
                <div key={idx} className="flex items-center gap-2.5">
                  <span className="font-mono-tabular w-7 shrink-0 text-xs text-[#8fc4a2]">
                    {String(idx + 1).padStart(2, '0')}.
                  </span>
                  <input
                    type="text"
                    maxLength={140}
                    value={track}
                    onChange={(e) => updateTrack(idx, e.target.value)}
                    placeholder={idx === 0 ? title || 'Track 1 title' : `Track ${idx + 1} title`}
                    className="w-full rounded-lg border border-white/15 bg-black/30 px-3.5 py-2 text-sm text-white placeholder:text-white/35 focus:border-[#d6ff4d] focus:outline-none"
                  />
                  {trackTitles.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeTrack(idx)}
                      aria-label={`Remove track ${idx + 1}`}
                      className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-white/15 text-[#b5dcc3] hover:border-rose-400 hover:text-rose-300"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  )}
                </div>
              ))}
            </div>
            <label className="mt-4 inline-flex cursor-pointer items-center gap-2.5 text-sm text-white">
              <input
                type="checkbox"
                checked={explicit}
                onChange={(e) => setExplicit(e.target.checked)}
                className="h-4 w-4 accent-[#d6ff4d]"
              />
              <span>Contains explicit lyrics / Parental Advisory</span>
            </label>
          </div>

          {/* Section 3: Audio & Cover Artwork */}
          <div className="mt-7 border-t border-white/12 pt-6">
            <h3 className="mb-4 text-xs font-bold uppercase tracking-[0.16em] text-[#8fc4a2]">
              3. Masters &amp; Artwork (SpaceMedia Spec)
            </h3>
            <div className="space-y-4">
              <label className="block">
                <span className="mb-1.5 block text-xs font-bold text-[#b5dcc3]">
                  Master Audio URL — Stereo WAV/FLAC (44.1kHz+, 16/24-bit, ≤250MB, ≥60s) *
                </span>
                <input
                  type="url"
                  required
                  maxLength={500}
                  value={audioUrl}
                  onChange={(e) => setAudioUrl(e.target.value)}
                  placeholder="https://.../master.wav"
                  className="w-full rounded-lg border border-white/15 bg-black/30 px-3.5 py-2.5 text-sm text-white placeholder:text-white/35 focus:border-[#d6ff4d] focus:outline-none"
                />
                <span className="mt-1 block text-xs text-[#8fc4a2]">
                  MP3/M4A/AAC/OGG files are automatically rejected by SpaceMedia compliance rules.
                </span>
              </label>

              <label className="block">
                <span className="mb-1.5 block text-xs font-bold text-[#b5dcc3]">
                  Cover Artwork URL — Square 3000×3000px RGB JPG/PNG *
                </span>
                <input
                  type="url"
                  required
                  maxLength={500}
                  value={artworkUrl}
                  onChange={(e) => setArtworkUrl(e.target.value)}
                  placeholder="https://.../cover-3000.jpg"
                  className="w-full rounded-lg border border-white/15 bg-black/30 px-3.5 py-2.5 text-sm text-white placeholder:text-white/35 focus:border-[#d6ff4d] focus:outline-none"
                />
                <span className="mt-1 block text-xs text-[#8fc4a2]">
                  No URLs, @handles, streaming store logos, promo text, or WEBP/GIF/SVG files.
                </span>
              </label>
            </div>
          </div>

          {/* Section 4: Locked Rights & Copyrights */}
          <div className="mt-7 border-t border-white/12 pt-6">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <h3 className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.16em] text-[#d6ff4d]">
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                <span>4. Locked Rights &amp; Copyright Lines</span>
              </h3>
              <span className="text-xs font-semibold text-[#8fc4a2]">Enforced by database rules</span>
            </div>

            <div className="grid gap-4 rounded-xl border border-[#d6ff4d]/25 bg-black/30 p-4 md:grid-cols-3">
              <div>
                <span className="mb-1 flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-[#8fc4a2]">
                  <Lock className="h-3 w-3 text-[#d6ff4d]" aria-hidden="true" />
                  <span>Label / Imprint</span>
                </span>
                <input
                  type="text"
                  value={LOCKED_LABEL}
                  readOnly
                  disabled
                  aria-label="Locked label name"
                  className="w-full cursor-not-allowed rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-sm font-bold text-white/90"
                />
              </div>

              <div>
                <span className="mb-1 flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-[#8fc4a2]">
                  <Lock className="h-3 w-3 text-[#d6ff4d]" aria-hidden="true" />
                  <span>℗ P-Line (Master)</span>
                </span>
                <input
                  type="text"
                  value={lockedPLine}
                  readOnly
                  disabled
                  aria-label="Locked P-line copyright"
                  className="font-mono-tabular w-full cursor-not-allowed rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-sm font-bold text-white/90"
                />
              </div>

              <div>
                <span className="mb-1 flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-[#8fc4a2]">
                  <Lock className="h-3 w-3 text-[#d6ff4d]" aria-hidden="true" />
                  <span>© C-Line (Package)</span>
                </span>
                <input
                  type="text"
                  value={lockedCLine}
                  readOnly
                  disabled
                  aria-label="Locked C-line copyright"
                  className="font-mono-tabular w-full cursor-not-allowed rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-sm font-bold text-white/90"
                />
              </div>
            </div>

            <label className="mt-4 block">
              <span className="mb-1.5 block text-xs font-bold text-[#b5dcc3]">
                Songwriter / Composition Credits (Legal Full Names) *
              </span>
              <input
                type="text"
                required
                maxLength={300}
                value={songwriterCredits}
                onChange={(e) => setSongwriterCredits(e.target.value)}
                placeholder="e.g. Jordan Smith, Alex Brown"
                className="w-full rounded-lg border border-white/15 bg-black/30 px-3.5 py-2.5 text-sm text-white placeholder:text-white/35 focus:border-[#d6ff4d] focus:outline-none"
              />
              <span className="mt-1 block text-xs text-[#8fc4a2]">
                Required by SpaceMedia for publishing &amp; composition rights reporting.
              </span>
            </label>
          </div>

          {/* Section 5: SpaceMedia Compliance Warranty */}
          <div className="mt-7 border-t border-white/12 pt-6">
            <h3 className="mb-4 inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.16em] text-[#8fc4a2]">
              <ShieldCheck className="h-3.5 w-3.5 text-[#d6ff4d]" aria-hidden="true" />
              <span>5. SpaceMedia Compliance Declaration</span>
            </h3>
            <div className="space-y-3 text-xs leading-relaxed text-[#b5dcc3]">
              <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-white/10 bg-black/20 p-3">
                <input
                  type="checkbox"
                  checked={rightsOwnedConfirmed}
                  onChange={(e) => setRightsOwnedConfirmed(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[#d6ff4d]"
                />
                <span>
                  I confirm I own or hold valid written licenses for all recordings, beats, samples,
                  lyrics, and cover artwork, and can supply split sheets or licenses if audited.
                </span>
              </label>
              <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-white/10 bg-black/20 p-3">
                <input
                  type="checkbox"
                  checked={artworkRulesConfirmed}
                  onChange={(e) => setArtworkRulesConfirmed(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[#d6ff4d]"
                />
                <span>
                  My cover art is a 3000×3000px RGB JPG/PNG with no URLs, @handles, store logos,
                  pricing/promo terms, format labels (&quot;Single/EP/Album&quot;), or blurry upscaling.
                </span>
              </label>
              <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-white/10 bg-black/20 p-3">
                <input
                  type="checkbox"
                  checked={audioRulesConfirmed}
                  onChange={(e) => setAudioRulesConfirmed(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[#d6ff4d]"
                />
                <span>
                  My audio master is lossless stereo WAV/FLAC (44.1kHz+, 16/24-bit, ≥60s, ≤250MB)
                  free of unintended distortion, clicks, or silence errors.
                </span>
              </label>
              <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-white/10 bg-black/20 p-3">
                <input
                  type="checkbox"
                  checked={copyrightLockedConfirmed}
                  onChange={(e) => setCopyrightLockedConfirmed(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[#d6ff4d]"
                />
                <span>
                  I accept that this release will be distributed strictly under{' '}
                  <strong className="text-white">{LOCKED_LABEL}</strong> with locked lines{' '}
                  <strong className="font-mono-tabular text-white">{lockedPLine}</strong> and{' '}
                  <strong className="font-mono-tabular text-white">{lockedCLine}</strong>.
                </span>
              </label>
            </div>
          </div>

          <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-white/12 pt-5">
            <p className="text-xs text-[#8fc4a2]">
              {compliance.canSubmit
                ? 'All required SpaceMedia checks passed — ready to queue.'
                : `${compliance.errors.length} required check(s) remaining before submission.`}
            </p>
            <button
              type="submit"
              disabled={saving || !compliance.canSubmit}
              className="inline-flex min-h-[44px] shrink-0 items-center gap-2 whitespace-nowrap rounded-lg bg-[#d6ff4d] px-6 py-2.5 text-sm font-extrabold text-[#05260e] transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-45"
            >
              {saving
                ? 'Submitting...'
                : editingRelease
                  ? 'Save & Re-Queue Release'
                  : 'Submit to Distribution Queue'}
            </button>
          </div>
        </div>
      </div>

      {/* Right Sticky CMS Preview & Live Compliance Scorecard */}
      <aside className="space-y-5 xl:sticky xl:top-20 xl:self-start">
        <div className="rounded-2xl border border-white/15 bg-[#021c0d]/85 p-5">
          <p className="mb-3 text-xs font-bold uppercase tracking-[0.16em] text-[#8fc4a2]">
            Store Listing Preview
          </p>
          <div className="relative aspect-square w-full overflow-hidden rounded-xl border border-white/12 bg-black/40">
            {isValidHttpsUrl(artworkUrl.trim()) ? (
              <img
                src={artworkUrl.trim()}
                alt="Cover artwork preview"
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-2 text-[#8fc4a2]">
                <Disc3 className="h-10 w-10 opacity-50" aria-hidden="true" />
                <span className="text-xs">3000×3000px Artwork Preview</span>
              </div>
            )}
          </div>
          <div className="mt-4">
            <p className="truncate text-base font-bold text-white">
              {title.trim() || 'Release Title'}
              {explicit ? ' [E]' : ''}
            </p>
            <p className="truncate text-xs text-[#b5dcc3]">
              {artistName.trim() || 'Primary Artist'} · {releaseType} · {genre}
            </p>
            <p className="font-mono-tabular mt-2 border-t border-white/10 pt-2 text-[11px] text-[#8fc4a2]">
              {lockedPLine} · {lockedCLine}
            </p>
          </div>
        </div>

        <div className="rounded-2xl border border-white/15 bg-[#021c0d]/85 p-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#d6ff4d]">
              SpaceMedia Compliance
            </p>
            <span className="font-mono-tabular text-xs font-bold text-white">
              {compliance.passCount}/{compliance.checks.length}
            </span>
          </div>
          <ul className="space-y-2.5">
            {compliance.checks.map((item) => (
              <li
                key={item.id}
                className="flex items-start gap-2.5 border-b border-white/8 pb-2.5 last:border-b-0 last:pb-0"
              >
                {item.status === 'pass' ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#4ade80]" aria-hidden="true" />
                ) : item.status === 'warn' ? (
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
                ) : (
                  <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
                )}
                <div className="min-w-0">
                  <p className="text-xs font-bold text-white">{item.label}</p>
                  <p className="mt-0.5 text-[11px] leading-snug text-[#8fc4a2]">{item.detail}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </aside>
    </form>
  );
}

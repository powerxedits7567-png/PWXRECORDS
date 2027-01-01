import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, DragEvent, FormEvent } from 'react';
import { addDoc, collection, doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Disc3,
  Music,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { db } from '../../firebase';
import { handleFirestoreError, OperationType } from '../../lib/firestoreErrors';
import {
  isValidMediaOrHttpsUrl,
  uploadDirectFile,
  useResolvedMediaUrl,
  useStorageStatus,
} from '../../lib/firestoreMedia';
import type { ArtistRelease, TrackArtist, TrackContributor, TrackDetail } from '../../types';
import PwxLogo from '../PwxLogo';
import {
  getMinReleaseDateIso,
  getRecommendedReleaseDateIso,
  validateReleaseCompliance,
} from './compliance';
import type { ArtworkProbeResult } from './compliance';
import {
  ALL_PLATFORMS,
  createEmptyTrackDetail,
  formatMmSs,
  GENRES,
  getLockedCLine,
  getLockedPLine,
  getTrackCreditGaps,
  hydrateTrackDetails,
  LANGUAGES,
  LOCKED_LABEL,
  makeLocalId,
  SOCIAL_PLATFORMS,
  STREAMING_STORES,
  summarizeContributors,
} from './constants';
import CreditsEditor from './CreditsEditor';
import TrackInfoEditor from './TrackInfoEditor';

interface SubmitReleaseFormProps {
  userId: string;
  defaultArtistName: string;
  editingRelease: ArtistRelease | null;
  isAdminPreview?: boolean;
  onCancelEdit: () => void;
  onSubmitted: () => void;
}

type WizardStep = 1 | 2 | 3 | 4;

const STEPS: Array<{ id: WizardStep; label: string }> = [
  { id: 1, label: 'Details' },
  { id: 2, label: 'Tracks' },
  { id: 3, label: 'Distribution' },
  { id: 4, label: 'Review' },
];

export default function SubmitReleaseForm({
  userId,
  defaultArtistName,
  editingRelease,
  isAdminPreview = false,
  onCancelEdit,
  onSubmitted,
}: SubmitReleaseFormProps) {
  const [step, setStep] = useState<WizardStep>(1);
  const storageStatus = useStorageStatus();
  const [releaseArtists, setReleaseArtists] = useState<TrackArtist[]>(() =>
    defaultArtistName.trim()
      ? [{ id: makeLocalId('art'), name: defaultArtistName.trim(), role: 'Primary Artist' }]
      : [],
  );
  const [releaseContributors, setReleaseContributors] = useState<TrackContributor[]>([]);
  const [artistName, setArtistName] = useState(defaultArtistName);
  const [title, setTitle] = useState('');
  const [isVersion, setIsVersion] = useState(false);
  const [versionName, setVersionName] = useState('');
  const [releaseType, setReleaseType] = useState<'Single' | 'EP' | 'Album'>('Single');
  const [genre, setGenre] = useState(GENRES[0]);
  const [secondaryGenre, setSecondaryGenre] = useState('');
  const [language, setLanguage] = useState(LANGUAGES[0]);
  const [upc, setUpc] = useState('');
  const [autoAssignUpc, setAutoAssignUpc] = useState(true);
  const [releaseDate, setReleaseDate] = useState(getRecommendedReleaseDateIso);
  const [explicit, setExplicit] = useState(false);
  const [youtubeContentId, setYoutubeContentId] = useState(false);
  const [audioUrl, setAudioUrl] = useState('');
  const [artworkUrl, setArtworkUrl] = useState('');
  const [songwriterCredits, setSongwriterCredits] = useState('');
  const [trackTitles, setTrackTitles] = useState<string[]>(['']);
  const [trackDetails, setTrackDetails] = useState<TrackDetail[]>(() => [
    createEmptyTrackDetail({ artistName: defaultArtistName, language: LANGUAGES[0] }),
  ]);
  const [editingTrackIdx, setEditingTrackIdx] = useState<number | null>(null);
  const [selectedPlatforms, setSelectedPlatforms] = useState<string[]>(() => [...ALL_PLATFORMS]);
  const [platformSearch, setPlatformSearch] = useState('');
  const [artworkProbe, setArtworkProbe] = useState<ArtworkProbeResult>({ status: 'idle' });

  // Artwork upload state
  const [artPreviewLocal, setArtPreviewLocal] = useState('');
  const [artStatus, setArtStatus] = useState<{
    message: string;
    tone: 'ok' | 'err' | 'info';
  } | null>(null);
  const [artUploading, setArtUploading] = useState(false);
  const [artProgress, setArtProgress] = useState(0);
  const [showArtUrlFallback, setShowArtUrlFallback] = useState(false);
  const [artDragActive, setArtDragActive] = useState(false);
  const artFileInputRef = useRef<HTMLInputElement | null>(null);

  // Audio upload state
  const [audioPreviewLocal, setAudioPreviewLocal] = useState('');
  const [audioFileName, setAudioFileName] = useState('');
  const [audioStatus, setAudioStatus] = useState<{
    message: string;
    tone: 'ok' | 'err' | 'info';
  } | null>(null);
  const [audioUploading, setAudioUploading] = useState(false);
  const [audioProgress, setAudioProgress] = useState(0);
  const [showAudioUrlFallback, setShowAudioUrlFallback] = useState(false);
  const [audioDragActive, setAudioDragActive] = useState(false);
  const audioFileInputRef = useRef<HTMLInputElement | null>(null);

  const [rightsOwnedConfirmed, setRightsOwnedConfirmed] = useState(false);
  const [artworkRulesConfirmed, setArtworkRulesConfirmed] = useState(false);
  const [audioRulesConfirmed, setAudioRulesConfirmed] = useState(false);
  const [copyrightLockedConfirmed, setCopyrightLockedConfirmed] = useState(false);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const lockedPLine = getLockedPLine(releaseDate);
  const lockedCLine = getLockedCLine(releaseDate);
  const minReleaseDate = getMinReleaseDateIso();

  const fullTitle = useMemo(() => {
    const base = title.trim();
    const ver = versionName.trim();
    if (!base) return '';
    if (isVersion && ver && !base.toLowerCase().includes(ver.toLowerCase())) {
      return `${base} (${ver})`.slice(0, 140);
    }
    return base.slice(0, 140);
  }, [title, isVersion, versionName]);

  useEffect(() => {
    if (editingRelease) {
      const hydrated = hydrateTrackDetails(editingRelease);
      const firstArtists =
        hydrated[0]?.artists && hydrated[0].artists.length > 0
          ? hydrated[0].artists
          : editingRelease.artistName
            ? editingRelease.artistName
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean)
                .map((name) => ({ id: makeLocalId('art'), name, role: 'Primary Artist' as const }))
            : [];
      const firstContribs = hydrated[0]?.contributors || [];
      setReleaseArtists(firstArtists);
      setReleaseContributors(firstContribs);
      setArtistName(editingRelease.artistName);
      setTitle(editingRelease.title);
      setIsVersion(false);
      setVersionName('');
      setReleaseType(editingRelease.releaseType);
      setGenre(editingRelease.genre);
      setSecondaryGenre(editingRelease.secondaryGenre || '');
      setLanguage(editingRelease.language || LANGUAGES[0]);
      setUpc(editingRelease.upc || '');
      setAutoAssignUpc(!editingRelease.upc);
      setReleaseDate(editingRelease.releaseDate);
      setExplicit(editingRelease.explicit);
      setYoutubeContentId(Boolean(editingRelease.youtubeContentId));
      setAudioUrl(editingRelease.audioUrl);
      setArtworkUrl(editingRelease.artworkUrl);
      setSongwriterCredits(editingRelease.songwriterCredits || '');
      setTrackTitles(editingRelease.trackTitles.length > 0 ? editingRelease.trackTitles : ['']);
      setTrackDetails(hydrated);
      setEditingTrackIdx(null);
      setSelectedPlatforms(
        Array.isArray(editingRelease.platforms) && editingRelease.platforms.length > 0
          ? editingRelease.platforms
          : [...ALL_PLATFORMS],
      );
      setRightsOwnedConfirmed(false);
      setArtworkRulesConfirmed(false);
      setAudioRulesConfirmed(false);
      setCopyrightLockedConfirmed(false);
      setStep(1);
    } else {
      setArtistName(defaultArtistName);
      setReleaseArtists((prev) =>
        prev.length > 0
          ? prev
          : defaultArtistName.trim()
            ? [{ id: makeLocalId('art'), name: defaultArtistName.trim(), role: 'Primary Artist' }]
            : [],
      );
    }
  }, [editingRelease, defaultArtistName]);

  useEffect(() => {
    return () => {
      if (artPreviewLocal) URL.revokeObjectURL(artPreviewLocal);
    };
  }, [artPreviewLocal]);

  useEffect(() => {
    return () => {
      if (audioPreviewLocal) URL.revokeObjectURL(audioPreviewLocal);
    };
  }, [audioPreviewLocal]);

  // Live cover art pixel probe from HTTPS URL (uploaded direct files are already validated)
  useEffect(() => {
    const trimmed = artworkUrl.trim();
    if (!trimmed.startsWith('https://')) {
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

  const uploadArtworkFile = (file: File) => {
    if (artPreviewLocal) URL.revokeObjectURL(artPreviewLocal);

    const allowedTypes = ['image/jpeg', 'image/png', 'image/tiff'];
    if (!allowedTypes.includes(file.type)) {
      setArtPreviewLocal('');
      setArtStatus({
        message: 'Invalid format. Please choose a JPEG, PNG, or TIFF file.',
        tone: 'err',
      });
      return;
    }
    const maxArtBytes = storageStatus.maxArtworkMb * 1024 * 1024;
    if (file.size > maxArtBytes) {
      setArtPreviewLocal('');
      setArtStatus({
        message: `File exceeds the ${storageStatus.maxArtworkMb} MB direct upload limit.`,
        tone: 'err',
      });
      return;
    }

    const previewUrl = URL.createObjectURL(file);
    setArtPreviewLocal(previewUrl);
    const img = new Image();
    img.onload = () => {
      const w = img.naturalWidth;
      const h = img.naturalHeight;
      if (w !== h) {
        setArtStatus({
          message: `Detected ${w}×${h} px — artwork must be an exact 1:1 square.`,
          tone: 'err',
        });
        return;
      }
      if (w < 3000 || w > 5000) {
        setArtStatus({
          message: `Detected ${w}×${h} px — artwork must be between 3000×3000 px and 5000×5000 px.`,
          tone: 'err',
        });
        return;
      }

      setArtUploading(true);
      setArtProgress(0);
      setArtStatus({
        message: `Uploading ${w}×${h} px artwork...`,
        tone: 'info',
      });

      if (file.size > maxArtBytes) {
        setArtUploading(false);
        setArtStatus({
          message: `Artwork must be ${storageStatus.maxArtworkMb} MB or smaller for direct upload.`,
          tone: 'err',
        });
        return;
      }

      uploadDirectFile(file, 'artwork', userId, file.type, (pct, part) => {
        setArtProgress(pct);
        setArtStatus({
          message: `Uploading ${w}×${h} px artwork... ${pct}%${part ? ` (${part})` : ''}`,
          tone: 'info',
        });
      })
        .then((mediaRef) => {
          setArtworkUrl(mediaRef);
          setArtworkProbe({ status: 'loaded', width: w, height: h });
          setArtUploading(false);
          setArtProgress(100);
          setArtStatus({
            message: `Uploaded ${w}×${h} px (${(file.size / 1048576).toFixed(1)} MB) directly.`,
            tone: 'ok',
          });
        })
        .catch((err) => {
          setArtUploading(false);
          setArtStatus({
            message: err instanceof Error ? err.message : 'Could not upload cover artwork.',
            tone: 'err',
          });
        });
    };
    img.onerror = () => {
      setArtPreviewLocal('');
      setArtStatus({
        message: 'Could not read image dimensions. Verify this is a valid RGB JPEG, PNG, or TIFF.',
        tone: 'err',
      });
    };
    img.src = previewUrl;
  };

  const uploadAudioFile = (file: File) => {
    if (audioPreviewLocal) URL.revokeObjectURL(audioPreviewLocal);

    const ext = file.name.toLowerCase().split('.').pop() || '';
    const allowedExts = ['wav', 'flac', 'aiff', 'aif', 'alac'];
    if (!allowedExts.includes(ext)) {
      setAudioPreviewLocal('');
      setAudioFileName('');
      setAudioStatus({
        message: 'Lossy files (MP3/M4A/AAC/OGG) are rejected. Choose a lossless WAV, FLAC, AIFF, or ALAC file.',
        tone: 'err',
      });
      return;
    }
    const maxAudioBytes = storageStatus.maxAudioMb * 1024 * 1024;
    if (file.size > maxAudioBytes) {
      setAudioPreviewLocal('');
      setAudioFileName('');
      setAudioStatus({
        message:
          storageStatus.mode === 'r2'
            ? `File exceeds the ${storageStatus.maxAudioMb} MB maximum upload limit.`
            : `File exceeds the ${storageStatus.maxAudioMb} MB free database limit (try FLAC, or connect Cloudflare R2 in Admin for up to 250 MB).`,
        tone: 'err',
      });
      return;
    }

    const previewUrl = URL.createObjectURL(file);
    setAudioPreviewLocal(previewUrl);
    setAudioFileName(file.name);
    setAudioUploading(true);
    setAudioProgress(0);
    setAudioStatus({
      message: `Uploading ${file.name} (${(file.size / 1048576).toFixed(1)} MB)...`,
      tone: 'info',
    });

    const contentType =
      file.type || (ext === 'flac' ? 'audio/flac' : ext === 'aiff' || ext === 'aif' ? 'audio/aiff' : 'audio/wav');

    uploadDirectFile(file, 'audio', userId, contentType, (pct, part) => {
      setAudioProgress(pct);
      setAudioStatus({
        message: `Uploading ${file.name}... ${pct}%${part ? ` (${part})` : ''}`,
        tone: 'info',
      });
    })
      .then((mediaRef) => {
        setAudioUrl(mediaRef);
        setTrackDetails((prev) =>
          prev.map((t, i) =>
            i === 0 ? { ...t, audioUrl: mediaRef, audioFileName: file.name } : t,
          ),
        );
        setAudioUploading(false);
        setAudioProgress(100);
        setAudioStatus({
          message: `Uploaded ${file.name} (${(file.size / 1048576).toFixed(1)} MB) directly.`,
          tone: 'ok',
        });
      })
      .catch((err) => {
        setAudioUploading(false);
        setAudioStatus({
          message: err instanceof Error ? err.message : 'Could not upload audio file.',
          tone: 'err',
        });
      });
  };

  const handleArtPick = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) uploadArtworkFile(file);
  };

  const handleArtDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setArtDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) uploadArtworkFile(file);
  };

  const handleAudioPick = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) uploadAudioFile(file);
  };

  const handleAudioDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setAudioDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) uploadAudioFile(file);
  };

  const effectiveTracks = useMemo(() => {
    const clean = trackTitles.map((t) => t.trim().slice(0, 140));
    if (clean.length === 1 && !clean[0] && fullTitle) return [fullTitle];
    return clean;
  }, [trackTitles, fullTitle]);

  const compliance = useMemo(
    () =>
      validateReleaseCompliance({
        title: fullTitle,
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
      fullTitle,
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

  const togglePlatform = (name: string) => {
    setSelectedPlatforms((prev) =>
      prev.includes(name) ? prev.filter((p) => p !== name) : [...prev, name],
    );
  };

  const filteredStreaming = useMemo(() => {
    const q = platformSearch.trim().toLowerCase();
    return q ? STREAMING_STORES.filter((s) => s.toLowerCase().includes(q)) : STREAMING_STORES;
  }, [platformSearch]);

  const filteredSocial = useMemo(() => {
    const q = platformSearch.trim().toLowerCase();
    return q ? SOCIAL_PLATFORMS.filter((s) => s.toLowerCase().includes(q)) : SOCIAL_PLATFORMS;
  }, [platformSearch]);

  const excludedPlatforms = useMemo(
    () => ALL_PLATFORMS.filter((p) => !selectedPlatforms.includes(p)),
    [selectedPlatforms],
  );

  const updateTrack = (index: number, value: string) => {
    setTrackTitles((prev) => prev.map((t, i) => (i === index ? value : t)));
    setTrackDetails((prev) =>
      prev.map((d, i) => (i === index ? { ...d, title: value } : d)),
    );
  };

  const addTrack = () => {
    const maxTracks = releaseType === 'Single' ? 3 : releaseType === 'EP' ? 6 : 20;
    setTrackTitles((prev) => (prev.length < maxTracks ? [...prev, ''] : prev));
    setTrackDetails((prev) =>
      prev.length < maxTracks
        ? [
            ...prev,
            {
              ...createEmptyTrackDetail({
                language,
                explicit,
              }),
              artists: releaseArtists.map((a) => ({ ...a })),
              contributors: releaseContributors.map((c) => ({ ...c, roles: [...c.roles] })),
            },
          ]
        : prev,
    );
  };

  const removeTrack = (index: number) => {
    setTrackTitles((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== index) : prev));
    setTrackDetails((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== index) : prev));
  };

  const openTrackEditor = (index: number) => {
    setTrackDetails((prev) => {
      const next = [...prev];
      while (next.length < trackTitles.length) {
        next.push({
          ...createEmptyTrackDetail({
            title: trackTitles[next.length] || '',
            language,
            audioUrl: next.length === 0 ? audioUrl : '',
            explicit,
          }),
          artists: releaseArtists.map((a) => ({ ...a })),
          contributors: releaseContributors.map((c) => ({ ...c, roles: [...c.roles] })),
        });
      }
      const existing = next[index];
      next[index] = {
        ...existing,
        title: existing.title || trackTitles[index] || (index === 0 ? fullTitle : ''),
        audioUrl: existing.audioUrl || (index === 0 ? audioUrl : ''),
        artists:
          existing.artists.length > 0
            ? existing.artists
            : releaseArtists.map((a) => ({ ...a })),
        contributors:
          existing.contributors.length > 0
            ? existing.contributors
            : releaseContributors.map((c) => ({ ...c, roles: [...c.roles] })),
      };
      return next;
    });
    setEditingTrackIdx(index);
  };

  const syncReleaseArtists = (nextArtists: TrackArtist[]) => {
    setReleaseArtists(nextArtists);
    const primaryNames = nextArtists
      .filter((a) => a.name.trim() && a.role === 'Primary Artist')
      .map((a) => a.name.trim());
    const fallbackNames = nextArtists.map((a) => a.name.trim()).filter(Boolean);
    const display = (primaryNames.length > 0 ? primaryNames : fallbackNames)
      .join(', ')
      .slice(0, 100);
    setArtistName(display);
    setTrackDetails((prev) =>
      prev.map((d) => ({ ...d, artists: nextArtists.map((a) => ({ ...a })) })),
    );
  };

  const syncReleaseContributors = (nextContribs: TrackContributor[]) => {
    setReleaseContributors(nextContribs);
    const summary = nextContribs
      .map((c) => c.name.trim())
      .filter(Boolean)
      .join(', ')
      .slice(0, 300);
    setSongwriterCredits(summary);
    setTrackDetails((prev) =>
      prev.map((d) => ({
        ...d,
        contributors: nextContribs.map((c) => ({ ...c, roles: [...c.roles] })),
      })),
    );
  };

  const handleSaveTrackDetail = (updated: TrackDetail) => {
    if (editingTrackIdx === null) return;
    const idx = editingTrackIdx;
    setTrackDetails((prev) => {
      const next = prev.map((d, i) => (i === idx ? updated : d));
      const summary = summarizeContributors(next);
      if (summary) setSongwriterCredits(summary);
      return next;
    });
    setTrackTitles((prev) => prev.map((t, i) => (i === idx ? updated.title : t)));
    if (idx === 0) {
      setReleaseArtists(updated.artists.map((a) => ({ ...a })));
      const primaryNames = updated.artists
        .filter((a) => a.name.trim() && a.role === 'Primary Artist')
        .map((a) => a.name.trim());
      if (primaryNames.length > 0) setArtistName(primaryNames.join(', ').slice(0, 100));
      setReleaseContributors(updated.contributors.map((c) => ({ ...c, roles: [...c.roles] })));
      if (updated.audioUrl) {
        setAudioUrl(updated.audioUrl);
        if (updated.audioFileName) setAudioFileName(updated.audioFileName);
      }
    }
    setEditingTrackIdx(null);
  };

  const handleReleaseTypeChange = (nextType: 'Single' | 'EP' | 'Album') => {
    setReleaseType(nextType);
    if (nextType === 'Single' && trackTitles.length > 3) {
      setTrackTitles((prev) => prev.slice(0, 3));
      setTrackDetails((prev) => prev.slice(0, 3));
    } else if (nextType === 'EP' && trackTitles.length > 6) {
      setTrackTitles((prev) => prev.slice(0, 6));
      setTrackDetails((prev) => prev.slice(0, 6));
    }
  };

  const goNext = () => {
    setError('');
    if (isAdminPreview) {
      setStep((s) => (s < 4 ? ((s + 1) as WizardStep) : s));
      return;
    }

    if (step === 1) {
      const hasPrimary = releaseArtists.some((a) => a.name.trim() && a.role === 'Primary Artist');
      if (!fullTitle || !hasPrimary) {
        setError('Please enter your release title and add at least one Primary Artist.');
        return;
      }
      if (artUploading) {
        setError('Please wait for your cover artwork upload to finish.');
        return;
      }
      if (!isValidMediaOrHttpsUrl(artworkUrl.trim())) {
        setError('Please upload your cover artwork before continuing.');
        return;
      }
      setStep(2);
      return;
    }
    if (step === 2) {
      if (audioUploading) {
        setError('Please wait for your audio master upload to finish.');
        return;
      }
      if (!isValidMediaOrHttpsUrl(audioUrl.trim())) {
        setError('Please upload your lossless audio master before continuing.');
        return;
      }
      if (releaseContributors.length === 0 && songwriterCredits.trim().length < 2) {
        setError('Add at least one contributor in Credits (Composer, Producer, and Lyricist if lyrics are included).');
        return;
      }
      setStep(3);
      return;
    }
    if (step === 3) {
      if (selectedPlatforms.length === 0) {
        setError('Select at least one streaming or social platform for distribution.');
        return;
      }
      setStep(4);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');

    if (step < 4) {
      goNext();
      return;
    }

    if (selectedPlatforms.length === 0) {
      setError('Select at least one platform in Step 3 before submitting.');
      return;
    }

    if (!compliance.canSubmit) {
      setError(compliance.errors[0] || 'Resolve the remaining checks before submitting.');
      return;
    }

    const cleanArtist = artistName.trim().slice(0, 100);
    const cleanTitle = fullTitle.trim().slice(0, 140);
    const cleanLanguage = language.trim().slice(0, 40) || 'English';
    const cleanSecondaryGenre = secondaryGenre.trim().slice(0, 60);
    const cleanUpc = autoAssignUpc ? '' : upc.trim().replace(/\D/g, '').slice(0, 13);
    const cleanWriters = (songwriterCredits.trim() || summarizeContributors(trackDetails)).slice(0, 300);
    const cleanAudio = audioUrl.trim().slice(0, 1000);
    const cleanArt = artworkUrl.trim().slice(0, 1000);
    const finalTracks = effectiveTracks.filter(Boolean).slice(0, 20);
    const finalPlatforms = selectedPlatforms.slice(0, 60);
    const finalTrackDetails = finalTracks.map((tTitle, idx) => {
      const existing = trackDetails[idx];
      if (!existing) {
        return createEmptyTrackDetail({
          title: tTitle,
          artistName: cleanArtist,
          language: cleanLanguage,
          audioUrl: idx === 0 ? cleanAudio : '',
          explicit,
          songwriterCredits: cleanWriters,
        });
      }
      return {
        ...existing,
        title: (existing.title || tTitle).trim().slice(0, 140),
        version: (existing.version || '').trim().slice(0, 60),
        audioUrl: (existing.audioUrl || (idx === 0 ? cleanAudio : '')).trim().slice(0, 1000),
        audioFileName: (existing.audioFileName || '').slice(0, 120),
        language: (existing.language || cleanLanguage).slice(0, 40),
        isrc: existing.autoAssignIsrc ? '' : (existing.isrc || '').trim().toUpperCase().slice(0, 12),
        autoAssignIsrc: Boolean(existing.autoAssignIsrc),
        explicit: Boolean(existing.explicit),
        instrumental: Boolean(existing.instrumental),
        tiktokStartEnabled: Boolean(existing.tiktokStartEnabled),
        tiktokStartSeconds: Math.max(0, Math.floor(Number(existing.tiktokStartSeconds) || 0)),
        artists: existing.artists.slice(0, 20),
        contributors: existing.contributors.slice(0, 30),
      };
    });
    const pLine = getLockedPLine(releaseDate);
    const cLine = getLockedCLine(releaseDate);

    if (cleanUpc && cleanUpc.length !== 12 && cleanUpc.length !== 13) {
      setError('Custom UPC must be 12 or 13 digits, or check "Auto-assign a UPC".');
      return;
    }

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
            secondaryGenre: cleanSecondaryGenre,
            language: cleanLanguage,
            releaseDate,
            explicit,
            youtubeContentId,
            label: LOCKED_LABEL,
            audioUrl: cleanAudio,
            artworkUrl: cleanArt,
            copyrightLine: cLine,
            pLine,
            cLine,
            songwriterCredits: cleanWriters,
            complianceAccepted: true,
            trackTitles: finalTracks,
            trackDetails: finalTrackDetails,
            platforms: finalPlatforms,
            status: 'pending_review',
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
            secondaryGenre: cleanSecondaryGenre,
            language: cleanLanguage,
            releaseDate,
            explicit,
            youtubeContentId,
            label: LOCKED_LABEL,
            audioUrl: cleanAudio,
            artworkUrl: cleanArt,
            copyrightLine: cLine,
            pLine,
            cLine,
            songwriterCredits: cleanWriters,
            complianceAccepted: true,
            trackTitles: finalTracks,
            trackDetails: finalTrackDetails,
            platforms: finalPlatforms,
            status: 'pending_review',
            upc: cleanUpc,
            isrc: finalTrackDetails[0]?.isrc || '',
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

      onCancelEdit();
      onSubmitted();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message.includes('permission') || err.message.includes('PERMISSION_DENIED')
            ? 'Submission blocked by verification or compliance rules. Confirm your email is verified and all fields meet release guidelines.'
            : 'Could not save release. Double-check your metadata and files and try again.'
          : 'Could not save release.',
      );
    } finally {
      setSaving(false);
    }
  };

  const resolvedArtUrl = useResolvedMediaUrl(artworkUrl);
  const resolvedAudioUrl = useResolvedMediaUrl(audioUrl);
  const maxTracks = releaseType === 'Single' ? 3 : releaseType === 'EP' ? 6 : 20;
  const activeArtPreview = artPreviewLocal || resolvedArtUrl;
  const activeAudioPreview = audioPreviewLocal || resolvedAudioUrl;

  return (
    <form
      onSubmit={handleSubmit}
      noValidate={isAdminPreview}
      className="fixed inset-0 z-50 flex flex-col bg-[#054a25] bg-[radial-gradient(ellipse_90%_680px_at_50%_0%,rgba(31,179,90,0.55)_0%,transparent_70%),radial-gradient(ellipse_65%_860px_at_100%_55%,rgba(31,179,90,0.25)_0%,transparent_70%),linear-gradient(180deg,#0a6a34_0%,#054a25_44%,#032a15_100%)] text-[#f4fff8]"
    >
      {/* Top Bar */}
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-white/12 bg-[#021c0d]/85 px-5 backdrop-blur-lg md:px-7">
        <div className="flex items-center gap-3">
          <PwxLogo className="hidden h-6 sm:block" />
          <span className="hidden h-4 w-px bg-white/15 sm:block" aria-hidden="true" />
          <span className="text-sm font-bold text-white">
            {editingRelease ? `Edit release — ${editingRelease.title}` : 'New release'}
          </span>
          {isAdminPreview && (
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#d6ff4d]">
              · Admin preview
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={onCancelEdit}
          aria-label="Close release builder"
          className="grid h-9 w-9 place-items-center rounded-lg border border-white/15 bg-black/25 text-[#b5dcc3] transition-colors hover:border-[#d6ff4d] hover:text-white"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </header>

      {/* Horizontal 4-Step Stepper */}
      <div className="shrink-0 border-b border-white/12 bg-[#021c0d]/60 px-4 py-4 backdrop-blur-md">
        <ol className="mx-auto flex max-w-[680px] items-start justify-between">
          {STEPS.map((item, idx) => {
            const isActive = step === item.id;
            const isDone = step > item.id;
            const canClick = isAdminPreview || item.id <= step;
            return (
              <li key={item.id} className="relative flex flex-1 flex-col items-center">
                {idx < STEPS.length - 1 && (
                  <span
                    aria-hidden="true"
                    className={`absolute left-[calc(50%+18px)] right-[calc(-50%+18px)] top-3.5 h-px ${
                      isDone ? 'bg-[#d6ff4d]' : 'bg-white/20'
                    }`}
                  />
                )}
                <button
                  type="button"
                  disabled={!canClick}
                  onClick={() => {
                    if (canClick) {
                      setError('');
                      setStep(item.id);
                    }
                  }}
                  className={`relative z-10 flex flex-col items-center gap-1.5 focus:outline-none ${
                    canClick ? 'cursor-pointer' : 'cursor-default'
                  }`}
                >
                  <span
                    className={`grid h-7 w-7 place-items-center rounded-full text-xs font-extrabold transition-colors ${
                      isActive || isDone
                        ? 'bg-[#d6ff4d] text-[#05260e]'
                        : isAdminPreview
                          ? 'bg-white/20 text-white hover:bg-white/35'
                          : 'bg-white/15 text-[#b5dcc3]'
                    }`}
                  >
                    {isDone ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : item.id}
                  </span>
                  <span
                    className={`text-xs ${
                      isActive
                        ? 'font-bold text-white'
                        : isDone || isAdminPreview
                          ? 'font-medium text-[#b5dcc3]'
                          : 'font-normal text-[#8fc4a2]/75'
                    }`}
                  >
                    {item.label}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </div>

      {/* Scrollable Main Step Content */}
      <div className="flex-1 overflow-y-auto px-5 py-10 md:px-8">
        <div className="mx-auto w-full max-w-[740px]">
          {error && (
            <div className="mb-6 flex items-start gap-2.5 rounded-xl border border-rose-400/45 bg-rose-500/15 px-4 py-3 text-xs text-rose-100">
              <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {/* ── STEP 1: RELEASE DETAILS ────────────────────────────────────── */}
          {step === 1 && (
            <div className="rounded-2xl border border-white/12 bg-[#021c0d]/70 p-6 shadow-2xl backdrop-blur-md md:p-8">
              <h1 className="text-[28px] font-extrabold tracking-tight text-white">
                Release details
              </h1>

              {/* Title + Language row */}
              <div className="mt-7 grid gap-5 sm:grid-cols-[minmax(0,1fr)_200px]">
                <div>
                  <label className="sr-only" htmlFor="pwx-release-title">
                    Release title
                  </label>
                  <input
                    id="pwx-release-title"
                    type="text"
                    required
                    maxLength={140}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Release title"
                    className="h-12 w-full rounded-lg border border-white/20 bg-black/35 px-3.5 text-sm text-white placeholder:text-white/40 focus:border-[#d6ff4d] focus:outline-none"
                  />
                  <p className="mt-1.5 text-[11px] leading-snug text-[#8fc4a2]">
                    Write the name of this release exactly as you want it to appear on music
                    platforms.
                  </p>
                </div>

                <div>
                  <label className="sr-only" htmlFor="pwx-release-lang">
                    Language of the title
                  </label>
                  <select
                    id="pwx-release-lang"
                    value={language}
                    onChange={(e) => setLanguage(e.target.value)}
                    className="h-12 w-full rounded-lg border border-white/20 bg-[#042312] px-3 text-sm text-white focus:border-[#d6ff4d] focus:outline-none"
                  >
                    {LANGUAGES.map((lang) => (
                      <option key={lang} value={lang}>
                        {lang}
                      </option>
                    ))}
                  </select>
                  <p className="mt-1.5 text-[11px] leading-snug text-[#8fc4a2]">
                    Select the language the release title is written in.
                  </p>
                </div>
              </div>

              {/* Format & Primary Genre */}
              <div className="mt-6 grid gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1.5 block text-xs font-bold text-[#b5dcc3]">Format *</span>
                  <select
                    value={releaseType}
                    onChange={(e) =>
                      handleReleaseTypeChange(e.target.value as 'Single' | 'EP' | 'Album')
                    }
                    className="h-11 w-full rounded-lg border border-white/15 bg-[#042312] px-3 text-sm text-white focus:border-[#d6ff4d] focus:outline-none"
                  >
                    <option value="Single">Single (1–3 tracks)</option>
                    <option value="EP">EP (2–6 tracks)</option>
                    <option value="Album">Album (7–20 tracks)</option>
                  </select>
                </label>

                <label className="block">
                  <span className="mb-1.5 block text-xs font-bold text-[#b5dcc3]">
                    Primary genre *
                  </span>
                  <select
                    value={genre}
                    onChange={(e) => setGenre(e.target.value)}
                    className="h-11 w-full rounded-lg border border-white/15 bg-[#042312] px-3 text-sm text-white focus:border-[#d6ff4d] focus:outline-none"
                  >
                    {GENRES.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {/* Multiple Primary / Featured Artists (SonoSuite-style list) */}
              <div className="mt-6 border-t border-white/10 pt-6">
                <CreditsEditor
                  artists={releaseArtists}
                  onArtistsChange={syncReleaseArtists}
                  onError={setError}
                  showHeading={false}
                  showContributors={false}
                  artistsHeading="Artists *"
                  artistsDescription="Add one or more Primary Artists, Featured Artists, or Remixers for this release."
                />
              </div>

              {/* Secondary Genre & UPC release identifiers */}
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1.5 block text-xs font-bold text-[#b5dcc3]">
                    Secondary genre (optional)
                  </span>
                  <select
                    value={secondaryGenre}
                    onChange={(e) => setSecondaryGenre(e.target.value)}
                    className="h-11 w-full rounded-lg border border-white/15 bg-[#042312] px-3 text-sm text-white focus:border-[#d6ff4d] focus:outline-none"
                  >
                    <option value="">None</option>
                    {GENRES.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                </label>

                <div>
                  <span className="mb-1.5 block text-xs font-bold text-[#b5dcc3]">
                    UPC / Release identifier
                  </span>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={13}
                    disabled={autoAssignUpc || Boolean(editingRelease)}
                    value={autoAssignUpc ? '' : upc}
                    onChange={(e) => setUpc(e.target.value.replace(/\D/g, ''))}
                    placeholder={autoAssignUpc ? 'Auto-assigned after review' : '12 or 13 digit UPC'}
                    className="font-mono-tabular h-11 w-full rounded-lg border border-white/15 bg-black/35 px-3 text-sm text-white placeholder:text-white/35 focus:border-[#d6ff4d] focus:outline-none disabled:cursor-not-allowed disabled:opacity-55"
                  />
                  {!editingRelease && (
                    <label className="mt-1.5 flex cursor-pointer items-center gap-2 text-[11px] text-[#8fc4a2]">
                      <input
                        type="checkbox"
                        checked={autoAssignUpc}
                        onChange={(e) => {
                          setAutoAssignUpc(e.target.checked);
                          if (e.target.checked) setUpc('');
                        }}
                        className="h-3.5 w-3.5 accent-[#d6ff4d]"
                      />
                      <span>Assign one to this release automatically</span>
                    </label>
                  )}
                </div>
              </div>

              {/* Version Radio Group */}
              <fieldset className="mt-8 border-t border-white/10 pt-6">
                <legend className="text-sm font-bold text-white">
                  Is this a version of another release?
                </legend>
                <div className="mt-3 space-y-2.5 text-sm text-[#b5dcc3]">
                  <label className="flex cursor-pointer items-center gap-3">
                    <input
                      type="radio"
                      name="releaseVersion"
                      checked={!isVersion}
                      onChange={() => {
                        setIsVersion(false);
                        setVersionName('');
                      }}
                      className="h-4 w-4 accent-[#d6ff4d]"
                    />
                    <span className={!isVersion ? 'text-white' : ''}>
                      No – This is the original version
                    </span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-3">
                    <input
                      type="radio"
                      name="releaseVersion"
                      checked={isVersion}
                      onChange={() => setIsVersion(true)}
                      className="h-4 w-4 accent-[#d6ff4d]"
                    />
                    <span className={isVersion ? 'text-white' : ''}>
                      Yes – This is a version of the original (e.g., Remastered, Live, Remix, etc.)
                    </span>
                  </label>
                </div>

                {isVersion && (
                  <div className="mt-3 pl-7">
                    <input
                      type="text"
                      maxLength={40}
                      value={versionName}
                      onChange={(e) => setVersionName(e.target.value)}
                      placeholder="e.g. Remastered, Acoustic, Live"
                      className="h-10 w-full max-w-xs rounded-lg border border-white/20 bg-black/35 px-3 text-sm text-white placeholder:text-white/35 focus:border-[#d6ff4d] focus:outline-none"
                    />
                  </div>
                )}
              </fieldset>

              {/* Cover Art Direct Upload */}
              <section className="mt-8 border-t border-white/10 pt-6">
                <h2 className="text-base font-bold text-white">Cover art</h2>
                <div className="mt-3 grid gap-6 sm:grid-cols-[260px_minmax(0,1fr)]">
                  <div>
                    <input
                      ref={artFileInputRef}
                      type="file"
                      accept=".jpg,.jpeg,.png,.tif,.tiff,image/jpeg,image/png,image/tiff"
                      onChange={handleArtPick}
                      className="hidden"
                    />
                    <div
                      onDragOver={(e) => {
                        e.preventDefault();
                        setArtDragActive(true);
                      }}
                      onDragLeave={() => setArtDragActive(false)}
                      onDrop={handleArtDrop}
                      onClick={() => artFileInputRef.current?.click()}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          artFileInputRef.current?.click();
                        }
                      }}
                      className={`relative flex aspect-square w-full cursor-pointer flex-col items-center justify-center overflow-hidden rounded-xl border border-dashed text-center transition-colors ${
                        artDragActive
                          ? 'border-[#d6ff4d] bg-[#d6ff4d]/10'
                          : 'border-white/30 bg-black/30 hover:border-[#d6ff4d] hover:bg-black/45'
                      }`}
                    >
                      {activeArtPreview ? (
                        <>
                          <img
                            src={activeArtPreview}
                            alt="Cover artwork preview"
                            referrerPolicy="no-referrer"
                            className="h-full w-full object-cover"
                          />
                          <span className="absolute inset-x-0 bottom-0 bg-[#021c0d]/85 py-1.5 text-[11px] font-bold text-[#d6ff4d]">
                            {artUploading
                              ? `Uploading ${artProgress}%...`
                              : 'Click or drag to replace image'}
                          </span>
                        </>
                      ) : (
                        <div className="px-5">
                          <Upload
                            className="mx-auto mb-2.5 h-6 w-6 text-[#8fc4a2]"
                            aria-hidden="true"
                          />
                          <p className="text-xs font-extrabold text-[#d6ff4d]">
                            Select the image file
                          </p>
                          <p className="my-0.5 text-xs text-[#8fc4a2]">or</p>
                          <p className="text-xs font-bold text-white">drag it here</p>
                        </div>
                      )}
                    </div>

                    {artUploading && (
                      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                        <div
                          className="h-full bg-[#d6ff4d] transition-all"
                          style={{ width: `${artProgress}%` }}
                        />
                      </div>
                    )}

                    {artStatus && (
                      <p
                        className={`mt-2 text-[11px] leading-snug ${
                          artStatus.tone === 'ok'
                            ? 'text-[#4ade80]'
                            : artStatus.tone === 'err'
                              ? 'text-rose-300'
                              : 'text-[#d6ff4d]'
                        }`}
                      >
                        {artStatus.message}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-col justify-start">
                    <p className="text-xs font-bold uppercase tracking-wider text-[#d6ff4d]">
                      Image file requirements
                    </p>
                    <ul className="mt-2.5 space-y-1 text-xs leading-relaxed text-[#b5dcc3]">
                      <li>Format: JPEG, TIFF or PNG</li>
                      <li>Aspect ratio: Square (1:1)</li>
                      <li>Minimum resolution: 3000x3000 px</li>
                      <li>Maximum resolution: 5000x5000 px</li>
                      <li>Color space: RGB, 24-bit</li>
                      <li>Max file size: {storageStatus.maxArtworkMb} MB (direct upload)</li>
                    </ul>

                    <div className="mt-6">
                      <button
                        type="button"
                        onClick={() => setShowArtUrlFallback((v) => !v)}
                        className="text-xs font-bold text-[#8fc4a2] underline-offset-4 hover:text-[#d6ff4d] hover:underline"
                      >
                        {showArtUrlFallback
                          ? 'Hide external HTTPS link field'
                          : 'Or paste an external HTTPS link instead'}
                      </button>

                      {showArtUrlFallback && (
                        <div className="mt-2.5">
                          <input
                            type="url"
                            maxLength={1000}
                            value={artworkUrl}
                            onChange={(e) => setArtworkUrl(e.target.value)}
                            placeholder="https://.../cover-3000.jpg"
                            className="h-11 w-full rounded-lg border border-white/20 bg-black/35 px-3 text-xs text-white placeholder:text-white/35 focus:border-[#d6ff4d] focus:outline-none"
                          />
                          <span className="mt-1 block text-[11px] text-[#8fc4a2]">
                            {artworkProbe.status === 'loaded' &&
                            artworkProbe.width &&
                            artworkProbe.height
                              ? `Detected image size: ${artworkProbe.width}×${artworkProbe.height} px`
                              : artworkProbe.status === 'loading'
                                ? 'Checking image resolution...'
                                : 'Direct link to a square 3000–5000 px RGB image.'}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </section>
            </div>
          )}

          {/* ── STEP 2: TRACKS & AUDIO UPLOAD ──────────────────────────────── */}
          {step === 2 && (
            <div className="rounded-2xl border border-white/12 bg-[#021c0d]/70 p-6 shadow-2xl backdrop-blur-md md:p-8">
              <h1 className="text-[28px] font-extrabold tracking-tight text-white">Tracks</h1>
              <p className="mt-1.5 text-sm text-[#b5dcc3]">
                Add the tracks for this {releaseType.toLowerCase()} ({trackTitles.length}/
                {maxTracks} tracks allowed) and upload your lossless master audio file directly.
              </p>

              <div className="mt-7">
                <div className="mb-3 flex items-center justify-between gap-4">
                  <span className="text-xs font-bold uppercase tracking-wider text-[#d6ff4d]">
                    Tracklist
                  </span>
                  <button
                    type="button"
                    onClick={addTrack}
                    disabled={trackTitles.length >= maxTracks}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-white/20 bg-black/30 px-3 text-xs font-bold text-white hover:border-[#d6ff4d] hover:text-[#d6ff4d] disabled:opacity-40"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Add track</span>
                  </button>
                </div>

                <div className="space-y-3">
                  {trackTitles.map((track, idx) => {
                    const detail = trackDetails[idx];
                    const gaps = detail ? getTrackCreditGaps(detail) : [];
                    const hasAudio = Boolean(detail?.audioUrl || (idx === 0 && audioUrl.trim()));
                    return (
                      <div
                        key={idx}
                        className="rounded-xl border border-white/12 bg-black/30 p-3.5"
                      >
                        <div className="flex flex-wrap items-center gap-2.5">
                          <span className="font-mono-tabular w-7 shrink-0 text-xs font-bold text-[#8fc4a2]">
                            {String(idx + 1).padStart(2, '0')}.
                          </span>
                          <input
                            type="text"
                            maxLength={140}
                            value={track}
                            onChange={(e) => updateTrack(idx, e.target.value)}
                            placeholder={
                              idx === 0 ? fullTitle || 'Track 1 title' : `Track ${idx + 1} title`
                            }
                            className="h-10 min-w-[180px] flex-1 rounded-lg border border-white/15 bg-black/35 px-3 text-sm text-white placeholder:text-white/35 focus:border-[#d6ff4d] focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => openTrackEditor(idx)}
                            className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg border border-[#d6ff4d]/45 bg-[#d6ff4d]/10 px-3 text-xs font-bold text-[#d6ff4d] transition-colors hover:bg-[#d6ff4d] hover:text-[#05260e]"
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Edit track info</span>
                          </button>
                          {trackTitles.length > 1 && (
                            <button
                              type="button"
                              onClick={() => removeTrack(idx)}
                              aria-label={`Remove track ${idx + 1}`}
                              className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-white/15 text-[#b5dcc3] hover:border-rose-400 hover:text-rose-300"
                            >
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                            </button>
                          )}
                        </div>

                        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 pl-9 text-[11px]">
                          <span className={hasAudio ? 'text-[#4ade80]' : 'text-[#8fc4a2]'}>
                            {hasAudio ? 'Audio attached' : 'Audio needed'}
                          </span>
                          {detail?.version && (
                            <span className="text-[#b5dcc3]">· {detail.version}</span>
                          )}
                          {detail?.explicit && <span className="text-amber-300">· Explicit</span>}
                          {detail?.instrumental && (
                            <span className="text-[#8fc4a2]">· Instrumental</span>
                          )}
                          {detail?.tiktokStartEnabled && (
                            <span className="font-mono-tabular text-[#d6ff4d]">
                              · TikTok start {formatMmSs(detail.tiktokStartSeconds)}
                            </span>
                          )}
                          <span className="text-[#8fc4a2]">
                            · {detail?.artists.length || 0} artist
                            {(detail?.artists.length || 0) === 1 ? '' : 's'} ·{' '}
                            {detail?.contributors.length || 0} contributor
                            {(detail?.contributors.length || 0) === 1 ? '' : 's'}
                          </span>
                          {gaps.length > 0 && (
                            <span className="text-amber-300">
                              · Missing: {gaps.join(', ')}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Direct Lossless Audio Upload */}
              <div className="mt-7 border-t border-white/10 pt-6">
                <h2 className="text-base font-bold text-white">Master audio file</h2>
                <input
                  ref={audioFileInputRef}
                  type="file"
                  accept=".wav,.flac,.aiff,.aif,.alac,audio/wav,audio/flac,audio/aiff"
                  onChange={handleAudioPick}
                  className="hidden"
                />
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setAudioDragActive(true);
                  }}
                  onDragLeave={() => setAudioDragActive(false)}
                  onDrop={handleAudioDrop}
                  onClick={() => audioFileInputRef.current?.click()}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      audioFileInputRef.current?.click();
                    }
                  }}
                  className={`mt-3 flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed px-6 py-7 text-center transition-colors ${
                    audioDragActive
                      ? 'border-[#d6ff4d] bg-[#d6ff4d]/10'
                      : 'border-white/30 bg-black/30 hover:border-[#d6ff4d] hover:bg-black/45'
                  }`}
                >
                  <Music className="mb-2 h-6 w-6 text-[#d6ff4d]" aria-hidden="true" />
                  <p className="text-xs font-extrabold text-[#d6ff4d]">
                    {audioFileName
                      ? `Selected: ${audioFileName} (click to replace)`
                      : 'Select the audio file'}
                  </p>
                  {!audioFileName && (
                    <p className="mt-0.5 text-xs text-[#b5dcc3]">
                      or <strong className="text-white">drag it here</strong>
                    </p>
                  )}
                  <p className="mt-2 text-[11px] text-[#8fc4a2]">
                    Lossless stereo WAV, FLAC, AIFF, or ALAC · 44.1 kHz+, 16/24-bit · ≥60s · up to{' '}
                    {storageStatus.maxAudioMb} MB direct upload
                    {storageStatus.mode === 'firestore'
                      ? ' (FLAC recommended for larger tracks)'
                      : ''}
                  </p>
                </div>

                {audioUploading && (
                  <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                    <div
                      className="h-full bg-[#d6ff4d] transition-all"
                      style={{ width: `${audioProgress}%` }}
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

                {activeAudioPreview && (
                  <div className="mt-3">
                    <audio controls preload="metadata" src={activeAudioPreview} className="h-10 w-full" />
                  </div>
                )}

                <div className="mt-4">
                  <button
                    type="button"
                    onClick={() => setShowAudioUrlFallback((v) => !v)}
                    className="text-xs font-bold text-[#8fc4a2] underline-offset-4 hover:text-[#d6ff4d] hover:underline"
                  >
                    {showAudioUrlFallback
                      ? 'Hide external HTTPS link field'
                      : 'Or paste an external HTTPS link instead'}
                  </button>

                  {showAudioUrlFallback && (
                    <input
                      type="url"
                      maxLength={1000}
                      value={audioUrl}
                      onChange={(e) => setAudioUrl(e.target.value)}
                      placeholder="https://.../master.wav"
                      className="mt-2.5 h-11 w-full rounded-lg border border-white/20 bg-black/35 px-3.5 text-xs text-white placeholder:text-white/35 focus:border-[#d6ff4d] focus:outline-none"
                    />
                  )}
                </div>
              </div>

              {/* Credits section matching screenshot (Artists + Contributors) */}
              <div className="mt-7 border-t border-white/10 pt-6">
                <CreditsEditor
                  artists={releaseArtists}
                  contributors={releaseContributors}
                  instrumental={language === 'Instrumental'}
                  onArtistsChange={syncReleaseArtists}
                  onContributorsChange={syncReleaseContributors}
                  onError={setError}
                />
              </div>

              <div className="mt-7 space-y-3 border-t border-white/10 pt-5 text-sm text-white">
                <label className="flex cursor-pointer items-center gap-3">
                  <input
                    type="checkbox"
                    checked={explicit}
                    onChange={(e) => setExplicit(e.target.checked)}
                    className="h-4 w-4 accent-[#d6ff4d]"
                  />
                  <span>Contains explicit lyrics / Parental Advisory</span>
                </label>

                <label className="flex cursor-pointer items-start gap-3 text-xs leading-relaxed text-[#b5dcc3]">
                  <input
                    type="checkbox"
                    checked={youtubeContentId}
                    onChange={(e) => setYoutubeContentId(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-[#d6ff4d]"
                  />
                  <span>
                    <strong className="text-white">Request YouTube Content ID</strong> — only check
                    if this release is 100% original, human-created exclusive audio (no leased
                    beats, shared loops, or generated audio).
                  </span>
                </label>
              </div>
            </div>
          )}

          {/* ── STEP 3: DISTRIBUTION & PLATFORM PICKER ─────────────────────── */}
          {step === 3 && (
            <div className="rounded-2xl border border-white/12 bg-[#021c0d]/70 p-6 shadow-2xl backdrop-blur-md md:p-8">
              <h1 className="text-[28px] font-extrabold tracking-tight text-white">
                Distribution
              </h1>
              <p className="mt-1.5 text-sm text-[#b5dcc3]">
                Choose your release date and pick every store or platform you want (or uncheck any
                you do not want).
              </p>

              <div className="mt-7 max-w-sm">
                <label className="block">
                  <span className="mb-1.5 block text-xs font-bold text-[#b5dcc3]">
                    Target release date *
                  </span>
                  <input
                    type="date"
                    required
                    min={minReleaseDate}
                    value={releaseDate}
                    onChange={(e) => setReleaseDate(e.target.value)}
                    className="font-mono-tabular h-12 w-full rounded-lg border border-white/20 bg-black/35 px-3.5 text-sm text-white focus:border-[#d6ff4d] focus:outline-none"
                  />
                  <span className="mt-1.5 block text-[11px] text-[#8fc4a2]">
                    Schedule at least 7 days ahead (earliest {minReleaseDate}; 14+ days recommended
                    for store delivery).
                  </span>
                </label>
              </div>

              {/* Platform Selection Toolbar */}
              <div className="mt-8 border-t border-white/10 pt-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-xs font-bold uppercase tracking-wider text-[#d6ff4d]">
                      Platforms ({selectedPlatforms.length}/{ALL_PLATFORMS.length} selected)
                    </h2>
                    {excludedPlatforms.length > 0 && (
                      <p className="mt-0.5 text-[11px] text-[#8fc4a2]">
                        {excludedPlatforms.length} excluded
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedPlatforms([...ALL_PLATFORMS])}
                      className="h-8 rounded-lg border border-[#d6ff4d]/50 bg-[#d6ff4d]/15 px-3 text-xs font-bold text-[#d6ff4d] hover:bg-[#d6ff4d] hover:text-[#05260e]"
                    >
                      Select all
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedPlatforms([])}
                      className="h-8 rounded-lg border border-white/20 bg-black/25 px-3 text-xs font-bold text-[#b5dcc3] hover:border-white hover:text-white"
                    >
                      Deselect all
                    </button>
                  </div>
                </div>

                <div className="relative mt-4">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8fc4a2]"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={platformSearch}
                    onChange={(e) => setPlatformSearch(e.target.value)}
                    placeholder="Filter platforms (e.g. Spotify, Beatport, TikTok)..."
                    className="h-10 w-full rounded-lg border border-white/15 bg-black/35 pl-9 pr-3 text-xs text-white placeholder:text-white/35 focus:border-[#d6ff4d] focus:outline-none"
                  />
                </div>

                {/* Streaming & Download Stores */}
                {filteredStreaming.length > 0 && (
                  <div className="mt-5">
                    <p className="mb-2.5 text-[11px] font-bold uppercase tracking-wider text-[#8fc4a2]">
                      Streaming &amp; Download Stores ({filteredStreaming.length})
                    </p>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {filteredStreaming.map((store) => {
                        const checked = selectedPlatforms.includes(store);
                        return (
                          <label
                            key={store}
                            className={`flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2.5 text-xs font-semibold transition-colors ${
                              checked
                                ? 'border-[#d6ff4d]/45 bg-[#d6ff4d]/10 text-white'
                                : 'border-white/10 bg-black/25 text-[#8fc4a2] hover:border-white/25'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => togglePlatform(store)}
                              className="h-4 w-4 shrink-0 accent-[#d6ff4d]"
                            />
                            <span className="truncate">{store}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Social & Video Platforms */}
                {filteredSocial.length > 0 && (
                  <div className="mt-6">
                    <p className="mb-2.5 text-[11px] font-bold uppercase tracking-wider text-[#8fc4a2]">
                      Social &amp; Video Platforms ({filteredSocial.length})
                    </p>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {filteredSocial.map((store) => {
                        const checked = selectedPlatforms.includes(store);
                        return (
                          <label
                            key={store}
                            className={`flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2.5 text-xs font-semibold transition-colors ${
                              checked
                                ? 'border-[#d6ff4d]/45 bg-[#d6ff4d]/10 text-white'
                                : 'border-white/10 bg-black/25 text-[#8fc4a2] hover:border-white/25'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => togglePlatform(store)}
                              className="h-4 w-4 shrink-0 accent-[#d6ff4d]"
                            />
                            <span className="truncate">{store}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              <div className="mt-8 grid gap-4 border-t border-white/10 pt-6 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1.5 block text-xs font-bold text-[#8fc4a2]">
                    ℗ P-Line (Master)
                  </span>
                  <input
                    type="text"
                    readOnly
                    disabled
                    value={lockedPLine}
                    className="font-mono-tabular h-11 w-full cursor-not-allowed rounded-lg border border-white/10 bg-white/[0.04] px-3 text-xs font-bold text-white/90"
                  />
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-xs font-bold text-[#8fc4a2]">
                    © C-Line (Release)
                  </span>
                  <input
                    type="text"
                    readOnly
                    disabled
                    value={lockedCLine}
                    className="font-mono-tabular h-11 w-full cursor-not-allowed rounded-lg border border-white/10 bg-white/[0.04] px-3 text-xs font-bold text-white/90"
                  />
                </label>
              </div>
            </div>
          )}

          {/* ── STEP 4: REVIEW ─────────────────────────────────────────────── */}
          {step === 4 && (
            <div className="rounded-2xl border border-white/12 bg-[#021c0d]/70 p-6 shadow-2xl backdrop-blur-md md:p-8">
              <h1 className="text-[28px] font-extrabold tracking-tight text-white">
                Review &amp; submit
              </h1>
              <p className="mt-1.5 text-sm text-[#b5dcc3]">
                Confirm your release details, check the validation results, and submit for label
                review.
              </p>

              {/* Summary card */}
              <div className="mt-7 flex flex-col gap-5 rounded-xl border border-white/15 bg-black/30 p-5 sm:flex-row">
                <div className="aspect-square w-36 shrink-0 overflow-hidden rounded-lg border border-white/12 bg-black/40">
                  {activeArtPreview ? (
                    <img
                      src={activeArtPreview}
                      alt="Cover preview"
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="grid h-full place-items-center text-[#8fc4a2]/60">
                      <Disc3 className="h-8 w-8" aria-hidden="true" />
                    </div>
                  )}
                </div>

                <div className="min-w-0 flex-1 space-y-1.5 text-xs text-[#b5dcc3]">
                  <p className="truncate text-lg font-extrabold text-white">
                    {fullTitle || 'Untitled release'}
                    {explicit ? ' [E]' : ''}
                  </p>
                  <p>
                    {artistName || 'Artist'} · {releaseType} · {genre} · {language}
                  </p>
                  <p className="font-mono-tabular">Release date: {releaseDate}</p>
                  <p>Writers: {songwriterCredits || '—'}</p>
                  <p className="font-mono-tabular text-[#8fc4a2]">
                    {lockedPLine} · {lockedCLine}
                  </p>
                  <p className="pt-1 text-white">
                    Tracks ({effectiveTracks.filter(Boolean).length}):{' '}
                    {effectiveTracks.filter(Boolean).join(', ') || '—'}
                  </p>
                  <p className="text-[#d6ff4d]">
                    Platforms: {selectedPlatforms.length}/{ALL_PLATFORMS.length} selected
                    {excludedPlatforms.length > 0
                      ? ` (Excluded: ${excludedPlatforms.slice(0, 6).join(', ')}${excludedPlatforms.length > 6 ? '...' : ''})`
                      : ' (All stores)'}
                  </p>
                </div>
              </div>

              {/* Validation summary */}
              <div className="mt-6 rounded-xl border border-white/12 bg-black/25 p-5">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="text-xs font-bold uppercase tracking-wider text-[#d6ff4d]">
                    Submission checks
                  </h2>
                  <span className="font-mono-tabular text-xs font-bold text-white">
                    {compliance.passCount}/{compliance.checks.length} passed
                  </span>
                </div>
                <ul className="space-y-2.5">
                  {compliance.checks.map((item) => (
                    <li
                      key={item.id}
                      className="flex items-start gap-2.5 border-b border-white/8 pb-2 last:border-b-0 last:pb-0"
                    >
                      {item.status === 'pass' ? (
                        <CheckCircle2
                          className="mt-0.5 h-4 w-4 shrink-0 text-[#4ade80]"
                          aria-hidden="true"
                        />
                      ) : item.status === 'warn' ? (
                        <AlertTriangle
                          className="mt-0.5 h-4 w-4 shrink-0 text-amber-300"
                          aria-hidden="true"
                        />
                      ) : (
                        <XCircle
                          className="mt-0.5 h-4 w-4 shrink-0 text-rose-400"
                          aria-hidden="true"
                        />
                      )}
                      <div>
                        <p className="text-xs font-bold text-white">{item.label}</p>
                        <p className="text-[11px] text-[#8fc4a2]">{item.detail}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>

              {/* 4 Declarations */}
              <div className="mt-6 space-y-2.5 text-xs leading-relaxed text-[#b5dcc3]">
                <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-white/12 bg-black/25 p-3">
                  <input
                    type="checkbox"
                    checked={rightsOwnedConfirmed}
                    onChange={(e) => setRightsOwnedConfirmed(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-[#d6ff4d]"
                  />
                  <span>
                    I confirm I own or hold valid written licenses for all recordings, beats,
                    samples, lyrics, and cover artwork, and can supply split sheets or licenses if
                    audited.
                  </span>
                </label>

                <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-white/12 bg-black/25 p-3">
                  <input
                    type="checkbox"
                    checked={artworkRulesConfirmed}
                    onChange={(e) => setArtworkRulesConfirmed(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-[#d6ff4d]"
                  />
                  <span>
                    My cover art is 3000×3000 to 5000×5000 px square RGB JPEG/PNG/TIFF (up to{' '}
                    {storageStatus.maxArtworkMb} MB direct upload) with no URLs, @handles, store
                    logos, pricing/promo text, or blurry upscaling.
                  </span>
                </label>

                <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-white/12 bg-black/25 p-3">
                  <input
                    type="checkbox"
                    checked={audioRulesConfirmed}
                    onChange={(e) => setAudioRulesConfirmed(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-[#d6ff4d]"
                  />
                  <span>
                    My audio master is lossless stereo WAV/FLAC/AIFF/ALAC (44.1 kHz+, 16/24-bit, ≥60s,
                    up to {storageStatus.maxAudioMb} MB direct upload) free of unintended distortion,
                    clicks, or silence errors.
                  </span>
                </label>

                <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-white/12 bg-black/25 p-3">
                  <input
                    type="checkbox"
                    checked={copyrightLockedConfirmed}
                    onChange={(e) => setCopyrightLockedConfirmed(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-[#d6ff4d]"
                  />
                  <span>
                    I accept that this release will be distributed under{' '}
                    <strong className="text-white">{LOCKED_LABEL}</strong> with copyright lines{' '}
                    <strong className="font-mono-tabular text-white">{lockedPLine}</strong> and{' '}
                    <strong className="font-mono-tabular text-white">{lockedCLine}</strong>.
                  </span>
                </label>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Wizard Footer */}
      <footer className="shrink-0 border-t border-white/12 bg-[#021c0d]/85 px-5 py-3.5 backdrop-blur-lg md:px-7">
        <div className="mx-auto flex max-w-[740px] items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => (step === 1 ? onCancelEdit() : setStep((s) => (s - 1) as WizardStep))}
            className="h-10 rounded-lg border border-white/20 bg-black/25 px-5 text-xs font-bold text-white transition-colors hover:border-[#d6ff4d] hover:text-[#d6ff4d]"
          >
            {step === 1 ? (isAdminPreview ? 'Exit preview' : 'Cancel') : 'Back'}
          </button>

          {step < 4 ? (
            <button
              type="button"
              onClick={goNext}
              className="h-10 rounded-lg bg-[#d6ff4d] px-6 text-xs font-extrabold text-[#05260e] transition-colors hover:bg-white"
            >
              Continue
            </button>
          ) : (
            <button
              type="submit"
              disabled={saving || !compliance.canSubmit}
              className="h-10 rounded-lg bg-[#d6ff4d] px-6 text-xs font-extrabold text-[#05260e] transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-45"
            >
              {saving
                ? 'Submitting...'
                : editingRelease
                  ? 'Save & re-submit release'
                  : 'Submit release'}
            </button>
          )}
        </div>
      </footer>

      {editingTrackIdx !== null && trackDetails[editingTrackIdx] && (
        <TrackInfoEditor
          userId={userId}
          track={trackDetails[editingTrackIdx]}
          trackNumber={editingTrackIdx + 1}
          releaseTitle={fullTitle || title}
          isAdminPreview={isAdminPreview}
          onBack={() => setEditingTrackIdx(null)}
          onSave={handleSaveTrackDetail}
        />
      )}
    </form>
  );
}

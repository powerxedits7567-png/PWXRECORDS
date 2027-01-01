import { useState } from 'react';
import { AlertTriangle, Check, CheckCircle2, Plus, Trash2 } from 'lucide-react';
import type { TrackArtist, TrackArtistRole, TrackContributor } from '../../types';
import { ARTIST_ROLES, CONTRIBUTOR_ROLES, isValidHttpsUrl, makeLocalId } from './constants';

interface CreditsEditorProps {
  artists: TrackArtist[];
  contributors?: TrackContributor[];
  onArtistsChange: (next: TrackArtist[]) => void;
  onContributorsChange?: (next: TrackContributor[]) => void;
  onError?: (message: string) => void;
  showHeading?: boolean;
  showContributors?: boolean;
  artistsHeading?: string;
  artistsDescription?: string;
  contributorsDescription?: string;
  instrumental?: boolean;
  disabled?: boolean;
}

function getInitial(name: string): string {
  const trimmed = name.trim();
  return trimmed ? trimmed.charAt(0).toUpperCase() : '?';
}

export default function CreditsEditor({
  artists,
  contributors = [],
  onArtistsChange,
  onContributorsChange,
  onError,
  showHeading = true,
  showContributors = true,
  artistsHeading = 'Artists',
  artistsDescription = 'Enter the main and featured artists (if any) on this track.',
  contributorsDescription = 'Add the people who collaborated on this track. It is mandatory to indicate at least one composer, producer, and lyricist (if lyrics are included). Also specify the exact roles each artist performs (for example, Vocals, Guitar, Ensemble, Remixer).',
  instrumental = false,
  disabled = false,
}: CreditsEditorProps) {
  const [editingArtistId, setEditingArtistId] = useState<string | null>(null);
  const [artistFormName, setArtistFormName] = useState('');
  const [artistFormRole, setArtistFormRole] = useState<TrackArtistRole>('Primary Artist');
  const [artistFormSpotify, setArtistFormSpotify] = useState('');
  const [artistFormApple, setArtistFormApple] = useState('');

  const [editingContribId, setEditingContribId] = useState<string | null>(null);
  const [contribFormName, setContribFormName] = useState('');
  const [contribFormRoles, setContribFormRoles] = useState<string[]>([]);
  const [customRoleInput, setCustomRoleInput] = useState('');
  const [localError, setLocalError] = useState('');

  const reportError = (msg: string) => {
    setLocalError(msg);
    if (onError) onError(msg);
  };

  const hasPrimaryArtist = artists.some((a) => a.name.trim() && a.role === 'Primary Artist');
  const roleSet = new Set(
    contributors
      .filter((c) => c.name.trim())
      .flatMap((c) => c.roles.map((r) => r.trim().toLowerCase())),
  );
  const missingRoles: string[] = [];
  if (!hasPrimaryArtist) missingRoles.push('Primary Artist');
  if (showContributors) {
    if (!roleSet.has('composer')) missingRoles.push('Composer');
    if (!roleSet.has('producer')) missingRoles.push('Producer');
    if (!instrumental && !roleSet.has('lyricist')) missingRoles.push('Lyricist');
  }

  // Artist CRUD (always defaults to Primary Artist so adding multiple primary artists is seamless)
  const openNewArtist = () => {
    setLocalError('');
    setEditingArtistId('__new__');
    setArtistFormName('');
    setArtistFormRole('Primary Artist');
    setArtistFormSpotify('');
    setArtistFormApple('');
  };

  const openEditArtist = (artist: TrackArtist) => {
    setLocalError('');
    setEditingArtistId(artist.id);
    setArtistFormName(artist.name);
    setArtistFormRole(artist.role);
    setArtistFormSpotify(artist.spotifyUrl || '');
    setArtistFormApple(artist.appleMusicUrl || '');
  };

  const saveArtist = () => {
    const cleanName = artistFormName.trim().slice(0, 100);
    if (!cleanName) {
      reportError('Enter an artist name before saving.');
      return;
    }
    const cleanSpotify = artistFormSpotify.trim().slice(0, 300);
    const cleanApple = artistFormApple.trim().slice(0, 300);
    if (cleanSpotify && !isValidHttpsUrl(cleanSpotify)) {
      reportError('Spotify artist profile link must start with https://');
      return;
    }
    if (cleanApple && !isValidHttpsUrl(cleanApple)) {
      reportError('Apple Music artist profile link must start with https://');
      return;
    }
    reportError('');
    if (editingArtistId === '__new__') {
      onArtistsChange([
        ...artists,
        {
          id: makeLocalId('art'),
          name: cleanName,
          role: artistFormRole,
          ...(cleanSpotify ? { spotifyUrl: cleanSpotify } : {}),
          ...(cleanApple ? { appleMusicUrl: cleanApple } : {}),
        },
      ]);
    } else if (editingArtistId) {
      onArtistsChange(
        artists.map((a) =>
          a.id === editingArtistId
            ? {
                ...a,
                name: cleanName,
                role: artistFormRole,
                spotifyUrl: cleanSpotify || undefined,
                appleMusicUrl: cleanApple || undefined,
              }
            : a,
        ),
      );
    }
    setEditingArtistId(null);
  };

  const deleteArtist = (id: string) => {
    onArtistsChange(artists.filter((a) => a.id !== id));
    if (editingArtistId === id) setEditingArtistId(null);
  };

  // Contributor CRUD
  const openNewContrib = () => {
    setLocalError('');
    setEditingContribId('__new__');
    setContribFormName('');
    setContribFormRoles(instrumental ? ['Producer', 'Composer'] : ['Producer', 'Composer', 'Lyricist']);
    setCustomRoleInput('');
  };

  const openEditContrib = (contrib: TrackContributor) => {
    setLocalError('');
    setEditingContribId(contrib.id);
    setContribFormName(contrib.name);
    setContribFormRoles([...contrib.roles]);
    setCustomRoleInput('');
  };

  const toggleContribRole = (role: string) => {
    setContribFormRoles((prev) =>
      prev.includes(role) ? prev.filter((r) => r !== role) : [...prev, role],
    );
  };

  const addCustomRole = () => {
    const clean = customRoleInput.trim().slice(0, 40);
    if (!clean) return;
    if (!contribFormRoles.some((r) => r.toLowerCase() === clean.toLowerCase())) {
      setContribFormRoles((prev) => [...prev, clean]);
    }
    setCustomRoleInput('');
  };

  const saveContrib = () => {
    if (!onContributorsChange) return;
    const cleanName = contribFormName.trim().slice(0, 120);
    if (!cleanName) {
      reportError('Enter the contributor legal full name before saving.');
      return;
    }
    if (contribFormRoles.length === 0) {
      reportError('Select at least one role for this contributor.');
      return;
    }
    reportError('');
    if (editingContribId === '__new__') {
      onContributorsChange([
        ...contributors,
        { id: makeLocalId('con'), name: cleanName, roles: [...contribFormRoles] },
      ]);
    } else if (editingContribId) {
      onContributorsChange(
        contributors.map((c) =>
          c.id === editingContribId
            ? { ...c, name: cleanName, roles: [...contribFormRoles] }
            : c,
        ),
      );
    }
    setEditingContribId(null);
  };

  const deleteContrib = (id: string) => {
    if (!onContributorsChange) return;
    onContributorsChange(contributors.filter((c) => c.id !== id));
    if (editingContribId === id) setEditingContribId(null);
  };

  return (
    <div>
      {showHeading && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-extrabold text-white">Credits</h2>
          {showContributors &&
            (missingRoles.length === 0 ? (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#4ade80]">
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                All mandatory roles complete
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-amber-300">
                <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                Missing: {missingRoles.join(', ')}
              </span>
            ))}
        </div>
      )}

      {localError && !onError && (
        <div className="mb-3 rounded-lg border border-rose-400/40 bg-rose-500/15 px-3 py-2 text-[11px] text-rose-100">
          {localError}
        </div>
      )}

      {/* Artists Subsection */}
      <div>
        <h3 className="text-sm font-bold text-white">{artistsHeading}</h3>
        <p className="mt-0.5 text-xs text-[#8fc4a2]">{artistsDescription}</p>

        <div className="mt-3 space-y-2">
          {artists.map((artist) => (
            <div
              key={artist.id}
              className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#021c0d]/70 px-4 py-3 backdrop-blur-sm"
            >
              <div className="flex min-w-0 items-center gap-3.5">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/15 text-xs font-extrabold text-[#d6ff4d]">
                  {getInitial(artist.name)}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-white">{artist.name}</p>
                  <div className="mt-0.5 flex flex-wrap items-center gap-3 text-[11px] text-[#8fc4a2]">
                    <span>{artist.role}</span>
                    {!disabled && (
                      <button
                        type="button"
                        onClick={() => openEditArtist(artist)}
                        className="font-bold text-[#d6ff4d] hover:underline"
                      >
                        Edit
                      </button>
                    )}
                    {(artist.spotifyUrl || artist.appleMusicUrl) && (
                      <span className="text-[#4ade80]">Profile linked</span>
                    )}
                  </div>
                </div>
              </div>

              {!disabled && (
                <button
                  type="button"
                  onClick={() => deleteArtist(artist.id)}
                  aria-label={`Remove artist ${artist.name}`}
                  className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-[#8fc4a2] transition-colors hover:bg-rose-500/15 hover:text-rose-300"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>
          ))}

          {artists.length === 0 && !editingArtistId && (
            <p className="rounded-xl border border-dashed border-white/15 bg-black/20 px-4 py-3 text-xs text-[#8fc4a2]">
              No artists added yet — click Add artist below.
            </p>
          )}

          {editingArtistId && (
            <div className="space-y-3 rounded-xl border border-[#d6ff4d]/45 bg-[#021c0d]/90 p-4">
              <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_180px]">
                <input
                  type="text"
                  maxLength={100}
                  value={artistFormName}
                  onChange={(e) => setArtistFormName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      saveArtist();
                    }
                  }}
                  placeholder="Artist name"
                  className="h-10 w-full rounded-lg border border-white/20 bg-black/40 px-3 text-xs text-white placeholder:text-white/35 focus:border-[#d6ff4d] focus:outline-none"
                />
                <select
                  value={artistFormRole}
                  onChange={(e) => setArtistFormRole(e.target.value as TrackArtistRole)}
                  className="h-10 w-full rounded-lg border border-white/20 bg-[#042312] px-3 text-xs text-white focus:border-[#d6ff4d] focus:outline-none"
                >
                  {ARTIST_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <input
                  type="url"
                  maxLength={300}
                  value={artistFormSpotify}
                  onChange={(e) => setArtistFormSpotify(e.target.value)}
                  placeholder="Existing Spotify artist URL (optional)"
                  className="h-9 w-full rounded-lg border border-white/15 bg-black/35 px-3 text-[11px] text-white placeholder:text-white/35 focus:border-[#d6ff4d] focus:outline-none"
                />
                <input
                  type="url"
                  maxLength={300}
                  value={artistFormApple}
                  onChange={(e) => setArtistFormApple(e.target.value)}
                  placeholder="Existing Apple Music artist URL (optional)"
                  className="h-9 w-full rounded-lg border border-white/15 bg-black/35 px-3 text-[11px] text-white placeholder:text-white/35 focus:border-[#d6ff4d] focus:outline-none"
                />
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingArtistId(null)}
                  className="h-8 rounded-lg border border-white/15 px-3 text-xs font-bold text-[#b5dcc3] hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={saveArtist}
                  className="h-8 rounded-lg bg-[#d6ff4d] px-3.5 text-xs font-extrabold text-[#05260e] hover:bg-white"
                >
                  Save artist
                </button>
              </div>
            </div>
          )}
        </div>

        {!disabled && (
          <button
            type="button"
            onClick={openNewArtist}
            className="mt-3 inline-flex items-center gap-1.5 text-xs font-bold text-[#d6ff4d] hover:text-white"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Add artist</span>
          </button>
        )}
      </div>

      {/* Contributors Subsection */}
      {showContributors && onContributorsChange && (
        <div className="mt-7">
          <h3 className="text-sm font-bold text-white">Contributors</h3>
          <p className="mt-0.5 text-xs leading-relaxed text-[#8fc4a2]">
            {contributorsDescription}
          </p>

          <div className="mt-3 space-y-2">
            {contributors.map((contrib) => (
              <div
                key={contrib.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#021c0d]/70 px-4 py-3 backdrop-blur-sm"
              >
                <div className="flex min-w-0 items-center gap-3.5">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/15 text-xs font-extrabold text-[#d6ff4d]">
                    {getInitial(contrib.name)}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-white">{contrib.name}</p>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-[#8fc4a2]">
                      <span>{contrib.roles.join(', ')}</span>
                      {!disabled && (
                        <button
                          type="button"
                          onClick={() => openEditContrib(contrib)}
                          className="font-bold text-[#d6ff4d] hover:underline"
                        >
                          Edit
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {!disabled && (
                  <button
                    type="button"
                    onClick={() => deleteContrib(contrib.id)}
                    aria-label={`Remove contributor ${contrib.name}`}
                    className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-[#8fc4a2] transition-colors hover:bg-rose-500/15 hover:text-rose-300"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                )}
              </div>
            ))}

            {contributors.length === 0 && !editingContribId && (
              <p className="rounded-xl border border-dashed border-white/15 bg-black/20 px-4 py-3 text-xs text-[#8fc4a2]">
                No contributors added yet — click Add contributor below.
              </p>
            )}

            {editingContribId && (
              <div className="space-y-3 rounded-xl border border-[#d6ff4d]/45 bg-[#021c0d]/90 p-4">
                <input
                  type="text"
                  maxLength={120}
                  value={contribFormName}
                  onChange={(e) => setContribFormName(e.target.value)}
                  placeholder="Full legal name (e.g. Craig Henshaw)"
                  className="h-10 w-full rounded-lg border border-white/20 bg-black/40 px-3 text-xs text-white placeholder:text-white/35 focus:border-[#d6ff4d] focus:outline-none"
                />

                <div>
                  <p className="mb-2 text-[11px] font-bold text-[#b5dcc3]">Select roles</p>
                  <div className="flex flex-wrap gap-1.5">
                    {Array.from(new Set([...CONTRIBUTOR_ROLES, ...contribFormRoles])).map(
                      (role) => {
                        const selected = contribFormRoles.includes(role);
                        return (
                          <button
                            key={role}
                            type="button"
                            onClick={() => toggleContribRole(role)}
                            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-bold transition-colors ${
                              selected
                                ? 'border-[#d6ff4d] bg-[#d6ff4d]/20 text-[#d6ff4d]'
                                : 'border-white/15 bg-black/30 text-[#b5dcc3] hover:border-white/35'
                            }`}
                          >
                            {selected && <Check className="h-3 w-3" aria-hidden="true" />}
                            <span>{role}</span>
                          </button>
                        );
                      },
                    )}
                  </div>

                  <div className="mt-2.5 flex gap-2">
                    <input
                      type="text"
                      maxLength={40}
                      value={customRoleInput}
                      onChange={(e) => setCustomRoleInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          addCustomRole();
                        }
                      }}
                      placeholder="Add custom role (e.g. Violin)"
                      className="h-9 flex-1 rounded-lg border border-white/15 bg-black/35 px-3 text-[11px] text-white placeholder:text-white/35 focus:border-[#d6ff4d] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={addCustomRole}
                      className="h-9 rounded-lg border border-white/20 px-3 text-[11px] font-bold text-white hover:border-[#d6ff4d] hover:text-[#d6ff4d]"
                    >
                      Add
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingContribId(null)}
                    className="h-8 rounded-lg border border-white/15 px-3 text-xs font-bold text-[#b5dcc3] hover:text-white"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={saveContrib}
                    className="h-8 rounded-lg bg-[#d6ff4d] px-3.5 text-xs font-extrabold text-[#05260e] hover:bg-white"
                  >
                    Save contributor
                  </button>
                </div>
              </div>
            )}
          </div>

          {!disabled && (
            <button
              type="button"
              onClick={openNewContrib}
              className="mt-3 inline-flex items-center gap-1.5 text-xs font-bold text-[#d6ff4d] hover:text-white"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Add contributor</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

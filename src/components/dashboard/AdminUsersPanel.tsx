import { useEffect, useState } from 'react';
import { collection, doc, getDoc, limit, onSnapshot, query } from 'firebase/firestore';
import { ExternalLink, Users } from 'lucide-react';
import { db } from '../../firebase';
import type { UserPrivateProfile, UserPublicProfile } from '../../types';
import { isValidImageSrc } from './constants';

interface MemberRow extends UserPublicProfile {
  email?: string;
}

function formatDate(ts?: { toDate?: () => Date; seconds?: number } | null): string {
  if (!ts) return '—';
  if (typeof ts.toDate === 'function') {
    return ts.toDate().toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  }
  if (typeof ts.seconds === 'number') {
    return new Date(ts.seconds * 1000).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  }
  return '—';
}

export default function AdminUsersPanel() {
  const [members, setMembers] = useState<MemberRow[]>([]);

  useEffect(() => {
    const q = query(collection(db, 'users'), limit(100));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const base = snap.docs.map((d) => ({
          ...(d.data() as UserPublicProfile),
          ownerId: d.id,
        }));
        setMembers(base);
        Promise.all(
          base.map(async (m) => {
            try {
              const p = await getDoc(doc(db, 'users', m.ownerId, 'private', 'info'));
              const data = p.exists() ? (p.data() as UserPrivateProfile) : null;
              return { ...m, email: data?.email || '' };
            } catch {
              return m;
            }
          }),
        ).then(setMembers);
      },
      () => {},
    );
    return unsub;
  }, []);

  const openMemberProfile = (uid: string) => {
    window.history.pushState({}, '', `/profile/${encodeURIComponent(uid)}`);
    window.dispatchEvent(new PopStateEvent('popstate'));
  };

  return (
    <div className="rounded-2xl border border-white/15 bg-[#021c0d]/85 p-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-extrabold text-white">
            <Users className="h-5 w-5 text-[#d6ff4d]" aria-hidden="true" />
            <span>Members in Firebase ({members.length})</span>
          </h2>
          <p className="mt-1 text-xs text-[#b5dcc3]">
            All saved user profiles, avatars, banners, and visibility settings stored in Firestore.
          </p>
        </div>
      </div>

      {members.length === 0 ? (
        <p className="mt-4 text-xs text-[#8fc4a2]">No member profiles saved in Firestore yet.</p>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[680px] text-left text-xs">
            <thead>
              <tr className="border-b border-white/12 text-[11px] uppercase tracking-wider text-[#8fc4a2]">
                <th className="py-2.5 pr-4">Member</th>
                <th className="py-2.5 pr-4">Email</th>
                <th className="py-2.5 pr-4">Banner</th>
                <th className="py-2.5 pr-4">Visibility</th>
                <th className="py-2.5 pr-4">Joined</th>
                <th className="py-2.5 text-right">Profile</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/10">
              {members.map((m) => (
                <tr key={m.ownerId}>
                  <td className="py-3 pr-4">
                    <div className="flex items-center gap-2.5">
                      {m.avatarUrl && isValidImageSrc(m.avatarUrl) ? (
                        <img
                          src={m.avatarUrl}
                          alt={m.stageName}
                          referrerPolicy="no-referrer"
                          className="h-8 w-8 rounded-full border border-white/20 object-cover"
                        />
                      ) : (
                        <span className="grid h-8 w-8 place-items-center rounded-full bg-[#0a6a34] font-bold text-[#d6ff4d]">
                          {(m.stageName || 'P').charAt(0).toUpperCase()}
                        </span>
                      )}
                      <div>
                        <p className="font-bold text-white">{m.stageName || 'Member'}</p>
                        <p className="font-mono text-[10px] text-[#8fc4a2]">{m.ownerId}</p>
                      </div>
                    </div>
                  </td>
                  <td className="py-3 pr-4 text-[#b5dcc3]">{m.email || '—'}</td>
                  <td className="py-3 pr-4 text-[#b5dcc3]">
                    {m.bannerUrl && isValidImageSrc(m.bannerUrl) ? 'Uploaded' : 'Default'}
                  </td>
                  <td className="py-3 pr-4">
                    <span
                      className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        m.publicProfile !== false
                          ? 'bg-emerald-500/20 text-emerald-200'
                          : 'bg-white/10 text-[#b5dcc3]'
                      }`}
                    >
                      {m.publicProfile !== false ? 'Public' : 'Private'}
                    </span>
                  </td>
                  <td className="py-3 pr-4 text-[#b5dcc3]">{formatDate(m.createdAt)}</td>
                  <td className="py-3 text-right">
                    <button
                      type="button"
                      onClick={() => openMemberProfile(m.ownerId)}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-white/15 px-2.5 text-[11px] font-bold text-[#d6ff4d] hover:border-[#d6ff4d]"
                    >
                      <span>View</span>
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

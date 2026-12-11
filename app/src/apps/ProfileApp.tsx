import type { Profile } from "../api";
import type { Overview } from "../engine/progression";

export function ProfileApp({ profile, overview }: { profile: Profile | null; overview: Overview | null }) {
  if (!profile) return <p>Loading profile…</p>;
  const since = new Date(profile.createdAt.replace(" ", "T") + "Z").toLocaleDateString();
  return (
    <div className="app-pad">
      <h2>Your journey</h2>
      <dl className="stats">
        <div><dt>Global rank</dt><dd>{profile.globalRank}</dd></div>
        <div><dt>Global XP</dt><dd>{profile.globalXp}</dd></div>
        <div><dt>Book XP (all campaigns)</dt><dd>{profile.bookXp}</dd></div>
        <div><dt>Coins (balance)</dt><dd>{profile.currency}</dd></div>
      </dl>
      {overview && (
        <dl className="stats" data-testid="profile-tier">
          <div><dt>Room</dt><dd>Stage {overview.tier.tier}: {overview.tier.name}{overview.tier.nextAtXp != null ? ` (next stage at ${overview.tier.nextAtXp} XP)` : ""}</dd></div>
          {overview.tier.nextAtXp == null && <div data-testid="advanced-locked"><dt>Advanced workshop</dt><dd>Locked for now. Its unlock rules arrive in a later update, so XP alone does not earn it yet.</dd></div>}
          {overview.campaigns.map((c) => <div key={c.id}><dt>{c.title}</dt><dd>Book rank {c.bookRank.rank} · {c.bookXp} XP</dd></div>)}
          <div><dt>Achievements</dt><dd>{overview.achievements.filter((a) => a.unlocked).length} / {overview.achievements.length}</dd></div>
        </dl>
      )}
      <p className="muted">Profile created {since}. Everything starts at zero. Rank, XP and currency only come from work assessed inside My Journey, never from past history or outside projects.</p>
    </div>
  );
}

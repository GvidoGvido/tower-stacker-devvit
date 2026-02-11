import './createPost.js';

import { Devvit, useState, useWebView } from '@devvit/public-api';

import type { DevvitMessage, WebViewMessage } from './message.js';

Devvit.configure({
  redditAPI: true,
  redis: true,
  http: false,
});

// ── Helper: get today's date key (YYYY-MM-DD in UTC) ──
function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

// ── Helper: get yesterday's date key ──
function yesterdayKey(): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

Devvit.addCustomPostType({
  name: 'Tower Stacker',
  height: 'tall',
  render: (context) => {
    // ── Load username ──
    const [username] = useState(async () => {
      return (await context.reddit.getCurrentUsername()) ?? 'anonymous';
    });

    // ── Load personal high score (global) ──
    const [highScore, setHighScore] = useState(async () => {
      const user = (await context.reddit.getCurrentUsername()) ?? 'anonymous';
      const score = await context.redis.get(`global_highscore_${user}`);
      return Number(score ?? 0);
    });

    // ── Load streak ──
    const [streak, setStreak] = useState(async () => {
      const user = (await context.reddit.getCurrentUsername()) ?? 'anonymous';
      const s = await context.redis.get(`streak_${user}`);
      return Number(s ?? 0);
    });

    // ── Load global rank (-1 = unranked) ──
    const [rank, setRank] = useState(async () => {
      const user = (await context.reddit.getCurrentUsername()) ?? 'anonymous';
      try {
        const r = await context.redis.zRank('global_leaderboard', user);
        if (r === undefined || r === null) return -1;
        const total = await context.redis.zCard('global_leaderboard');
        return total - r; // 1 = best
      } catch {
        return -1;
      }
    });

    const webView = useWebView<WebViewMessage, DevvitMessage>({
      url: 'index.html',

      async onMessage(message, webView) {
        switch (message.type) {
          case 'webViewReady': {
            webView.postMessage({
              type: 'initialData',
              data: {
                username: username ?? 'anonymous',
                highScore: highScore ?? 0,
                streak: streak ?? 0,
                rank: rank ?? -1,
              },
            });
            break;
          }

          case 'gameOver': {
            const { score } = message.data;
            const user = username ?? 'anonymous';

            // ── Per-post leaderboard ──
            await context.redis.zAdd(`leaderboard_${context.postId}`, {
              member: user,
              score,
            });

            // ── Global leaderboard ──
            const currentGlobal = Number(
              (await context.redis.get(`global_highscore_${user}`)) ?? 0
            );
            const newHighScore = score > currentGlobal;
            if (newHighScore) {
              await context.redis.set(`global_highscore_${user}`, score.toString());
              await context.redis.zAdd('global_leaderboard', { member: user, score });
              setHighScore(score);
            }

            // ── Streak tracking ──
            const today = todayKey();
            const yesterday = yesterdayKey();
            const lastPlayDate = await context.redis.get(`last_play_date_${user}`);
            let newStreak: number;

            if (lastPlayDate === today) {
              newStreak = Number((await context.redis.get(`streak_${user}`)) ?? 1);
            } else if (lastPlayDate === yesterday) {
              const currentStreak = Number((await context.redis.get(`streak_${user}`)) ?? 0);
              newStreak = currentStreak + 1;
              await context.redis.set(`streak_${user}`, newStreak.toString());
              await context.redis.set(`last_play_date_${user}`, today);
              setStreak(newStreak);
            } else {
              newStreak = 1;
              await context.redis.set(`streak_${user}`, '1');
              await context.redis.set(`last_play_date_${user}`, today);
              setStreak(1);
            }

            // ── Compute rank ──
            let newRank = -1;
            try {
              const r = await context.redis.zRank('global_leaderboard', user);
              if (r !== undefined && r !== null) {
                const total = await context.redis.zCard('global_leaderboard');
                newRank = total - r;
              }
            } catch {
              // ignore
            }
            setRank(newRank);

            // ── Daily leaderboard ──
            await context.redis.zAdd(`daily_leaderboard_${today}`, {
              member: user,
              score,
            });

            // ── Fetch leaderboards ──
            const postLB = await context.redis.zRange(
              `leaderboard_${context.postId}`,
              0,
              9,
              { by: 'rank', reverse: true }
            );
            const globalLB = await context.redis.zRange(
              'global_leaderboard',
              0,
              9,
              { by: 'rank', reverse: true }
            );
            const dailyLB = await context.redis.zRange(
              `daily_leaderboard_${today}`,
              0,
              9,
              { by: 'rank', reverse: true }
            );

            // ── Send result back to webview ──
            webView.postMessage({
              type: 'gameOverResult',
              data: {
                newHighScore,
                personalBest: newHighScore ? score : currentGlobal,
                streak: newStreak,
                rank: newRank,
                postLeaderboard: postLB.map((e) => ({
                  member: e.member,
                  score: e.score,
                })),
                globalLeaderboard: globalLB.map((e) => ({
                  member: e.member,
                  score: e.score,
                })),
                dailyLeaderboard: dailyLB.map((e) => ({
                  member: e.member,
                  score: e.score,
                })),
              },
            });
            break;
          }

          default:
            throw new Error(`Unknown message type: ${(message as any).type}`);
        }
      },

      onUnmount() {
        context.ui.showToast('Thanks for playing Tower Stacker!');
      },
    });

    // ── Landing screen (Blocks UI before webview mounts) ──
    const streakLabel = `${streak ?? 0} day${(streak ?? 0) === 1 ? '' : 's'}`;
    const todayStr = new Date().toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    });

    return (
      <vstack grow padding="small">
        <vstack grow alignment="middle center">
          <text size="xlarge" weight="bold" color="#FF69B4">
            Tower Stacker
          </text>
          <spacer size="xsmall" />
          <text size="small" color="#FFD700">
            {`★ Daily Challenge — ${todayStr} ★`}
          </text>
          <spacer size="medium" />
          <text size="medium">Pick up objects and stack them as high as you can!</text>
          <text size="small" color="#AAAAAA">
            Everyone gets the same pieces each day. Compare scores!
          </text>
          <spacer size="small" />
          <hstack gap="medium">
            <vstack alignment="middle center">
              <text size="small" color="#AAAAAA">Player</text>
              <text size="medium" weight="bold">
                {` ${username ?? ''}`}
              </text>
            </vstack>
            <vstack alignment="middle center">
              <text size="small" color="#AAAAAA">Best</text>
              <text size="medium" weight="bold" color="#FFD700">
                {` ${highScore ?? 0}`}
              </text>
            </vstack>
            <vstack alignment="middle center">
              <text size="small" color="#AAAAAA">Streak</text>
              <text size="medium" weight="bold" color="#FF69B4">
                {` ${streakLabel}`}
              </text>
            </vstack>
            {(rank ?? -1) > 0 && (
              <vstack alignment="middle center">
                <text size="small" color="#AAAAAA">Rank</text>
                <text size="medium" weight="bold" color="#00FFFF">
                  {` #${rank}`}
                </text>
              </vstack>
            )}
          </hstack>
          <spacer size="medium" />
          <text size="small" color="#AAAAAA">
            5 min timer • Stack • Score • Share in comments!
          </text>
          <spacer size="small" />
          <button onPress={() => webView.mount()} size="large">
            Play Today's Challenge!
          </button>
        </vstack>
      </vstack>
    );
  },
});

export default Devvit;

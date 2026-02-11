/** Message from Devvit to the web view. */
export type DevvitMessage =
  | {
      type: 'initialData';
      data: {
        username: string;
        highScore: number;
        streak: number;
        rank: number;       // -1 means unranked
      };
    }
  | {
      type: 'gameOverResult';
      data: {
        newHighScore: boolean;
        personalBest: number;
        streak: number;
        rank: number;       // -1 means unranked
        postLeaderboard: { member: string; score: number }[];
        globalLeaderboard: { member: string; score: number }[];
        dailyLeaderboard: { member: string; score: number }[];
      };
    };

/** Message from the web view to Devvit. */
export type WebViewMessage =
  | { type: 'webViewReady' }
  | { type: 'gameOver'; data: { score: number; height: number; objects: number } };

/**
 * Web view MessageEvent listener data type. The Devvit API wraps all messages
 * from Blocks to the web view.
 */
export type DevvitSystemMessage = {
  data: { message: DevvitMessage };
  /** Reserved type for messages sent via `context.ui.webView.postMessage`. */
  type?: 'devvit-message' | string;
};

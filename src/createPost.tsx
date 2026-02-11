import { Devvit } from '@devvit/public-api';

Devvit.addMenuItem({
  label: 'Create Tower Stacker Game',
  location: 'subreddit',
  onPress: async (_event, context) => {
    const { reddit, ui } = context;
    const subreddit = await reddit.getCurrentSubreddit();
    const post = await reddit.submitPost({
      title: 'Tower Stacker - Build the tallest tower!',
      subredditName: subreddit.name,
      preview: (
        <vstack height="100%" width="100%" alignment="middle center">
          <text size="large" weight="bold">
            Loading Tower Stacker...
          </text>
        </vstack>
      ),
    });
    ui.showToast({ text: 'Tower Stacker game created!' });
    ui.navigateTo(post);
  },
});

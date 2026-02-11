# Tower Stacker — Devvit Reddit App

A PS2-inspired 3D tower-building game embedded in Reddit posts via Devvit.

Pick up random objects scattered on the floor, drag them above the tower, and drop them to build the tallest, most stable structure before time runs out!

## Project Structure

```
├── devvit.yaml              # Devvit app config
├── package.json             # Devvit dependencies
├── tsconfig.json            # Devvit TypeScript config
├── src/                     # Devvit server-side code
│   ├── main.tsx             # Custom post type + webview handler
│   ├── createPost.tsx       # Menu item to create game posts
│   └── message.ts           # Message types (Devvit ↔ webview)
├── game/                    # Webview game source (React + Three.js)
│   ├── package.json
│   ├── vite.config.ts       # Builds to ../webroot/
│   ├── index.html
│   ├── App.tsx              # Main game controller
│   ├── types.ts
│   ├── components/
│   │   ├── GameScene.tsx    # 3D scene (floor objects, physics, cosmetics)
│   │   ├── PhysicsObject.tsx
│   │   └── CrumbleEffects.tsx
│   └── services/
│       ├── audioService.ts  # Synth music & SFX
│       ├── physicsStore.ts  # Shared physics state
│       └── objectGenerator.ts # Random object library
└── webroot/                 # Built game output (git-ignored)
```

## Development

### Game (standalone)

```bash
cd game
npm install
npm run dev
```

Opens at http://localhost:3000. The game works standalone for development.

### Build for Devvit

```bash
# Install Devvit dependencies
npm install

# Build the game webview
npm run build:game

# Upload to Devvit
devvit upload
```

## How to Play

1. **Pick up** — Click any glowing object on the floor to grab it
2. **Position** — Move your mouse to position the ghost preview above the tower
3. **Drop** — Click to release the object; it falls with physics
4. **Stack** — Build as high as possible in 5 minutes!
5. **Cancel** — Right-click or press Escape to put an object back

## Scoring

- **Stacking**: +25 per object placed
- **Height**: tower height × 10
- **Stability**: survive 10s without crumbling for bonus (×150 per object)
- **Ozone Bonus**: +500 for reaching 30m height
- **Crumble Penalty**: -100 when the tower collapses

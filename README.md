# fewer-pixels

[![Claude Code](https://img.shields.io/badge/Claude_Code-plugin-d97757)](https://code.claude.com/docs/en/plugins/install)
[![CI](https://github.com/pyyupsk/fewer-pixels/actions/workflows/ci.yml/badge.svg)](https://github.com/pyyupsk/fewer-pixels/actions/workflows/ci.yml)
[![Node](https://img.shields.io/badge/Node-%3E%3D20.11-5fa04e?logo=nodedotjs&logoColor=white)](https://nodejs.org)
[![License](https://img.shields.io/github/license/pyyupsk/fewer-pixels)](https://github.com/pyyupsk/fewer-pixels/blob/main/LICENSE)

A Claude Code plugin that shrinks large images before Claude sees them, so each one uses fewer tokens.

[📊 Test results](#does-claude-miss-more) · [🐛 Issues](https://github.com/pyyupsk/fewer-pixels/issues)

## Features

- 🪙 58% fewer tokens for a 2000x1200 image, with the same defects found in our test
- 📸 Works on image files that Claude reads and on screenshots from MCP servers
- 🖼️ PNG, JPEG and WebP, with transparency kept and phone photos turned upright
- 🔍 Claude can still cut out a small area at full size when it needs detail
- 🔒 Your files never change, and the token record stays on your computer
- 🛟 If anything fails, Claude gets the original image
- 📈 `/fewer-pixels:saved` shows the tokens you saved, day by day

## Install

You need [Git](https://git-scm.com) and [Node.js](https://nodejs.org) 20.11 or later, with npm. Claude Code does not include them. You do not need a GitHub account.

```sh
claude plugin marketplace add pyyupsk/fewer-pixels
claude plugin install fewer-pixels@fewer-pixels
```

Then start a new Claude Code session. The install also downloads [sharp](https://sharp.pixelplumbing.com), the library that resizes the images, about 20 MB in total.

To update it:

```sh
claude plugin marketplace update fewer-pixels
claude plugin update fewer-pixels@fewer-pixels
```

To remove it:

```sh
claude plugin uninstall fewer-pixels@fewer-pixels
```

## Usage

There is nothing to set up. Ask Claude to look at an image as you usually do:

```text
Look at screenshot.png. Is anything out of line?
```

To see what you saved, type `/fewer-pixels:saved`:

| Day        | Images | Tokens before | Tokens after | Saved       |
| ---------- | ------ | ------------- | ------------ | ----------- |
| 2026-12-25 | 3      | 9,752         | 4,324        | 5,428 (56%) |
| Total      | 3      | 9,752         | 4,324        | 5,428 (56%) |

The numbers come from the image sizes, not from your bill. They count each image once, and they do not subtract the areas that Claude cuts out later.

## Does Claude miss more?

Not in our test. We drew pages of cards with six planted defects in each image, such as a typo or a card out of line. Then we asked Claude Opus to find them, with and without the plugin.

| Page                 | 2000x1200, 3,096 tokens | 1280x768, 1,288 tokens |
| -------------------- | ----------------------- | ---------------------- |
| 12 cards             | 36 of 36                | 36 of 36               |
| 30 cards             | 36 of 36                | 36 of 36               |
| 80 cards, small text | 36 of 36                | 36 of 36               |

There were no false alarms. Below 1280 px Claude did miss some: on the page with 80 cards, it found 32 of 36 at 896 px and 14 of 36 at 448 px.

Long, narrow images are different. We asked Claude to copy 5-digit numbers from tall phone pages with 12 px and 14 px text. When the shrunk image was 192 px wide or more, Opus and Haiku read every number. At 170 px and below they made mistakes, and at 125 px Opus read 143 of 178. The plugin leaves such images at full size.

The images are clean and generated, and the prompt names the kinds of defect. The test does not measure how well Claude judges photos or visual style.

## Limits

- Images that you paste into the chat stay as they are, because Claude Code does not let a plugin replace them. To shrink one, save it and give Claude the file path
- The hook also starts after each MCP call that returns no image, which adds a short Node.js start to that call
- Long, narrow images stay as they are when the short edge would go below 192 px, such as a full-page phone screenshot of 195x2000
- No GIF
- CI runs the tests on Linux, macOS and Windows. Inside Claude Code itself, we have tried it only on Linux

## Development

```sh
npm install
npm test
npm run typecheck
npm run lint
npm run format:check
```

To try your copy, run `claude --plugin-dir ./plugin`.

`npm run bench` repeats the test above. It needs `ffmpeg`, and it asks Claude 36 times, so it uses your plan or API credit.

## Why?

Claude counts an image by its size: one token for each 28x28 px patch. Claude Code already shrinks an image to 2000 px on its long edge, and it has no documented setting to go lower. This plugin goes to 1280 px, because that was the smallest size we tested where Claude missed nothing.

## License

[MIT](https://github.com/pyyupsk/fewer-pixels/blob/main/LICENSE) License © 2026 [Pongsakorn Thipayanate](https://github.com/pyyupsk)

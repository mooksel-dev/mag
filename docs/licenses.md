# Licenses

mag is under the [MIT license](../LICENSE). The app contains these packages, and what they depend on:

| Package | What for | License |
|---|---|---|
| [Electron](https://github.com/electron/electron) | the app itself; it contains Chromium and Node.js | MIT, and those of its parts |
| [React](https://github.com/facebook/react) | the window | MIT |
| [xterm.js](https://github.com/xtermjs/xterm.js) | the terminal | MIT |
| [node-pty](https://github.com/microsoft/node-pty) | runs `claude` in a terminal | MIT |
| [Mermaid](https://github.com/mermaid-js/mermaid) | diagrams | MIT |
| [highlight.js](https://github.com/highlightjs/highlight.js) | code in the colours of its language | BSD-3-Clause |
| [Lucide](https://github.com/lucide-icons/lucide) | the icons | ISC |
| [electron-updater](https://github.com/electron-userland/electron-builder) | updates | MIT |

The whole list, with the text of every license, is made with each build (`scripts/licenses.mjs`). It is in the app, under
`mag.app/Contents/Resources`: `THIRD-PARTY-LICENSES.txt`, and `LICENSES.chromium.html` for what Chromium contains. It is also
attached to each release. A build fails when a package comes with a license that is not on the script's list.

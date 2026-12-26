# mag.mooksel.dev

One static page: what mag is and where to download it. No build, no scripts, no requests to anywhere else.

    python3 -m http.server 4848 --directory site/public

- `public/index.html`, `public/style.css`: the page. It follows the system's light or dark theme.
- `public/_headers`: headers for Cloudflare Pages. The policy allows only the page's own pictures and styles, so a script
  or a font from elsewhere will not load.
- The download buttons lead to `releases/latest/download/mag-mac-arm64.dmg` and `mag-mac-x64.dmg`. A new release needs no
  change here as long as its files keep these names.
- The page promises only what the app does. When the app changes, check the text against the main README.

## Pictures

They show the real app over an invented workspace, with a stand-in for `claude`: no model, no account, no network.

    node site/shots/shoot.mjs "/Applications/mag.app/Contents/MacOS/mag"

It takes about ten seconds and writes `public/img/mag-*-{light,dark}.webp`. It opens mag out of sight, with a data folder
of its own, so a mag that is open is left alone. Then look at the pictures: when a size changed, `width` and `height` in
`index.html` change with it.

- `shots/seed.mjs`: the workspace. Everything in it is made up; nothing real goes in.
- `shots/script.mjs`: what the sessions say and do.
- `shots/card.html`: the picture shown when the page is shared. Open it at 1200×630 and save it as
  `public/img/mag-claude-code-workspace-card.png`.

## Going live

Cloudflare Pages deploys `main` through its GitHub app: root directory `site`, no build command, output `public`. There
are no keys in the repository.

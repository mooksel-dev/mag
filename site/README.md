# mag.mooksel.dev

Two static pages, with no build, no JavaScript and no requests to other sites. From the repository's root:

    python3 -m http.server 4848 --bind 127.0.0.1 --directory site/public

- [Home](http://127.0.0.1:4848/) (`public/index.html`) says what mag does and where to download it.
  [The session guide](http://127.0.0.1:4848/sessions.html) (`public/sessions.html`) follows work in an invented map shop.
- `public/style.css` follows the system's light or dark theme. Check both pages in both themes and on a narrow screen.
  The content security policy in each page allows only pictures and styles from this site. The JSON-LD names the site,
  each page and its main picture. It is data, never run.
- `public/robots.txt` points to `public/sitemap.xml`. Keep the page addresses there, the canonical links and the
  sharing links in agreement. The sitemap lists the light pictures. Keep `404.html` out of it.
- The buttons always get the latest stable release, `mag-mac-arm64.dmg` and `mag-mac-x64.dmg`. The pictures and
  session guide show `main`, which can be ahead of it. Check the words against the README and the last release tag,
  including the first start, when either changes.

## Pictures

Take them on macOS from the code you have checked out. After `pnpm install`:

    pnpm run build && node site/shots/shoot.mjs

To take them from a packaged build, give the script the path to its executable as the first argument.

The script opens mag out of sight with its own temporary workspace and data folder, and a stand-in for `claude`.
It writes the light and dark WebP pictures and the 1200×630 PNG for sharing to `public/img`. Look at them before you
commit. When the sizes change, update `width` and `height` in the HTML, including the narrow sources. They are in CSS
pixels, half the size of the WebP files.

- `shots/seed.mjs` makes the workspace. Everything in it is made up.
- `shots/script.mjs` says what the sessions do.
- `shots/card.html` lays out the picture shown when a link is shared.

## Going live

`.github/workflows/site.yml` puts `public` on GitHub Pages when it changes on `main`, and after a release. It first asks
for both downloads the page links to and publishes nothing while one of them is missing. The domain is set in the
repository's Pages settings.

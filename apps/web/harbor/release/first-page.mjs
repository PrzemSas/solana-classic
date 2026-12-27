import { readFileSync, writeFileSync } from 'node:fs'
export default function writeFirstPage() {
  const html = readFileSync(new URL('../dist/index.html', import.meta.url), 'utf8')
  const title = 'Validator #2’s first block | Solana Classic'
  const blurb =
    'Add your name to the public register for validator #2’s first block on Solana Classic. Free, no wallet needed.'
  writeFileSync(
    new URL('../dist/first.html', import.meta.url),
    html
      .replace(/<meta\s+name="description"[^>]*>/, '<meta name="description" content="' + blurb + '">')
      .replace(
        '<title>Solana Classic</title>',
        '<title>' +
          title +
          '</title>\n    <meta property="og:title" content="' +
          title +
          '">\n    <meta property="og:description" content="' +
          blurb +
          '">\n    <meta name="twitter:card" content="summary_large_image">\n    <meta property="og:image" content="https://solanaclassic.io/monument.png">',
      )
      .replace(
        /<div id="root">[\s\S]*?<\/div>/,
        '<div id="root"><p>Opening the first block register…</p></div>',
      ),
  )
}

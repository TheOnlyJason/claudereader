# Reader

A personal light novel reader laid out like a chat app: each novel is a conversation in the sidebar, each chapter is a message.

It runs in two ways, each with its own library:

- **Online:** a private website. The library is in Supabase and downloads run on GitHub, so nothing is kept on your computer.
- **On this computer:** `python3 start.py`. The library is in your browser.

## Online

Set up once:

1. **Website:** GitHub repository → Settings → Pages → Deploy from a branch → `claude/serene-newton-bc2lx4`, `/ (root)`. It appears at <https://theonlyjason.github.io/claudereader/>.
2. **Private link:** the site has no password. Opening `https://theonlyjason.github.io/claudereader/#key=…` once signs a device in, and Settings → Copy private link gives it to you again. The key is the password of the only Supabase account, `owner@reader.invalid`; change that password to make old links stop working for new sign-ins.
3. **Downloads:** make a [fine-grained GitHub token](https://github.com/settings/personal-access-tokens/new) for this repository only, with the Actions permission set to Read and write. Save it in Supabase → Edge Functions → Secrets as `GH_TOKEN`. When it expires, replace it there.

Paste a link and press Enter. You can close the page; the novel is added the next time you open the reader. Some sites block requests from cloud servers. For those, download with `start.py`, then move the novel over with Settings → Save backup and Restore.

This repository is public, but it only holds the code. Supabase pauses free projects after about a week without use; resume it from its dashboard.

## On this computer

On Linux, with Python 3.9 or newer:

```bash
python3 start.py
```

The first run sets up the downloader ([lightnovel-crawler](https://github.com/lncrawl/lightnovel-crawler)) in `.venv`; after that it opens straight away. Leave it running while you read.

- **From the web:** paste the link to a novel's main page (the one listing its chapters) and press Enter. Later, use the novel's menu → Check for new chapters.
- **From a file:** drop in an EPUB or TXT file, or type a name and paste chapters into the box.
- **Add chapters:** open the novel, then paste a chapter, or press **+** (or drop a file) to append another volume.
- **Read on:** keep scrolling, or press Enter in the empty box for the next chapter. Settings can turn off the text appearing as you scroll and the automatic next chapter.
- **Jump:** type a chapter number or part of a title, or use the chapter button in the box.
- **Shortcuts:** Ctrl/Cmd+K finds a novel, Ctrl/Cmd+B toggles the sidebar.

Your place in each novel is saved as you scroll.

You can also open `index.html` directly. Everything works except downloading from links, and it has its own separate library.

### Sites

The crawler has support for hundreds of sites. For any other site it guesses the page layout, and the reader tells you when it did, because chapters can be missing. Sites that need a login, block crawlers or sell chapters may not work. If a site that used to work stops, get a newer crawler:

```bash
python3 start.py --update
```

This is for personal copies of things you have legitimate access to; check a site's terms.

## Backups

Settings → Library backup saves everything to one file, and restores it in either version. On this computer the library is in the browser's storage, so clearing site data deletes it.

## Code

- `start.py`: local server that runs downloads; only reachable from this computer
- `crawl.py`: runs lightnovel-crawler, with a fix for unsupported sites
- `import.js`: EPUB, TXT and paste parsing, and HTML clean-up
- `app.js`: interface
- `store.js`: saves the library in the browser or in Supabase
- `worker.py`, `.github/workflows/download.yml`: the online downloader
- `supabase/functions/`: starts online downloads and receives their results
- `vendor/`: the Supabase client library (MIT)
- `fonts/`: Source Serif 4 (SIL Open Font License)

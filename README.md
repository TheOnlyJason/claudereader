# Reader

A personal light novel reader laid out like a chat app: each novel is a conversation in the sidebar, each chapter is a message.

## Use it

On Linux, with Python 3.9 or newer:

```bash
python3 start.py
```

The first run sets up the downloader ([lightnovel-crawler](https://github.com/lncrawl/lightnovel-crawler)) in `.venv`; after that it opens straight away. Leave it running while you read.

- **From the web:** paste the link to a novel's main page (the one listing its chapters) and press Enter. Later, use the novel's menu → Check for new chapters.
- **From a file:** drop in an EPUB or TXT file, or type a name and paste chapters into the box.
- **Add chapters:** open the novel, then paste a chapter, or press **+** (or drop a file) to append another volume.
- **Read on:** press Enter in the empty box for the next chapter.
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

## Where the library lives

Everything is stored in the browser you use (IndexedDB), so clearing its site data deletes the library, and another browser or device starts empty. Settings → Library backup saves everything to one file and restores it elsewhere.

## Code

- `start.py`: local server that runs downloads; only reachable from this computer
- `crawl.py`: runs lightnovel-crawler, with a fix for unsupported sites
- `import.js`: EPUB, TXT and paste parsing, and HTML clean-up
- `app.js`: storage and interface
- `fonts/`: Source Serif 4 (SIL Open Font License)

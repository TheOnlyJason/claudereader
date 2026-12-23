# Reader

A personal light novel reader laid out like a chat app: each novel is a conversation in the sidebar, each chapter is a message.

## Use it

Open `index.html` in a current Chrome, Edge, Firefox or Safari. There is nothing to install or build, and no server.

- **Add a novel:** drop in an EPUB or TXT file, or type a name and paste chapters into the box.
- **Add chapters:** open the novel, then paste a chapter, or press **+** (or drop a file) to append another volume.
- **From the web:** download the novel as an EPUB with [lightnovel-crawler](https://github.com/lncrawl/lightnovel-crawler), then drop it in:

  ```bash
  lncrawl crawl "https://example.com/novel/page" -f epub --all
  ```

  For new chapters, make a new EPUB, open the novel here and add it. Chapters you already have are skipped.
- **Read on:** press Enter in the empty box for the next chapter.
- **Jump:** type a chapter number or part of a title, or use the chapter button in the box.
- **Shortcuts:** Ctrl/Cmd+K finds a novel, Ctrl/Cmd+B toggles the sidebar.

Your place in each novel is saved as you scroll.

## Where the library lives

Everything is stored in the browser you use (IndexedDB), so clearing its site data deletes the library, and another browser or device starts empty. Settings → Library backup saves everything to one file and restores it elsewhere.

## Code

- `import.js`: EPUB, TXT and paste parsing, and HTML clean-up
- `app.js`: storage and interface
- `fonts/`: Source Serif 4 (SIL Open Font License)

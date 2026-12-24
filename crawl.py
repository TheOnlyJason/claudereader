"""Runs lightnovel-crawler for start.py, with guessing turned on for sites it has no crawler for."""
import atexit
import json
import os
import sys
from collections import Counter
from pathlib import Path

from lncrawl.context import ctx
from lncrawl.templates.generic import GenericCrawler


def common_ancestor(self, anchors):
    # Replaces a loop that never ends in lightnovel-crawler 4.14: it waits for a None
    # parent, but the page wrapper returns an empty object instead. It also compared
    # throwaway wrappers rather than the elements they wrap.
    chains = []
    for anchor in anchors[:40]:
        chain, node = [], anchor
        while node is not None and node.tag is not None:
            chain.append(node)
            node = node.parent
        chains.append(chain[::-1])
    found = None
    for level in zip(*chains):
        if any(n.tag is not level[0].tag for n in level):
            break
        found = level[0]
    # The caller caches by id(), so an element must keep one wrapper for the whole run.
    seen = self.__dict__.setdefault('_reader_ancestors', {})
    return found and seen.setdefault(id(found.tag), found)


GenericCrawler._ancestor = common_ancestor


def skip_known(exchange):
    # The online downloader starts from an empty disk each time. `exchange` holds the titles
    # already in the library, and is replaced by the novel's full list of titles in order.
    have = Counter(json.loads(exchange.read_text(encoding='utf-8')))

    def missing(novel_id, **_):
        ids, titles = [], []
        for chapter in ctx.chapters.list(novel_id=novel_id):
            title = ' '.join(chapter.title.split())
            titles.append(title)
            if have[title]:
                have[title] -= 1
            else:
                ids.append(chapter.id)
        exchange.write_text(json.dumps(titles), encoding='utf-8')
        if titles and not ids:
            print('reader: nothing new', flush=True)
        return ids

    ctx.chapters.list_ids = missing

def report_empty():
    # The crawler skips chapters without text, such as paid ones, and says nothing.
    empty = []
    original = ctx.crawler._chapter_came_back_empty

    def noted(chapter, *args, **kwargs):
        empty.append((chapter.serial, chapter.title))
        return original(chapter, *args, **kwargs)

    def report():
        if empty:
            print('reader: empty', json.dumps([len(empty), min(empty)[1]]), flush=True)

    ctx.crawler._chapter_came_back_empty = noted
    atexit.register(report)


if __name__ == '__main__':
    from lncrawl import main

    report_empty()
    if os.environ.get('READER_EXCHANGE'):
        skip_known(Path(os.environ['READER_EXCHANGE']))
    ctx.config.crawler.generic_fallback = True
    sys.argv = ['lncrawl', 'crawl', '--noin', '--all', '-f', 'epub', '--', sys.argv[1]]
    main()

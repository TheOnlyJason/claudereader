"""Runs lightnovel-crawler for start.py, with guessing turned on for sites it has no crawler for."""
import sys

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

if __name__ == '__main__':
    from lncrawl import main

    ctx.config.crawler.generic_fallback = True
    sys.argv = ['lncrawl', 'crawl', '--noin', '--all', '-f', 'epub', '--', sys.argv[1]]
    main()

import { useCallback, useEffect, useState, type UIEvent } from 'react';

export interface VirtualRows {
  ref: (node: HTMLDivElement | null) => void;
  start: number;
  end: number;
  totalHeight: number;
  onScroll: (event: UIEvent<HTMLDivElement>) => void;
  scrollToIndex: (index: number, align?: 'nearest' | 'start' | 'center' | 'end') => void;
  viewportHeight: number;
  scrollTop: number;
}

/**
 * Minimal fixed-height virtualizer: renders only the rows that fit in the viewport
 * (+overscan). Uses a callback ref so it re-measures whenever the scroll container
 * is replaced (splitting the view, switching tabs, remounting a pane).
 */
export function useVirtualRows(count: number, rowHeight: number, overscan = 10, offset = 0): VirtualRows {
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);

  const ref = useCallback((node: HTMLDivElement | null) => {
    setElement(node);
    setScrollTop(node?.scrollTop ?? 0);
  }, []);

  useEffect(() => {
    if (!element) return;
    const measure = () => setViewportHeight(element.clientHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);

  const start = Math.max(0, Math.floor(Math.max(0, scrollTop - offset) / rowHeight) - overscan);
  const end = Math.min(count, Math.ceil((Math.max(0, scrollTop - offset) + (viewportHeight || 600)) / rowHeight) + overscan);

  const onScroll = useCallback((event: UIEvent<HTMLDivElement>) => {
    setScrollTop(event.currentTarget.scrollTop);
  }, []);

  const scrollToIndex = useCallback(
    (index: number, align: 'nearest' | 'start' | 'center' | 'end' = 'nearest') => {
      if (!element) return;
      const top = offset + index * rowHeight;
      const bottom = top + rowHeight;
      const viewTop = element.scrollTop;
      const viewBottom = viewTop + element.clientHeight;
      let target = viewTop;
      if (align === 'center') target = top - element.clientHeight / 2 + rowHeight / 2;
      else if (align === 'start') target = top - rowHeight * 2;
      else if (align === 'end') target = bottom - element.clientHeight + rowHeight * 2;
      else if (top < viewTop) target = top - rowHeight;
      else if (bottom > viewBottom) target = bottom - element.clientHeight + rowHeight;
      else return;
      element.scrollTo({ top: Math.max(0, target) });
    },
    [element, rowHeight],
  );

  return { ref, start, end, totalHeight: count * rowHeight, onScroll, scrollToIndex, viewportHeight, scrollTop };
}

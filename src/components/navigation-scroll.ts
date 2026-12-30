import { useLayoutEffect, useRef, type KeyboardEvent, type WheelEvent } from 'react';

export function useRevealCurrent<T extends HTMLElement>(selection: string | null) {
  const viewport = useRef<HTMLDivElement>(null);
  const current = useRef<T>(null);

  useLayoutEffect(() => {
    const container = viewport.current;
    const item = current.current;
    if (!container || !item) return;

    const reveal = () => item.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    reveal();
    // Follow layout shifts only while the user hasn't scrolled away from the selection.
    let following = true;
    const onScroll = () => {
      const strip = container.getBoundingClientRect();
      const tab = item.getBoundingClientRect();
      following = tab.left >= strip.left - 1 && tab.right <= strip.right + 1;
    };
    container.addEventListener('scroll', onScroll);
    const observer = new ResizeObserver((entries) => {
      if (following || entries.some(({ target }) => target === container || target === item)) reveal();
    });
    observer.observe(container);
    observer.observe(item);
    // Earlier tabs can move this item without changing its own size.
    for (let sibling = item.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
      observer.observe(sibling);
    }
    return () => {
      observer.disconnect();
      container.removeEventListener('scroll', onScroll);
    };
  }, [selection]);

  return { viewport, current };
}

export function scrollHorizontally(event: WheelEvent) {
  if (!event.deltaX && !event.shiftKey && !event.ctrlKey) {
    event.currentTarget.scrollLeft += event.deltaY;
  }
}

// Let the focused button handle Enter before the canvas properties shortcut.
export function handleNavigationKey(event: KeyboardEvent) {
  if (event.key === 'Enter') event.stopPropagation();
}

// The History API does not emit hashchange. Explicit selections can share
// a scroll position at the end of the article, even when reselecting a hash.
export const HEADING_SELECTED = 'anydocs:heading-selected';

export function currentHeadingId() {
  const hash = window.location.hash.slice(1);
  try {
    return decodeURIComponent(hash);
  } catch {
    return hash;
  }
}

export function samePageHeading(href: string): HTMLElement | null {
  const { origin, pathname, search } = window.location;
  const path = (value: string) => value.replace(/\/$/, '');
  try {
    const url = new URL(href, window.location.href);
    if (url.origin !== origin || path(url.pathname) !== path(pathname) || url.search !== search || !url.hash) {
      return null;
    }
    const target = document.getElementById(decodeURIComponent(url.hash.slice(1)));
    return target?.matches('h1, h2, h3, h4, h5, h6') ? target : null;
  } catch {
    return null;
  }
}

export function selectHeading(target: HTMLElement, focus = false) {
  const { id } = target;
  if (currentHeadingId() !== id) {
    window.history.pushState(null, '', '#' + encodeURIComponent(id));
  }
  window.dispatchEvent(new Event(HEADING_SELECTED));
  if (focus) {
    if (!target.hasAttribute('tabindex')) {
      target.tabIndex = -1;
      target.addEventListener('blur', () => target.removeAttribute('tabindex'), { once: true });
    }
    target.focus({ preventScroll: true });
  }
  target.scrollIntoView({
    behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    block: 'start',
  });
}

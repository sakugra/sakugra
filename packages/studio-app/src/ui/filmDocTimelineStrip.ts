import { editEventSpan, type FilmDoc } from '@sakugra/contracts';

export function filmDocTimelineStrip(film: FilmDoc, frame: number, seek: (frame: number) => void): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'film-doc-timeline');
  svg.setAttribute('viewBox', '0 0 400 62');
  svg.setAttribute('aria-label', 'Visual silence and caption timeline');
  const width = 300;
  const start = 96;
  const duration = film.header.durationFrames;
  const x = (at: number) => start + at / duration * width;
  const make = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>) => {
    const el = document.createElementNS(svg.namespaceURI, tag) as SVGElementTagNameMap[K];
    for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
    return el;
  };
  const rows = [
    { title: 'Silence', spans: (film.lanes.edit?.events ?? []).map((event) => ({ label: event.kind.replaceAll('_', ' '), frames: editEventSpan(event) })) },
    { title: 'Captions', spans: (film.lanes.edit?.captions ?? []).map((cue) => ({ label: cue.text, frames: [cue.fromFrame, cue.toFrame] })) },
  ];
  for (const [index, { title, spans }] of rows.entries()) {
    const y = index * 28 + 5;
    const label = make('text', { x: 6, y: y + 15 });
    label.textContent = title;
    svg.append(label, make('rect', { x: start, y, width, height: 20, class: 'film-doc-track-bg' }));
    for (const { label, frames: [from, to] } of spans) {
      const clip = make('rect', {
        x: x(from), y, width: Math.max(1.5, x(to + 1) - x(from)), height: 20,
        class: index === 0 ? 'film-doc-silence-span' : 'film-doc-caption-span',
        role: 'button', tabindex: 0, 'aria-label': `${label} · frames ${from}–${to}`,
      });
      clip.addEventListener('click', () => seek(from));
      clip.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); seek(from); }
      });
      const tooltip = make('title', {});
      tooltip.textContent = `${label} · ${from}–${to}`;
      clip.append(tooltip);
      svg.append(clip);
    }
  }
  const cursor = x(frame + 0.5);
  svg.append(make('line', { x1: cursor, x2: cursor, y1: 1, y2: 59, class: 'film-doc-playhead' }));
  return svg;
}

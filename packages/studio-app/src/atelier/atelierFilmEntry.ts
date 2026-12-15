import { createFilmDocEditorPanel } from '../ui/filmDocEditor.ts';

const host = document.querySelector<HTMLElement>('[data-atelier-film]');
const config = document.getElementById('atelier-cfg');
if (host && config) {
  host.addEventListener('toggle', () => {
    if (!host.hasAttribute('open') || host.querySelector('[data-film-doc-editor]')) return;
    const { token } = JSON.parse(config.textContent ?? '{}');
    host.append(createFilmDocEditorPanel({ token: () => token }));
  });
}

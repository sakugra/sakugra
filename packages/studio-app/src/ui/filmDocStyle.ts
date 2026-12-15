export const FILM_DOC_EDITOR_CSS = `
.film-doc-host{grid-column:1/-1;min-width:0;min-height:0;overflow:auto}
.film-doc-host[hidden],.ws-stage > .stg-pane[hidden],.film-doc-editor [hidden]{display:none}
.film-doc-editor{--film-rag:#F7F3EA;--film-ink:#141311;--film-cobalt:#1E3F73;--film-verm:#D6361F;
  background:var(--film-rag);color:var(--film-ink);padding:clamp(10px,2vw,24px);font:15px/1.45 system-ui,sans-serif;min-width:0}
.film-doc-editor h2,.film-doc-editor h3{color:var(--film-ink);font-family:Georgia,serif;font-weight:500;margin:.5rem 0}
.film-doc-editor h2{font-size:1.65rem}
.film-doc-editor h3{font-size:1.2rem}
.film-doc-editor [role=status]{margin:.25em 0;overflow-wrap:anywhere}
.film-doc-editor button,.film-doc-editor select,.film-doc-editor input,.film-doc-editor textarea{
  max-width:100%;min-width:0;background:var(--film-rag);color:var(--film-ink);border:1px solid #716d65;
  border-radius:0;font:inherit;margin:0;padding:.35rem .5rem;height:auto;min-height:44px}
.film-doc-editor button[aria-pressed=true]{background:var(--film-cobalt);color:var(--film-rag)}
.film-doc-editor button:disabled{opacity:.55}
.film-doc-editor :focus-visible{outline:2px solid var(--film-cobalt);outline-offset:2px}
.film-doc-editor input[type=range]{accent-color:var(--film-cobalt);flex:1;min-width:70px}
.film-doc-editor input[type=number]{width:7ch}
.film-doc-editor input[type=checkbox]{accent-color:var(--film-cobalt);width:1.25em;min-height:1.25em}
.film-doc-editor textarea{width:100%;font-family:monospace}
.film-doc-editor fieldset,.film-doc-editor details{border:1px solid #aaa297;margin:6px 0;padding:.45rem .6rem;min-width:0}
.film-doc-editor legend{color:var(--film-cobalt);overflow-wrap:anywhere}
.film-doc-editor summary{cursor:pointer;min-height:30px}
.film-doc-editor .film-doc-row{display:flex;gap:.4rem;flex-wrap:wrap;align-items:end;margin:.4rem 0}
.film-doc-field{display:grid;grid-template-rows:auto auto;gap:.2rem;min-width:0;max-width:100%;color:var(--film-ink)}
.film-doc-field span{font-size:.85em;overflow-wrap:anywhere}
.film-doc-layout{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1rem}
.film-doc-layout > *{min-width:0}
.film-doc-tree,.film-doc-strip{display:grid;gap:.3rem;margin:.45rem 0;min-width:0}
.film-doc-tree button{text-align:left;overflow-wrap:anywhere}
.film-doc-stage{display:grid;place-items:center;background:var(--film-ink);min-height:80px;margin:.5rem 0}
.film-doc-stage img{display:block;max-width:100%;width:auto;height:auto;max-height:min(52vh,510px);
  image-rendering:pixelated;cursor:move;touch-action:none;color:var(--film-rag)}
.film-doc-stage img:not([src]){visibility:hidden}
.film-doc-graph{width:100%;max-width:560px;display:block;border:1px solid #aaa297;touch-action:none;scroll-margin-block:96px}
.film-doc-axis{stroke:#aaa297;stroke-width:1}
.film-doc-curve{fill:none;stroke:var(--film-cobalt);stroke-width:2}
.film-doc-handle{fill:var(--film-verm);cursor:grab;stroke:var(--film-rag);stroke-width:1;scroll-margin-block:96px}
.film-doc-timeline{display:block;width:100%;font:14px system-ui,sans-serif;fill:var(--film-ink)}
.film-doc-track-bg{fill:#EFE9DC;stroke:#aaa297}
.film-doc-silence-span{fill:var(--film-ink);cursor:pointer}
.film-doc-caption-span{fill:var(--film-cobalt);cursor:pointer}
.film-doc-playhead{stroke:var(--film-verm);stroke-width:1.5;pointer-events:none}
@media(max-width:820px){.film-doc-layout{grid-template-columns:minmax(0,1fr)}}
`;

// A small, safe Markdown renderer for notes. Everything is escaped first, then a few
// patterns are turned into tags: headings, lists, checklists, quotes, bold, italics,
// strikethrough, inline code and http(s) links.

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function inline(s) {
  let t = esc(s);
  const codes = [];
  t = t.replace(/`([^`]+)`/g, (_, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000`; });
  t = t.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, txt, url) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${txt}</a>`);
  t = t.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, (_, p, url) => `${p}<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`);
  t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  t = t.replace(/(^|[^*\w])\*([^*\s](?:[^*]*[^*\s])?)\*(?![*\w])/g, '$1<em>$2</em>');
  t = t.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  t = t.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[+i]}</code>`);
  return t;
}

/** Renders note text. Checklist lines get checkboxes carrying data-line so clicks can toggle the source. */
export function renderMarkdown(src) {
  const lines = String(src || '').replace(/\r\n?/g, '\n').split('\n');
  let html = '', list = null, para = [];
  const flush = () => { if (para.length) { html += `<p>${para.map(inline).join('<br>')}</p>`; para = []; } };
  const close = () => { if (list) { html += `</${list === 'check' ? 'ul' : list}>`; list = null; } };
  const open = kind => { if (list !== kind) { close(); html += kind === 'check' ? '<ul class="md-checks">' : `<${kind}>`; list = kind; } };
  lines.forEach((line, idx) => {
    let m;
    if (!line.trim()) { flush(); close(); return; }
    if ((m = line.match(/^(#{1,3})\s+(.*)$/))) { flush(); close(); const h = m[1].length + 2; html += `<h${h}>${inline(m[2])}</h${h}>`; return; }
    if ((m = line.match(/^\s*[-*]\s+\[( |x|X)\]\s?(.*)$/))) {
      flush(); open('check');
      const on = m[1] !== ' ';
      html += `<li class="md-check${on ? ' done' : ''}"><input type="checkbox" data-line="${idx}"${on ? ' checked' : ''} aria-label="Tick item"><span>${inline(m[2])}</span></li>`;
      return;
    }
    if ((m = line.match(/^\s*[-*•]\s+(.*)$/))) { flush(); open('ul'); html += `<li>${inline(m[1])}</li>`; return; }
    if ((m = line.match(/^\s*\d+[.)]\s+(.*)$/))) { flush(); open('ol'); html += `<li>${inline(m[1])}</li>`; return; }
    if ((m = line.match(/^>\s?(.*)$/))) { flush(); close(); html += `<blockquote>${inline(m[1])}</blockquote>`; return; }
    if (/^(-{3,}|\*{3,})$/.test(line.trim())) { flush(); close(); html += '<hr>'; return; }
    close(); para.push(line);
  });
  flush(); close();
  return html;
}

/** Flips "[ ]" and "[x]" on one line of the source. */
export function toggleChecklistLine(src, idx) {
  const lines = String(src || '').replace(/\r\n?/g, '\n').split('\n');
  const l = lines[idx];
  if (l === undefined) return src;
  lines[idx] = l.replace(/\[( |x|X)\]/, (_, c) => (c === ' ' ? '[x]' : '[ ]'));
  return lines.join('\n');
}

/** Plain-text preview of note text (for compact lists). */
export function plainPreview(src, max = 160) {
  const t = String(src || '').replace(/^#{1,3}\s+/gm, '').replace(/^\s*[-*]\s+\[( |x|X)\]\s?/gm, '').replace(/[*`~>#]/g, '').replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max - 1) + '…' : t;
}

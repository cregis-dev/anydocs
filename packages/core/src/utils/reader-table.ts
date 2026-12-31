// A literal pipe requires 2n+1 backslashes to stay in its GFM cell.
// GFM consumes the last one inside code, but leaves the other n pairs.
// Decode once, after parsing, including legacy AnyDocs code breaks.
export function decodeTableCode(value: string) {
  return value.replace(/\\+/g, (run, offset) =>
    value[offset + run.length] === '|' ? run.slice(run.length / 2) : run,
  ).replace(/&#10;/g, '\n').replace(/&amp;(?=amp;|lt;|#10;)/g, '&');
}

// Work only on already-parsed GFM table children. Never evaluate raw HTML,
// attributes, or tag-like strings inside inline code or escaped text.
function html(token: unknown) {
  return token && typeof token === 'object' && 'type' in token && token.type === 'html' &&
    'value' in token ? token.value : undefined;
}

export function normalizeTableMarkup(children: unknown[]) {
  const stack: { start: number; tag: string }[] = [];
  const output: unknown[] = [];
  for (let index = 0; index < children.length; index++) {
    const child = children[index];
    const tag = html(child);
    if (tag === '<code>' && html(children[index + 1]) === '<br>' && html(children[index + 2]) === '</code>') {
      // A marked leading/trailing break has no surrounding pair of code
      // spans. Keep the break visible even with HTML rendering disabled.
      output.push({ type: 'text', value: '\n', data: { codeBreak: true } });
      index += 2;
    } else if (stack.length && tag === '</' + stack.at(-1)!.tag.slice(1)) {
      const { start } = stack.pop()!;
      const nested = output.splice(start);
      const type = tag === '</strong>' ? 'strong' : tag === '</del>' ? 'delete' : 'emphasis';
      output.push({ type, ...(tag === '</u>' ? { data: { hName: 'u' } } : {}), children: nested.slice(1) });
    } else {
      if (tag === '<u>' || tag === '<strong>' || tag === '<em>' || tag === '<del>') {
        stack.push({ start: output.length, tag });
      }
      output.push(child);
    }
  }
  return output;
}

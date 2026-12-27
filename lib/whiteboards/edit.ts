/**
 * Whiteboards as something a model can read and change.
 *
 * A board is a React Flow graph: coordinates, handles, styles. None of that is
 * worth a model's attention and all of it can be got wrong, so the tools speak
 * in SECTIONS (a frame and the notes in it) and the geometry is worked out here.
 * Only import: the templates' own layout, so a board the Copilot makes and one a
 * person starts from a template are the same shape.
 */
import {
  buildSections, noteHeight, stickyNode, STICKY_COLORS, STICKY_W, STICKY_H, GAP, PAD, HEAD,
  type BoardGraph, type BoardSection, type StickyColor,
} from './templates';

const rid = (p: string) => `${p}-${Math.random().toString(36).slice(2, 10)}`;
const text = (v: any, max = 400) => String(v ?? '').trim().slice(0, max);
const color = (v: any, fallback: StickyColor): StickyColor => (STICKY_COLORS.includes(v) ? v : fallback);
const num = (...v: any[]) => { for (const x of v) { const n = Number(x); if (x !== null && x !== undefined && x !== '' && Number.isFinite(n)) return n; } return 0; };

const kind = (n: any) => n?.type || 'box';
const isNote = (n: any) => kind(n) === 'sticky' || kind(n) === 'box';
const boxOf = (n: any) => ({
  x: num(n.position?.x), y: num(n.position?.y),
  w: num(n.style?.width, n.width, n.measured?.width, kind(n) === 'frame' ? 420 : STICKY_W),
  h: num(n.style?.height, n.height, n.measured?.height, kind(n) === 'frame' ? 300 : STICKY_H),
});
const holds = (frame: any, n: any) => {
  const f = boxOf(frame), b = boxOf(n), cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  return cx >= f.x && cx <= f.x + f.w && cy >= f.y && cy <= f.y + f.h;
};

/** Whatever a model sent as sections, made safe to lay out. */
export function cleanSections(raw: any): BoardSection[] {
  return (Array.isArray(raw) ? raw : []).slice(0, 12).map((s: any, i: number) => ({
    label: text(s?.label ?? s?.title, 80) || `Section ${i + 1}`,
    color: color(s?.color, STICKY_COLORS[i % 6]),
    notes: (Array.isArray(s?.notes) ? s.notes : []).slice(0, 30).map((n: any) => text(typeof n === 'object' ? n?.text : n)).filter(Boolean),
  }));
}

/** A board from sections: up to five across, then a new row. */
export function boardFrom(title: string, sections: BoardSection[], arrows = false): BoardGraph {
  const per = sections.length > 5 ? Math.ceil(sections.length / Math.ceil(sections.length / 4)) : 5;
  const rows: BoardSection[][] = [];
  for (let i = 0; i < sections.length; i += per) rows.push(sections.slice(i, i + per));
  return buildSections(title, [], rows, { arrows });
}

/** The board in words: which notes sit in which frame, with the ids an edit needs. */
export function outline(g: BoardGraph) {
  const nodes = g.nodes || [];
  const label = (n: any) => text(n?.data?.label, 1000);
  const frames = nodes.filter((n) => kind(n) === 'frame');
  const used = new Set<string>();
  const note = (n: any) => ({ id: n.id, text: label(n), ...(n.data?.color ? { color: n.data.color } : {}) });
  // Smallest frame first, so a note in a frame inside a frame belongs to the inner one.
  const bySize = [...frames].sort((a, b) => boxOf(a).w * boxOf(a).h - boxOf(b).w * boxOf(b).h);
  const inside = new Map<string, any[]>(frames.map((f) => [f.id, []]));
  for (const n of nodes.filter(isNote)) {
    const f = bySize.find((x) => holds(x, n));
    if (f) { inside.get(f.id)!.push(n); used.add(n.id); }
  }
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return {
    sections: frames.map((f) => ({ id: f.id, label: label(f), notes: inside.get(f.id)!.map(note) })),
    loose_notes: nodes.filter((n) => isNote(n) && !used.has(n.id)).map(note),
    texts: nodes.filter((n) => kind(n) === 'text').map((n) => ({ id: n.id, text: label(n) })),
    arrows: (g.edges || []).filter((e) => byId.has(e.source) && byId.has(e.target))
      .map((e) => ({ from: label(byId.get(e.source)), to: label(byId.get(e.target)) })),
  };
}

export interface BoardEdits {
  add_notes?: { section?: string; text: string; color?: string }[];
  edit_notes?: { id: string; text?: string; color?: string; section?: string }[];
  remove?: string[];
  add_sections?: any[];
}

/** Put a note in the first free place in a frame, making the frame taller when it is full. */
function place(nodes: any[], frame: any, note: any): any[] {
  const f = boxOf(frame);
  const h = boxOf(note).h;
  const per = Math.max(1, Math.floor((f.w - PAD * 2 + GAP) / (STICKY_W + GAP)));
  const taken = nodes.filter((n) => isNote(n) && n.id !== note.id && holds(frame, n)).map(boxOf);
  for (let i = 0; i < 400; i++) {
    const x = f.x + PAD + (i % per) * (STICKY_W + GAP);
    const y = f.y + HEAD + Math.floor(i / per) * (STICKY_H + GAP);
    if (taken.some((t) => x < t.x + t.w && x + STICKY_W > t.x && y < t.y + t.h && y + h > t.y)) continue;
    const grow = Math.max(0, y + h + PAD - (f.y + f.h));
    const bottom = f.y + f.h;
    const moved = nodes.filter((n) => n.id !== note.id).map((n) => {
      if (n.id === frame.id) return { ...n, height: undefined, measured: undefined, style: { ...n.style, width: f.w, height: f.h + grow } };
      // What sits below makes room, so a longer frame never covers the next row.
      return grow && num(n.position?.y) >= bottom ? { ...n, position: { ...n.position, y: num(n.position?.y) + grow } } : n;
    });
    return [...moved, { ...note, position: { x, y } }];
  }
  return [...nodes.filter((n) => n.id !== note.id), note];
}

/**
 * Apply edits and return the new graph. Throws on a section or note that does not
 * exist: an edit that quietly did nothing is reported to the person as done.
 */
export function applyEdits(g: BoardGraph, e: BoardEdits): BoardGraph {
  let nodes = [...(g.nodes || [])];
  let edges = [...(g.edges || [])];
  const frameFor = (ref: any) => {
    const r = text(ref, 200).toLowerCase();
    const f = nodes.find((n) => kind(n) === 'frame' && (n.id === ref || text(n.data?.label).toLowerCase() === r));
    if (!f) throw new Error(`No section "${ref}" on this board. Sections: ${nodes.filter((n) => kind(n) === 'frame').map((n) => n.data?.label).join(', ') || 'none'}.`);
    return f;
  };

  const drop = new Set((Array.isArray(e.remove) ? e.remove : []).map(String));
  for (const id of drop) if (!nodes.some((n) => n.id === id)) throw new Error(`Nothing on this board has the id "${id}". Call get_whiteboard.`);
  if (drop.size) {
    nodes = nodes.filter((n) => !drop.has(n.id));
    edges = edges.filter((x) => !drop.has(x.source) && !drop.has(x.target));
  }

  for (const c of (Array.isArray(e.edit_notes) ? e.edit_notes : []).slice(0, 100)) {
    const n = nodes.find((x) => x.id === c?.id);
    if (!n) throw new Error(`Nothing on this board has the id "${c?.id}". Call get_whiteboard.`);
    const next = { ...n, data: { ...n.data, ...(c.text !== undefined ? { label: text(c.text) } : {}), ...(c.color && kind(n) === 'sticky' ? { color: color(c.color, n.data?.color ?? 'yellow') } : {}) } };
    nodes = nodes.map((x) => (x.id === n.id ? next : x));
    if (c.section) nodes = place(nodes, frameFor(c.section), next);
  }

  const extent = () => {
    if (!nodes.length) return { x: 0, bottom: 0 };
    const b = nodes.map(boxOf);
    return { x: Math.min(...b.map((v) => v.x)), bottom: Math.max(...b.map((v) => v.y + v.h)) };
  };

  const fresh = cleanSections(e.add_sections);
  if (fresh.length) {
    const at = extent();
    const add = boardFrom('', fresh);
    const top = Math.min(...add.nodes.map((n) => n.position.y));
    const ids = new Map(add.nodes.map((n) => [n.id, rid(n.type)]));
    nodes = [...nodes, ...add.nodes.map((n) => ({
      ...n, id: ids.get(n.id), position: { x: n.position.x + at.x, y: n.position.y - top + (nodes.length ? at.bottom + 32 : 0) },
    }))];
  }

  // Notes going into a section first: they can make it taller, and the loose ones
  // go underneath everything.
  const adds = (Array.isArray(e.add_notes) ? e.add_notes : []).slice(0, 100);
  let loose = 0;
  let base: ReturnType<typeof extent> | null = null;
  for (const a of [...adds.filter((n) => n?.section), ...adds.filter((n) => n && !n.section)]) {
    const label = text(a?.text);
    if (!label) continue;
    const f = a.section ? frameFor(a.section) : null;
    const paper = color(a.color, f ? nodes.find((n) => kind(n) === 'sticky' && holds(f, n))?.data?.color ?? 'yellow' : 'yellow');
    const n = stickyNode(0, 0, label, paper, rid('sticky'));
    n.style.height = noteHeight(label);
    if (f) nodes = place(nodes, f, n);
    else {
      base ??= extent();
      n.position = { x: base.x + (loose % 6) * (STICKY_W + GAP), y: base.bottom + (base.bottom ? 32 : 0) + Math.floor(loose / 6) * (STICKY_H + GAP) };
      nodes = [...nodes, n];
      loose++;
    }
  }
  return { nodes, edges };
}


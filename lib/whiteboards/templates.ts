/**
 * Whiteboard templates — ZERO imports on purpose (same rule as
 * lib/workspace/blueprint.ts): the gallery, the canvas and any server code can
 * read them without pulling React Flow or a browser client along.
 *
 * A template is DATA in React Flow's own { nodes, edges } shape, so creating a
 * board from one is a single create_whiteboard call with the graph — there is no
 * second format to translate. Content is ours: each board is the shape of a
 * conversation people actually run (a QBR, a renewal, a mutual action plan),
 * written as prompts to replace, never as made-up facts about a real customer.
 */

export type StickyColor = 'yellow' | 'green' | 'blue' | 'pink' | 'purple' | 'orange' | 'grey';
export const STICKY_COLORS: StickyColor[] = ['yellow', 'green', 'blue', 'pink', 'purple', 'orange', 'grey'];

export interface BoardGraph { nodes: any[]; edges: any[] }

export interface BoardTemplate {
  key: string;
  name: string;
  description: string;
  /** Does this board make sense attached to one customer? Offered as the default link. */
  perCustomer: boolean;
  build: () => BoardGraph;
}

let seq = 0;
const nid = (p: string) => `${p}${(seq++).toString(36)}`;

export const STICKY_W = 150, STICKY_H = 96, GAP = 14, PAD = 18, HEAD = 40;
/** Tall enough for its text (about 22 characters a line), never shorter than a standard note. */
export const noteHeight = (t: string) =>
  Math.max(STICKY_H, 24 + 17 * t.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 21)), 0));

export function stickyNode(x: number, y: number, label: string, color: StickyColor = 'yellow', id?: string) {
  return { id: id ?? nid('s'), type: 'sticky', position: { x, y }, data: { label, color },
           style: { width: STICKY_W, height: STICKY_H } };
}
export function frameNode(x: number, y: number, w: number, h: number, label: string, id?: string) {
  return { id: id ?? nid('f'), type: 'frame', position: { x, y }, data: { label },
           style: { width: w, height: h }, zIndex: -1 };
}
export function textNode(x: number, y: number, label: string, size: 'title' | 'body' = 'body', w = 260) {
  return { id: nid('t'), type: 'text', position: { x, y }, data: { label, size }, style: { width: w } };
}
const arrow = (source: string, target: string) => ({
  id: nid('e'), source, target, sourceHandle: 'r', targetHandle: 'l', type: 'default',
  markerEnd: { type: 'arrowclosed' },
});

export interface BoardSection { label: string; color: StickyColor; notes: string[]; perRow?: number }

/**
 * The layout every template shares: a title, a "how to use" note on the left,
 * then frames left-to-right, each holding a grid of stickies. One function so ten
 * boards look like one product — and so a frame always fits what it holds.
 */
function columns(title: string, how: string[], cols: BoardSection[], opts: { arrows?: boolean; rows?: BoardSection[][] } = {}): BoardGraph {
  return buildSections(title, how, opts.rows ?? [cols], opts);
}

/** The same layout for any rows of sections — the Copilot's boards are drawn here too. */
export function buildSections(title: string, how: string[], rowsOfCols: BoardSection[][], opts: { arrows?: boolean } = {}): BoardGraph {
  seq = 0;
  const nodes: any[] = [];
  const edges: any[] = [];
  if (title) nodes.push(textNode(0, 0, title, 'title', 640));
  if (how.length) nodes.push(textNode(0, 64, 'How to use this board\n' + how.map((h, i) => `${i + 1}. ${h}`).join('\n'), 'body', 200));

  let y = 64;
  for (const row of rowsOfCols) {
    let x = how.length ? 240 : 0;
    let rowH = 0;
    const frameIds: string[] = [];
    for (const c of row) {
      const per = c.perRow ?? (c.notes.length > 2 ? 2 : Math.max(1, c.notes.length));
      const rowsN = Math.max(1, Math.ceil(c.notes.length / per));
      const w = PAD * 2 + per * STICKY_W + (per - 1) * GAP;
      const nh = Math.max(STICKY_H, ...c.notes.map(noteHeight));
      const h = HEAD + PAD + rowsN * nh + (rowsN - 1) * GAP + PAD;
      const f = frameNode(x, y, w, h, c.label);
      frameIds.push(f.id);
      nodes.push(f);
      c.notes.forEach((n, i) => {
        const cx = x + PAD + (i % per) * (STICKY_W + GAP);
        const cy = y + HEAD + Math.floor(i / per) * (nh + GAP);
        const note = stickyNode(cx, cy, n, c.color);
        note.style.height = nh;
        nodes.push(note);
      });
      x += w + 32;
      rowH = Math.max(rowH, h);
    }
    if (opts.arrows) for (let i = 0; i < frameIds.length - 1; i++) edges.push(arrow(frameIds[i], frameIds[i + 1]));
    y += rowH + 32;
  }
  return { nodes, edges };
}

export const BOARD_TEMPLATES: BoardTemplate[] = [
  {
    key: 'qbr', name: 'Quarterly business review', perCustomer: true,
    description: 'Results, open issues and next quarter’s goals — one page to walk through with the customer.',
    build: () => columns('Customer · Quarterly business review', [
      'Fill Results before the call', 'Agree the goals live', 'Every goal needs an owner and a date',
    ], [
      { label: 'Last quarter', color: 'blue', notes: ['Goal we set', 'What happened', 'Usage trend'] },
      { label: 'Results', color: 'green', notes: ['Win worth repeating', 'Metric that moved', 'Quote from a user'] },
      { label: 'Open issues', color: 'pink', notes: ['Blocker', 'Support theme'] },
      { label: 'Next quarter', color: 'yellow', notes: ['Goal 1 · owner · date', 'Goal 2 · owner · date', 'Goal 3 · owner · date'] },
    ]),
  },
  {
    key: 'account-plan', name: 'Account plan', perCustomer: true,
    description: 'Who they are, what they need, who decides and where you can grow.',
    build: () => columns('Customer · Account plan', [
      'Start with their goals, not your product', 'Name real people under Stakeholders', 'Review monthly',
    ], [
      { label: 'Company overview', color: 'blue', notes: ['What they sell', 'Size and teams', 'What changed this year'] },
      { label: 'Their goals', color: 'green', notes: ['Goal this year', 'Metric they report on'] },
      { label: 'Stakeholders', color: 'purple', notes: ['Champion', 'Economic buyer', 'Blocker'] },
      { label: 'Risks', color: 'pink', notes: ['Budget', 'Competitor'] },
      { label: 'Opportunities', color: 'orange', notes: ['Team not using us yet', 'Add-on they asked about'] },
    ]),
  },
  {
    key: 'renewal', name: 'Renewal plan', perCustomer: true,
    description: 'From 90 days out to signed: value proof, risks and the steps to the date.',
    build: () => columns('Customer · Renewal plan', [
      'Start 90 days before the date', 'Move stickies right as steps finish', 'Flag a risk the day you see it',
    ], [
      { label: '90 days out', color: 'blue', notes: ['Usage check', 'Value summary drafted'] },
      { label: '60 days out', color: 'purple', notes: ['Review with champion', 'Pricing agreed internally'] },
      { label: '30 days out', color: 'yellow', notes: ['Proposal sent', 'Legal review'] },
      { label: 'Signed', color: 'green', notes: ['Order form signed', 'Kick-off for next term'] },
    ], { arrows: true }),
  },
  {
    key: 'mutual-action-plan', name: 'Mutual action plan', perCustomer: true,
    description: 'The dated path to signature, shared with the buyer — who does what, by when.',
    build: () => columns('Customer · Mutual action plan', [
      'Write it WITH the buyer', 'Every step has a name and a date', 'Share the board link after each call',
    ], [
      { label: 'Discovery', color: 'blue', notes: ['Problem confirmed', 'Success criteria agreed'] },
      { label: 'Evaluation', color: 'purple', notes: ['Demo for the team', 'Security review'] },
      { label: 'Decision', color: 'yellow', notes: ['Business case approved', 'Budget confirmed'] },
      { label: 'Contract', color: 'orange', notes: ['Redlines', 'Signature'] },
      { label: 'Go-live', color: 'green', notes: ['Kick-off date', 'First win in 30 days'] },
    ], { arrows: true }),
  },
  {
    key: 'pipeline-review', name: 'Pipeline review', perCustomer: false,
    description: 'Every open deal by stage, plus what is stuck and what closes this week.',
    build: () => columns('Pipeline review', [
      'One sticky per deal: company · amount', 'Move a deal when its stage moves', 'Stuck = no step in 14 days',
    ], [], { arrows: false, rows: [
      [
        { label: 'New', color: 'blue', notes: ['Company · amount'], perRow: 1 },
        { label: 'Qualified', color: 'purple', notes: ['Company · amount'], perRow: 1 },
        { label: 'Proposal', color: 'yellow', notes: ['Company · amount'], perRow: 1 },
        { label: 'Closing', color: 'green', notes: ['Company · amount'], perRow: 1 },
      ],
      [
        { label: 'Stuck', color: 'pink', notes: ['Deal · why · next step'], perRow: 1 },
        { label: 'Closes this week', color: 'orange', notes: ['Deal · what is left'], perRow: 1 },
      ],
    ] }),
  },
  {
    key: 'stakeholder-map', name: 'Stakeholder map', perCustomer: true,
    description: 'Who has influence, who supports you, and who you have not met yet.',
    build: () => columns('Customer · Stakeholder map', [
      'Place each person by influence and support', 'Purple = not met yet', 'Plan one new contact per week',
    ], [], { rows: [
      [
        { label: 'High influence · supports us', color: 'green', notes: ['Name · role'] },
        { label: 'High influence · against or unknown', color: 'pink', notes: ['Name · role'] },
      ],
      [
        { label: 'Low influence · supports us', color: 'blue', notes: ['Name · role'] },
        { label: 'Low influence · against or unknown', color: 'yellow', notes: ['Name · role'] },
      ],
      [{ label: 'Not met yet', color: 'purple', notes: ['Role we need', 'Who could introduce us'] }],
    ] }),
  },
  {
    key: 'expansion-map', name: 'Expansion map', perCustomer: true,
    description: 'What they use today against what they could use — the whitespace, team by team.',
    build: () => columns('Customer · Expansion map', [
      'One frame per team or region', 'Green = uses us, grey = could', 'Turn a grey sticky into a deal',
    ], [
      { label: 'Uses us today', color: 'green', notes: ['Team · product', 'Team · product'] },
      { label: 'Could use us', color: 'grey', notes: ['Team · need', 'Team · need'] },
      { label: 'Evidence', color: 'blue', notes: ['They asked about…', 'Usage signal'] },
      { label: 'Plays', color: 'orange', notes: ['Intro to team lead', 'Pilot offer'] },
    ]),
  },
  {
    key: 'onboarding', name: 'Onboarding check-in', perCustomer: true,
    description: 'What went well, what to fix, and the actions before the next check-in.',
    build: () => columns('Customer · Onboarding check-in', [
      'Run it at week 2, 4 and 8', 'Keep notes in their words', 'Actions get an owner',
    ], [
      { label: 'Went well', color: 'green', notes: ['Kick-off happened', 'First workflow live'] },
      { label: 'To improve', color: 'orange', notes: ['Data import took longer', 'Admins missed training'] },
      { label: 'Actions', color: 'blue', notes: ['Action · owner · date', 'Action · owner · date'] },
    ]),
  },
  {
    key: 'icp', name: 'Ideal customer profile', perCustomer: false,
    description: 'Who buys, why, and the signals that say a lead is worth a call.',
    build: () => columns('Ideal customer profile', [
      'Base it on your best five customers', 'Signals must be checkable', 'Revisit every quarter',
    ], [
      { label: 'Company', color: 'blue', notes: ['Industry', 'Size', 'Region'] },
      { label: 'Problems', color: 'pink', notes: ['Pain they say out loud', 'What it costs them'] },
      { label: 'Buying signals', color: 'green', notes: ['Hiring for…', 'Just raised', 'Uses tool X'] },
      { label: 'Not a fit', color: 'grey', notes: ['Too small', 'Needs on-premise'] },
    ]),
  },
  {
    key: 'churn-risk', name: 'Churn risk review', perCustomer: true,
    description: 'Warning signs, root cause and the rescue plan for an account at risk.',
    build: () => columns('Customer · Churn risk review', [
      'List signals before opinions', 'Find one root cause', 'Rescue steps need dates',
    ], [
      { label: 'Warning signs', color: 'pink', notes: ['Logins down', 'Champion left', 'Late invoice'] },
      { label: 'Root cause', color: 'orange', notes: ['Why it is happening'] },
      { label: 'Rescue plan', color: 'blue', notes: ['Exec call', 'Fix the blocker', 'Re-train admins'] },
      { label: 'Outcome', color: 'green', notes: ['Renewed / saved', 'Lesson for others'] },
    ]),
  },
];

export function templateByKey(key: string) { return BOARD_TEMPLATES.find((t) => t.key === key); }

/** A board name from a template and (optionally) a company: "Acme · Renewal plan". */
export function boardTitle(t: BoardTemplate, company?: string | null) {
  return company ? `${company} · ${t.name}` : t.name;
}

/** Templates put a "Customer ·" placeholder in their title text; swap the real name in. */
export function personalise(g: BoardGraph, company?: string | null): BoardGraph {
  if (!company) return g;
  return { ...g, nodes: g.nodes.map((n) => n.type === 'text' && typeof n.data?.label === 'string'
    ? { ...n, data: { ...n.data, label: n.data.label.replace(/^Customer ·/, `${company} ·`) } } : n) };
}

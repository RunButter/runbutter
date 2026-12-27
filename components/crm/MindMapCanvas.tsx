'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ReactFlow, ReactFlowProvider, Background, BackgroundVariant, Controls, MiniMap,
  addEdge, useNodesState, useEdgesState, Handle, Position, MarkerType, useReactFlow, NodeResizer,
  type Node, type Edge, type Connection, type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Square, StickyNote, Type, Frame, Trash2, Check, Loader2 } from 'lucide-react';
import type { MindMapGraph } from '@/lib/crm/mindmaps';
import { STICKY_COLORS, stickyNode, frameNode, textNode, type StickyColor } from '@/lib/whiteboards/templates';

/**
 * Free-form canvas: boxes you move, connected by edges.
 *
 * The node is our own component rather than React Flow's default, so a box is a
 * card from this design system — same surface, radius and type scale as every
 * other card — instead of the library's built-in look, which would arrive as a
 * second visual vocabulary on the one screen that is most obviously "ours".
 */

type BoxData = { label: string; image?: string | null };

function BoxNode({ id, data, selected }: NodeProps) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState((data as BoxData).label ?? '');
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => { setText((data as BoxData).label ?? ''); }, [data]);
  useEffect(() => { if (editing) inputRef.current?.focus(); }, [editing]);

  const commit = () => {
    setEditing(false);
    // The canvas owns the graph, so the node reports upward rather than holding
    // its own copy — otherwise the text you typed would not survive a save.
    window.dispatchEvent(new CustomEvent('mindmap:rename', { detail: { id, label: text } }));
  };

  return (
    <div
      onDoubleClick={(e) => { e.stopPropagation(); setEditing(true); }}
      className={`card-surface !rounded-lg px-4 py-3 min-w-[168px] max-w-[280px] transition-shadow ${
        selected ? 'ring-2 ring-accent shadow-elevated' : ''
      }`}
    >
      {/* Handles on all four sides: a mind map grows in every direction, and
          forcing left-to-right (the flow-chart default) makes people fight the
          canvas to lay out anything radial. */}
      <Handle id="l" type="target" position={Position.Left} className="!w-2 !h-2 !bg-strong !border-0" />
      <Handle id="t" type="target" position={Position.Top} className="!w-2 !h-2 !bg-strong !border-0" />
      {(data as BoxData).image && (
        // Capped rather than natural size: a phone screenshot pasted at full
        // resolution would otherwise become a node several thousand pixels wide
        // and make the canvas unusable.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={(data as BoxData).image as string}
          alt=""
          draggable={false}
          className="mb-2 w-full max-h-[180px] object-cover rounded-md"
        />
      )}
      {editing ? (
        <textarea
          ref={inputRef}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); commit(); }
            if (e.key === 'Escape') { setText((data as BoxData).label ?? ''); setEditing(false); }
          }}
          rows={2}
          className="w-full resize-none bg-transparent text-sm text-primary outline-none"
        />
      ) : (
        <p className="text-sm text-primary whitespace-pre-wrap break-words">
          {(data as BoxData).label
            || ((data as BoxData).image ? null : <span className="text-tertiary">Double-click to edit, or paste an image</span>)}
        </p>
      )}
      <Handle id="r" type="source" position={Position.Right} className="!w-2 !h-2 !bg-accent !border-0" />
      <Handle id="b" type="source" position={Position.Bottom} className="!w-2 !h-2 !bg-accent !border-0" />
    </div>
  );
}

/**
 * Inline text editing shared by every node type. The canvas owns the graph, so a
 * node reports its new text upward (mindmap:rename) instead of keeping a copy.
 */
function useEditable(id: string, label: string) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(label ?? '');
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { setText(label ?? ''); }, [label]);
  useEffect(() => { if (editing) { ref.current?.focus(); ref.current?.select(); } }, [editing]);
  const commit = () => {
    setEditing(false);
    window.dispatchEvent(new CustomEvent('mindmap:rename', { detail: { id, label: text } }));
  };
  const area = (cls: string) => (
    <textarea
      ref={ref} value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); commit(); }
        if (e.key === 'Escape') { setText(label ?? ''); setEditing(false); }
      }}
      className={`nodrag w-full h-full resize-none bg-transparent outline-none ${cls}`}
    />
  );
  return { editing, start: () => setEditing(true), area };
}

const SIDE_HANDLES = (
  <>
    <Handle id="l" type="target" position={Position.Left} className="wb-handle" />
    <Handle id="t" type="target" position={Position.Top} className="wb-handle" />
    <Handle id="r" type="source" position={Position.Right} className="wb-handle" />
    <Handle id="b" type="source" position={Position.Bottom} className="wb-handle" />
  </>
);

/** A sticky note: paper colour from --sticky-*, text in ink, resizable. */
function StickyNodeView({ id, data, selected }: NodeProps) {
  const d = data as { label: string; color?: StickyColor };
  const ed = useEditable(id, d.label);
  return (
    <div
      onDoubleClick={(e) => { e.stopPropagation(); ed.start(); }}
      className={`wb-sticky h-full w-full rounded-[3px] px-3 py-2.5 ${selected ? 'ring-2 ring-accent' : ''}`}
      style={{ backgroundColor: `hsl(var(--sticky-${d.color ?? 'yellow'}))` }}
    >
      <NodeResizer isVisible={selected} minWidth={90} minHeight={60} lineClassName="!border-accent" handleClassName="!bg-surface !border-accent !w-2 !h-2" />
      {SIDE_HANDLES}
      {ed.editing ? ed.area('text-xs leading-snug text-[hsl(var(--sticky-ink))]') : (
        <p className="text-xs leading-snug text-[hsl(var(--sticky-ink))] whitespace-pre-wrap break-words overflow-hidden h-full">
          {d.label || <span className="opacity-50">Double-click to write</span>}
        </p>
      )}
    </div>
  );
}

/** A frame: a titled region drawn behind everything else, for grouping notes. */
function FrameNodeView({ id, data, selected }: NodeProps) {
  const d = data as { label: string };
  const ed = useEditable(id, d.label);
  return (
    <div className={`h-full w-full rounded-lg border bg-surface-sunken/60 ${selected ? 'border-accent' : 'border-subtle'}`}>
      <NodeResizer isVisible={selected} minWidth={160} minHeight={120} lineClassName="!border-accent" handleClassName="!bg-surface !border-accent !w-2 !h-2" />
      {SIDE_HANDLES}
      <div onDoubleClick={(e) => { e.stopPropagation(); ed.start(); }} className="h-9 px-3 flex items-center">
        {ed.editing ? ed.area('text-xs font-medium text-primary h-5 leading-5') : (
          <span className="text-xs font-medium text-secondary truncate">{d.label || 'Frame'}</span>
        )}
      </div>
    </div>
  );
}

/** Free text: a board title or a paragraph of instructions. No card behind it. */
function TextNodeView({ id, data, selected }: NodeProps) {
  const d = data as { label: string; size?: 'title' | 'body' };
  const ed = useEditable(id, d.label);
  const cls = d.size === 'title' ? 'text-lg font-medium text-primary tracking-tight' : 'text-2xs leading-relaxed text-secondary';
  return (
    <div onDoubleClick={(e) => { e.stopPropagation(); ed.start(); }}
      className={`w-full rounded px-1 ${selected ? 'ring-1 ring-accent' : ''}`}>
      <NodeResizer isVisible={selected} minWidth={80} minHeight={20} lineClassName="!border-accent" handleClassName="!bg-surface !border-accent !w-2 !h-2" />
      {ed.editing ? <div className="min-h-[1.5rem]">{ed.area(cls)}</div> : (
        <p className={`${cls} whitespace-pre-wrap break-words`}>{d.label || <span className="text-tertiary">Text</span>}</p>
      )}
    </div>
  );
}

const nodeTypes = { box: BoxNode, sticky: StickyNodeView, frame: FrameNodeView, text: TextNodeView };

function Canvas({ initial, onDirty }: { initial: MindMapGraph; onDirty: (g: MindMapGraph) => void }) {
  const { screenToFlowPosition } = useReactFlow();
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>((initial.nodes as Node[]) ?? []);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>((initial.edges as Edge[]) ?? []);

  // Report the graph upward on every change. The parent debounces before it
  // saves — persisting on each pixel of a drag would be a request per frame.
  useEffect(() => { onDirty({ nodes, edges }); }, [nodes, edges, onDirty]);

  useEffect(() => {
    const rename = (e: Event) => {
      const { id, label } = (e as CustomEvent).detail;
      setNodes((ns) => ns.map((n) => (n.id === id ? { ...n, data: { ...n.data, label } } : n)));
    };
    window.addEventListener('mindmap:rename', rename);
    return () => window.removeEventListener('mindmap:rename', rename);
  }, [setNodes]);

  // Paste an image straight onto the selected box.
  //
  // Stored as a data URI in the graph rather than uploaded. That is a deliberate
  // trade: it keeps a paste instant and offline, and the graph is already capped
  // at 2 MB server-side, which bounds the damage — a screenshot or two fits, a
  // photo library does not, and save_mind_map rejects the overflow with a
  // message rather than silently truncating. Uploading to storage would be the
  // right call once maps routinely carry many images.
  useEffect(() => {
    const onPaste = async (e: ClipboardEvent) => {
      // Let a normal text paste into the textarea behave normally.
      const target = e.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA)$/.test(target.tagName)) return;

      const file = Array.from(e.clipboardData?.items ?? [])
        .find((i) => i.kind === 'file' && i.type.startsWith('image/'))?.getAsFile();
      if (!file) return;
      e.preventDefault();

      const selected = nodes.filter((n) => n.selected);
      const reader = new FileReader();
      reader.onload = () => {
        const src = String(reader.result);
        if (selected.length > 0) {
          setNodes((ns) => ns.map((n) => (n.selected ? { ...n, data: { ...n.data, image: src } } : n)));
        } else {
          // Nothing selected: the image becomes its own box rather than being
          // dropped on the floor.
          setNodes((ns) => [...ns, {
            id: `n${Date.now().toString(36)}`, type: 'box',
            position: { x: 160 + Math.random() * 200, y: 120 + Math.random() * 160 },
            data: { label: '', image: src },
          }]);
        }
      };
      reader.readAsDataURL(file);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [nodes, setNodes]);

  const onConnect = useCallback(
    (c: Connection) => setEdges((eds) => addEdge({ ...c, type: 'default', markerEnd: { type: MarkerType.ArrowClosed } }, eds)),
    [setEdges],
  );

  const [color, setColor] = useState<StickyColor>('yellow');

  // New things land in the middle of what you are LOOKING at, not at the origin
  // — on a board panned far right, an "add" that appears off-screen reads as a
  // button that does nothing.
  const centre = useCallback(() => {
    const el = document.querySelector('.react-flow') as HTMLElement | null;
    const r = el?.getBoundingClientRect();
    return screenToFlowPosition({ x: (r?.left ?? 0) + (r?.width ?? 800) / 2, y: (r?.top ?? 0) + (r?.height ?? 600) / 2 });
  }, [screenToFlowPosition]);

  const add = useCallback((kind: 'box' | 'sticky' | 'text' | 'frame') => {
    const c = centre();
    const jitter = () => (Math.random() - 0.5) * 60;
    const id = `n${Date.now().toString(36)}`;
    const node =
      kind === 'sticky' ? stickyNode(c.x - 75 + jitter(), c.y - 48 + jitter(), '', color, id)
      : kind === 'frame' ? frameNode(c.x - 210, c.y - 150, 420, 300, 'Frame', id)
      : kind === 'text' ? { ...textNode(c.x - 110, c.y - 12, ''), id }
      : { id, type: 'box', position: { x: c.x - 84 + jitter(), y: c.y - 24 + jitter() }, data: { label: '' } };
    setNodes((ns) => [...ns.map((n) => ({ ...n, selected: false })), { ...node, selected: true }]);
  }, [centre, color, setNodes]);

  const recolor = useCallback((c: StickyColor) => {
    setColor(c);
    setNodes((ns) => ns.map((n) => (n.selected && n.type === 'sticky' ? { ...n, data: { ...n.data, color: c } } : n)));
  }, [setNodes]);

  /**
   * Double-click empty canvas to create a box THERE.
   *
   * screenToFlowPosition is what makes this correct under pan and zoom — using
   * raw client coordinates would drop the box wherever that pixel happens to be
   * in an unzoomed, unpanned canvas, which is only the right answer at 100% with
   * the view at the origin. The offset centres the box on the cursor.
   */
  const onPaneDoubleClick = useCallback((e: React.MouseEvent) => {
    const at = screenToFlowPosition({ x: e.clientX, y: e.clientY });
    setNodes((ns) => [...ns, {
      ...stickyNode(at.x - 75, at.y - 48, '', color, `n${Date.now().toString(36)}`),
      selected: true,
    }]);
  }, [screenToFlowPosition, setNodes, color]);

  const removeSelected = useCallback(() => {
    setNodes((ns) => ns.filter((n) => !n.selected));
    setEdges((es) => es.filter((e) => !e.selected));
  }, [setNodes, setEdges]);

  const selectedCount = useMemo(
    () => nodes.filter((n) => n.selected).length + edges.filter((e) => e.selected).length,
    [nodes, edges],
  );

  return (
    <div className="relative h-full w-full">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onDoubleClick={onPaneDoubleClick}
        nodeTypes={nodeTypes}
        fitView
        // Cap at 1:1. fitView scales to fill the viewport, so a map with three
        // boxes opened at ~1.4x — text and images blown up past their designed
        // size, and every subsequent box arriving apparently huge.
        fitViewOptions={{ maxZoom: 1, padding: 0.2 }}
        proOptions={{ hideAttribution: false }}
        deleteKeyCode={['Backspace', 'Delete']}
        className="bg-canvas"
      >
        <Background variant={BackgroundVariant.Dots} gap={20} size={1.4} className="!bg-canvas" color="hsl(var(--text-tertiary) / 0.45)" />
        <Controls showInteractive={false} />
        <MiniMap pannable zoomable className="!hidden md:!block" nodeColor="hsl(var(--border-strong))" maskColor="hsl(var(--canvas) / 0.72)" />
      </ReactFlow>

      {/* One floating toolbar at the bottom, like every whiteboard people already
          know. Stickies are the default thing to add, so they come first and
          the colour row recolours a selection as well as choosing the next one. */}
      <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-10 flex items-center gap-1 rounded-lg bg-surface p-1 shadow-elevated ring-1 ring-subtle animate-in fade-in-0 slide-in-from-bottom-2 duration-300">
        {([
          ['sticky', StickyNote, 'Sticky note'],
          ['text', Type, 'Text'],
          ['frame', Frame, 'Frame'],
          ['box', Square, 'Box'],
        ] as const).map(([k, Icon, label]) => (
          <button key={k} onClick={() => add(k)} title={label} aria-label={`Add ${label.toLowerCase()}`}
            className="h-8 px-2.5 inline-flex items-center gap-1.5 whitespace-nowrap rounded-md text-sm text-secondary hover:text-primary hover:bg-surface-hover transition-colors">
            <Icon className="w-4 h-4" /><span className="hidden md:inline">{label}</span>
          </button>
        ))}
        <span className="mx-1 h-5 w-px bg-subtle" />
        {STICKY_COLORS.map((c) => (
          <button key={c} onClick={() => recolor(c)} aria-label={`Sticky colour ${c}`} title={c}
            className={`h-5 w-5 rounded-full ring-1 ring-black/10 transition-transform hover:scale-110 ${color === c ? 'outline outline-2 outline-offset-1 outline-[hsl(var(--accent))]' : ''}`}
            style={{ backgroundColor: `hsl(var(--sticky-${c}))` }} />
        ))}
        {selectedCount > 0 && (
          <>
            <span className="mx-1 h-5 w-px bg-subtle" />
            <button onClick={removeSelected} aria-label={`Delete ${selectedCount} selected`}
              className="h-8 px-2.5 inline-flex items-center gap-1.5 whitespace-nowrap rounded-md text-sm text-danger hover:bg-surface-hover transition-colors">
              <Trash2 className="w-4 h-4" /> {selectedCount}
            </button>
          </>
        )}
      </div>
      <span className="hidden sm:block absolute top-3 left-3 z-10 text-2xs text-tertiary bg-surface/90 rounded-md px-2 py-1 ring-1 ring-subtle">
        Double-click the canvas for a sticky · paste an image onto a box · ⌘↵ to finish typing
      </span>
    </div>
  );
}

export default function MindMapCanvas({
  initial, saving, savedAt, onDirty,
}: {
  initial: MindMapGraph;
  saving: boolean;
  savedAt: string;
  onDirty: (g: MindMapGraph) => void;
}) {
  return (
    <ReactFlowProvider>
      <div className="relative h-full w-full">
        <Canvas initial={initial} onDirty={onDirty} />
        {/* Autosave has no button, so it has to say so — a canvas that saves
            invisibly is one people back out of because they cannot tell. */}
        <div className="absolute top-3 right-3 z-10 text-2xs text-tertiary bg-surface/90 rounded-lg px-2 py-1 shadow-sm inline-flex items-center gap-1.5">
          {saving
            ? <><Loader2 className="w-3 h-3 animate-spin" /> Saving…</>
            : <><Check className="w-3 h-3 text-success" /> {savedAt || 'Saved'}</>}
        </div>
      </div>
    </ReactFlowProvider>
  );
}

import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type Simulation, type SimulationNodeDatum } from 'd3-force';
import { useEffect, useLayoutEffect, useRef } from 'react';
import type { KnowledgeGraph } from '../../kg/engine';
import type { EntityEdge, EntityNode } from '../../kg/types';
import { COMMUNITY_COLORS, HIGHLIGHT, TYPE_COLOR } from './style';
import './kg.css';

export type Selection = { kind: 'node' | 'edge'; key: string } | null;

export interface KGCanvasProps {
  kg: KnowledgeGraph;
  version: number;
  selected?: Selection;
  onSelect?: (s: Selection) => void;
  highlightNodes?: Set<string>;
  highlightEdges?: Set<string>;
  asOf?: number;
  showExpired?: boolean;
  colorBy?: 'type' | 'community';
  communities?: Map<string, number>;
  labels?: 'auto' | 'all';
  compact?: boolean;
  interactive?: boolean;
  /** Change this number to re-fit the view (e.g. a toolbar "Fit" button). */
  fitSignal?: number;
}

type SNode = SimulationNodeDatum & { key: string; born: number; node: EntityNode };
type SLink = { source: SNode | string; target: SNode | string; edge: EntityEdge; born: number; curve: number };

export function KGCanvas(props: KGCanvasProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const propsRef = useRef(props);
  useLayoutEffect(() => {
    propsRef.current = props;
  });

  const nodeMap = useRef(new Map<string, SNode>());
  const nodes = useRef<SNode[]>([]);
  const links = useRef<SLink[]>([]);
  const linkBorn = useRef(new Map<string, number>());
  const degree = useRef(new Map<string, number>());
  const sim = useRef<Simulation<SNode, SLink> | null>(null);
  const view = useRef({ x: 0, y: 0, k: 1, w: 0, h: 0 });
  const userMoved = useRef(false);
  const hover = useRef<{ kind: 'node' | 'edge'; key: string } | null>(null);

  const radius = (key: string) => {
    const n = nodeMap.current.get(key)?.node;
    if (n?.type === 'Person') return 11;
    return Math.min(13, 3.6 + 1.5 * Math.sqrt(degree.current.get(key) ?? 0));
  };

  useEffect(() => {
    const s = forceSimulation<SNode, SLink>([])
      .force('charge', forceManyBody<SNode>().strength((n) => (n.node.type === 'Person' ? -420 : -120)).distanceMax(520))
      .force('link', forceLink<SNode, SLink>([]).id((n) => n.key).distance((l) => (l.edge.source === 'user' ? 90 : 58)).strength(0.3))
      .force('collide', forceCollide<SNode>().radius((n) => radius(n.key) + 3))
      .force('x', forceX<SNode>(0).strength((n) => ((degree.current.get(n.key) ?? 0) <= 2 ? 0.14 : 0.04)))
      .force('y', forceY<SNode>(0).strength((n) => ((degree.current.get(n.key) ?? 0) <= 2 ? 0.16 : 0.05)))
      .alphaDecay(0.025)
      .velocityDecay(0.4);
    sim.current = s;
    return () => {
      s.stop();
    };
  }, []);

  // Sync simulation with the graph whenever it changes.
  useEffect(() => {
    const s = sim.current;
    if (!s) return;
    const { kg, asOf = Infinity, showExpired = false } = propsRef.current;
    const now = performance.now();
    const visEdges = [...kg.edges.values()].filter((e) => e.validAt <= asOf && (showExpired || kg.isValid(e, asOf)));
    const deg = new Map<string, number>();
    for (const e of visEdges) {
      deg.set(e.source, (deg.get(e.source) ?? 0) + 1);
      deg.set(e.target, (deg.get(e.target) ?? 0) + 1);
    }
    degree.current = deg;
    const visNodes = [...kg.nodes.values()].filter((n) => n.createdAt <= asOf);
    const next: SNode[] = [];
    let added = 0;
    for (const n of visNodes) {
      let sn = nodeMap.current.get(n.key);
      if (!sn) {
        const nb = visEdges.find((e) => e.source === n.key || e.target === n.key);
        const other = nb ? nodeMap.current.get(nb.source === n.key ? nb.target : nb.source) : undefined;
        sn = { key: n.key, node: n, born: now, x: (other?.x ?? 0) + (Math.random() - 0.5) * 40, y: (other?.y ?? 0) + (Math.random() - 0.5) * 40 };
        nodeMap.current.set(n.key, sn);
        added++;
      } else if (!nodes.current.includes(sn)) {
        sn.born = now;
        added++;
      }
      sn.node = n;
      next.push(sn);
    }
    const pairCount = new Map<string, number>();
    const pairIdx = new Map<string, number>();
    const pk = (e: EntityEdge) => [e.source, e.target].sort().join('|');
    for (const e of visEdges) pairCount.set(pk(e), (pairCount.get(pk(e)) ?? 0) + 1);
    const nextLinks: SLink[] = visEdges.map((e) => {
      const k = pk(e);
      const idx = pairIdx.get(k) ?? 0;
      pairIdx.set(k, idx + 1);
      const count = pairCount.get(k)!;
      if (!linkBorn.current.has(e.key)) linkBorn.current.set(e.key, now);
      return { source: e.source, target: e.target, edge: e, born: linkBorn.current.get(e.key)!, curve: (idx - (count - 1) / 2) * 16 };
    });
    const changed = added > 0 || next.length !== nodes.current.length || nextLinks.length !== links.current.length;
    nodes.current = next;
    links.current = nextLinks;
    s.nodes(next);
    (s.force('link') as ReturnType<typeof forceLink<SNode, SLink>>).links(nextLinks);
    if (changed) s.alpha(Math.max(s.alpha(), 0.35)).restart();
  }, [props.version, props.asOf, props.showExpired]);

  useEffect(() => {
    userMoved.current = false;
  }, [props.fitSignal]);

  // Canvas sizing
  useEffect(() => {
    const wrap = wrapRef.current!;
    const canvas = canvasRef.current!;
    const ro = new ResizeObserver(() => {
      const r = wrap.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(r.width * dpr);
      canvas.height = Math.round(r.height * dpr);
      canvas.style.width = `${r.width}px`;
      canvas.style.height = `${r.height}px`;
      const v = view.current;
      if (v.w === 0) {
        v.x = r.width / 2;
        v.y = r.height / 2;
        v.k = 0.8;
      }
      v.w = r.width;
      v.h = r.height;
    });
    ro.observe(wrap);
    return () => ro.disconnect();
  }, []);

  // Render loop
  useEffect(() => {
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext('2d')!;
    let raf = 0;
    const ctrl = (l: SLink) => {
      const s = l.source as SNode;
      const t = l.target as SNode;
      const mx = (s.x! + t.x!) / 2;
      const my = (s.y! + t.y!) / 2;
      const dx = t.x! - s.x!;
      const dy = t.y! - s.y!;
      const len = Math.hypot(dx, dy) || 1;
      return { cx: mx - (dy / len) * l.curve, cy: my + (dx / len) * l.curve };
    };
    const render = () => {
      raf = requestAnimationFrame(render);
      const p = propsRef.current;
      const v = view.current;
      const dpr = canvas.width / Math.max(1, v.w);
      const now = performance.now();
      fit();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#fbfbfc';
      ctx.fillRect(0, 0, v.w, v.h);
      const step = 22 * v.k;
      if (step > 7) {
        ctx.fillStyle = '#dfe3e8';
        for (let x = ((v.x % step) + step) % step; x < v.w; x += step)
          for (let y = ((v.y % step) + step) % step; y < v.h; y += step) ctx.fillRect(x, y, 1.1, 1.1);
      }
      ctx.translate(v.x, v.y);
      ctx.scale(v.k, v.k);

      const sel = p.selected ?? null;
      const focusNode = sel?.kind === 'node' ? sel.key : hover.current?.kind === 'node' ? hover.current.key : null;
      const neighbours = new Set<string>();
      const focusEdges = new Set<string>(p.highlightEdges ?? []);
      if (sel?.kind === 'edge') focusEdges.add(sel.key);
      if (focusNode) {
        neighbours.add(focusNode);
        for (const l of links.current) {
          if (l.edge.source === focusNode || l.edge.target === focusNode) {
            neighbours.add(l.edge.source);
            neighbours.add(l.edge.target);
            focusEdges.add(l.edge.key);
          }
        }
      }
      for (const k of p.highlightNodes ?? []) neighbours.add(k);
      for (const l of links.current) if (focusEdges.has(l.edge.key)) {
        neighbours.add(l.edge.source);
        neighbours.add(l.edge.target);
      }
      const dimming = neighbours.size > 0;
      const commColor = (k: string) => COMMUNITY_COLORS[(p.communities?.get(k) ?? 0) % COMMUNITY_COLORS.length];
      const colorOf = (n: SNode) => (p.colorBy === 'community' ? commColor(n.key) : TYPE_COLOR[n.node.type]);

      // edges
      for (const l of links.current) {
        const s = l.source as SNode;
        const t = l.target as SNode;
        if (s.x == null || t.x == null) continue;
        const expired = !p.kg.isValid(l.edge, p.asOf ?? Infinity);
        const hot = focusEdges.has(l.edge.key);
        const { cx, cy } = ctrl(l);
        ctx.globalAlpha = dimming && !hot ? 0.12 : 1;
        ctx.strokeStyle = hot ? HIGHLIGHT : expired ? 'rgba(214,40,40,0.6)' : 'rgba(110,120,135,0.32)';
        ctx.lineWidth = (hot ? 1.6 : 0.8) / Math.sqrt(v.k);
        ctx.setLineDash(expired ? [4, 3] : []);
        ctx.beginPath();
        ctx.moveTo(s.x, s.y!);
        ctx.quadraticCurveTo(cx, cy, t.x, t.y!);
        ctx.stroke();
        const age = (now - l.born) / 1400;
        if (age < 1) {
          ctx.setLineDash([]);
          ctx.globalAlpha = 1 - age;
          ctx.strokeStyle = HIGHLIGHT;
          ctx.lineWidth = 2 / Math.sqrt(v.k);
          ctx.beginPath();
          ctx.moveTo(s.x, s.y!);
          ctx.quadraticCurveTo(cx, cy, t.x, t.y!);
          ctx.stroke();
        }
      }
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;

      // nodes
      const ls = 1 / Math.max(v.k, 0.7);
      for (const n of nodes.current) {
        if (n.x == null) continue;
        const grow = Math.min(1, (now - n.born) / 450);
        const r = radius(n.key) * (0.3 + 0.7 * grow);
        const on = !dimming || neighbours.has(n.key);
        ctx.globalAlpha = on ? 1 : 0.18;
        ctx.fillStyle = colorOf(n);
        ctx.beginPath();
        ctx.arc(n.x, n.y!, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.4 / Math.sqrt(v.k);
        ctx.stroke();
        if (sel?.kind === 'node' && sel.key === n.key) {
          ctx.strokeStyle = HIGHLIGHT;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(n.x, n.y!, r + 4, 0, Math.PI * 2);
          ctx.stroke();
        }
        if (grow < 1) {
          ctx.globalAlpha = 1 - grow;
          ctx.strokeStyle = HIGHLIGHT;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(n.x, n.y!, r + 10 * grow, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;

      // labels: priority order, skip any that would overlap one already drawn
      const cands = nodes.current
        .filter((n) => n.x != null && (!dimming || neighbours.has(n.key)))
        .map((n) => {
          const deg = degree.current.get(n.key) ?? 0;
          const forced = neighbours.has(n.key) && dimming;
          const special = n.node.type === 'Person';
          const eligible = p.labels === 'all' || forced || special || deg >= (p.compact ? 6 : 3) || v.k > 1.35;
          return { n, deg, prio: (sel?.kind === 'node' && sel.key === n.key ? 1e6 : 0) + (forced ? 1e4 : 0) + (special ? 1e3 : 0) + deg, eligible };
        })
        .filter((c) => c.eligible)
        .sort((a, b) => b.prio - a.prio);
      const placed: [number, number, number, number][] = [];
      ctx.textAlign = 'left';
      for (const { n } of cands) {
        const special = n.node.type === 'Person';
        ctx.font = `${special ? 600 : 500} ${10.5 * ls}px Geist, system-ui, sans-serif`;
        const r = radius(n.key);
        const x = n.x! + r + 3;
        const y = n.y! - 6 * ls;
        const w = ctx.measureText(n.node.name).width;
        const h = 12 * ls;
        if (placed.some(([px, py, pw, ph]) => x < px + pw && x + w > px && y < py + ph && y + h > py)) continue;
        placed.push([x, y, w, h]);
        ctx.fillStyle = 'rgba(251,251,252,0.85)';
        ctx.fillRect(x - 1, y, w + 2, h);
        ctx.fillStyle = '#2f3742';
        ctx.fillText(n.node.name, x, n.y! + 3.5 * ls);
      }

      // relation labels on highlighted edges
      if (focusEdges.size && focusEdges.size <= 40) {
        ctx.font = `600 ${8.5 * ls}px 'Geist Mono', monospace`;
        ctx.textAlign = 'center';
        for (const l of links.current) {
          if (!focusEdges.has(l.edge.key)) continue;
          const s = l.source as SNode;
          const t = l.target as SNode;
          if (s.x == null || t.x == null) continue;
          const { cx, cy } = ctrl(l);
          const mx = 0.25 * s.x + 0.5 * cx + 0.25 * t.x;
          const my = 0.25 * s.y! + 0.5 * cy + 0.25 * t.y!;
          const w = ctx.measureText(l.edge.name).width + 8 * ls;
          ctx.fillStyle = 'rgba(255,255,255,0.92)';
          ctx.fillRect(mx - w / 2, my - 7 * ls, w, 12 * ls);
          ctx.fillStyle = HIGHLIGHT;
          ctx.fillText(l.edge.name, mx, my + 2.5 * ls);
        }
      }
    };
    const fit = () => {
      const v = view.current;
      if (userMoved.current || nodes.current.length < 2 || v.w === 0) return;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const n of nodes.current) {
        if (n.x == null) continue;
        x0 = Math.min(x0, n.x); x1 = Math.max(x1, n.x); y0 = Math.min(y0, n.y!); y1 = Math.max(y1, n.y!);
      }
      if (!Number.isFinite(x0)) return;
      const pad = propsRef.current.compact ? 50 : 80;
      const k = Math.max(0.25, Math.min(1.6, Math.min(v.w / (x1 - x0 + pad * 2 + 80), v.h / (y1 - y0 + pad * 2))));
      const ease = 0.06;
      v.k += (k - v.k) * ease;
      v.x += (v.w / 2 - ((x0 + x1) / 2) * k - v.x) * ease;
      v.y += (v.h / 2 - ((y0 + y1) / 2) * k - v.y) * ease;
    };
    raf = requestAnimationFrame(render);
    return () => cancelAnimationFrame(raf);
  }, []);

  // Interaction
  useEffect(() => {
    const canvas = canvasRef.current!;
    const world = (cx: number, cy: number) => ({ x: (cx - view.current.x) / view.current.k, y: (cy - view.current.y) / view.current.k });
    const pickNode = (cx: number, cy: number) => {
      const p = world(cx, cy);
      let best: SNode | null = null;
      let bd = Infinity;
      for (const n of nodes.current) {
        if (n.x == null) continue;
        const d = Math.hypot(n.x - p.x, n.y! - p.y);
        if (d < radius(n.key) + 4 / view.current.k && d < bd) {
          best = n;
          bd = d;
        }
      }
      return best;
    };
    const pickEdge = (cx: number, cy: number) => {
      const p = world(cx, cy);
      const tol = 5 / view.current.k;
      for (const l of links.current) {
        const s = l.source as SNode;
        const t = l.target as SNode;
        if (s.x == null || t.x == null) continue;
        const mx = (s.x + t.x) / 2, my = (s.y! + t.y!) / 2;
        const dx = t.x - s.x, dy = t.y! - s.y!;
        const len = Math.hypot(dx, dy) || 1;
        const qx = mx - (dy / len) * l.curve, qy = my + (dx / len) * l.curve;
        for (let i = 1; i < 12; i++) {
          const u = i / 12;
          const x = (1 - u) * (1 - u) * s.x + 2 * (1 - u) * u * qx + u * u * t.x;
          const y = (1 - u) * (1 - u) * s.y! + 2 * (1 - u) * u * qy + u * u * t.y!;
          if (Math.hypot(x - p.x, y - p.y) < tol) return l;
        }
      }
      return null;
    };
    const local = (e: MouseEvent) => {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    let mode: 'none' | 'pan' | 'drag' = 'none';
    let drag: SNode | null = null;
    let start = { x: 0, y: 0 };
    let moved = false;
    const tip = (text: string | null, x = 0, y = 0) => {
      const el = tipRef.current;
      if (!el) return;
      if (!text) {
        el.style.opacity = '0';
        return;
      }
      el.textContent = text;
      el.style.opacity = '1';
      el.style.transform = `translate(${Math.min(x + 12, view.current.w - 260)}px, ${y + 12}px)`;
    };
    const down = (e: PointerEvent) => {
      if (propsRef.current.interactive === false) return;
      const p = local(e);
      start = p;
      moved = false;
      canvas.setPointerCapture(e.pointerId);
      const n = pickNode(p.x, p.y);
      if (n) {
        mode = 'drag';
        drag = n;
        n.fx = n.x;
        n.fy = n.y;
        sim.current?.alphaTarget(0.2).restart();
      } else mode = 'pan';
    };
    const move = (e: PointerEvent) => {
      const p = local(e);
      if (Math.hypot(p.x - start.x, p.y - start.y) > 3) moved = true;
      if (mode === 'pan') {
        if (moved) userMoved.current = true;
        view.current.x += e.movementX;
        view.current.y += e.movementY;
      } else if (mode === 'drag' && drag) {
        userMoved.current = true;
        const w = world(p.x, p.y);
        drag.fx = w.x;
        drag.fy = w.y;
      } else if (propsRef.current.interactive !== false) {
        const n = pickNode(p.x, p.y);
        const l = n ? null : pickEdge(p.x, p.y);
        hover.current = n ? { kind: 'node', key: n.key } : l ? { kind: 'edge', key: l.edge.key } : null;
        canvas.style.cursor = n || l ? 'pointer' : 'grab';
        tip(n ? `${n.node.type} · ${n.node.name}` : l ? l.edge.fact : null, p.x, p.y);
      }
    };
    const up = (e: PointerEvent) => {
      const p = local(e);
      if (mode === 'drag' && drag) {
        drag.fx = null;
        drag.fy = null;
        sim.current?.alphaTarget(0);
        if (!moved) propsRef.current.onSelect?.({ kind: 'node', key: drag.key });
      } else if (mode === 'pan' && !moved) {
        const l = pickEdge(p.x, p.y);
        propsRef.current.onSelect?.(l ? { kind: 'edge', key: l.edge.key } : null);
      }
      mode = 'none';
      drag = null;
      if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
    };
    const leave = () => {
      hover.current = null;
      tip(null);
    };
    const wheel = (e: WheelEvent) => {
      if (propsRef.current.interactive === false) return;
      e.preventDefault();
      userMoved.current = true;
      const p = local(e);
      const v = view.current;
      const k = Math.max(0.2, Math.min(4, v.k * Math.exp(-e.deltaY * 0.0015)));
      v.x = p.x - ((p.x - v.x) * k) / v.k;
      v.y = p.y - ((p.y - v.y) * k) / v.k;
      v.k = k;
    };
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointerleave', leave);
    canvas.addEventListener('wheel', wheel, { passive: false });
    return () => {
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointerleave', leave);
      canvas.removeEventListener('wheel', wheel);
    };
  }, []);

  return (
    <div ref={wrapRef} className="kg-wrap">
      <canvas ref={canvasRef} className="kg-canvas" role="img" aria-label="Knowledge graph" />
      <div ref={tipRef} className="kg-tip" />
    </div>
  );
}

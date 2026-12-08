import { skillFile } from './files';
import type { Workspace } from './store';
import type { StageId } from './types';

/** The exact data a stage produced, for download. */
export function stageData(id: StageId, ws: Workspace): unknown {
  switch (id) {
    case 'parse':
      return ws.parsed.filter((c) => ws.selected.includes(c.id));
    case 'scrub':
      return { redactions: ws.redactions, conversations: ws.conversations };
    case 'extract':
      return ws.extractions;
    case 'filter':
      return { kept: ws.kept, dropped: ws.dropped };
    case 'merge':
      return ws.items.map(({ skill: _s, decision: _d, ...rest }) => rest);
    case 'skills':
      return ws.items.filter((i) => i.skill).map((i) => ({ item: i.id, title: i.title, skill: i.skill, file: skillFile(i) }));
    case 'graph':
      return ws.graph;
  }
}

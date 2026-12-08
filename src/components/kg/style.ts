import type { EntityType } from '../../kg/types';

export const TYPE_COLOR: Record<EntityType, string> = {
  Person: '#e4572e',
  Organization: '#2a9d8f',
  Project: '#7b2cbf',
  Service: '#3a6ea5',
  Tool: '#f4a261',
  Infrastructure: '#264653',
  Concept: '#8d99ae',
  Incident: '#d62828',
  Location: '#6a994e',
  Entity: '#577590',
};

export const COMMUNITY_COLORS = [
  '#3a6ea5', '#e4572e', '#2a9d8f', '#7b2cbf', '#f4a261', '#6a994e', '#d62828', '#264653', '#c9a227', '#577590',
  '#b5838d', '#43aa8b',
];

export const HIGHLIGHT = '#e84a7f';

export function fmtTime(ms: number) {
  return new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

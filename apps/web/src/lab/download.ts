import type { BatchResult } from './metrics';
import { toJson, toMarkdown } from './metrics';

function save(name: string, type: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const fileStem = (b: BatchResult): string => `lab-${b.traceId}-${b.runs.length}runs`;

export const saveJson = (b: BatchResult): void => save(`${fileStem(b)}.json`, 'application/json', toJson(b));
export const saveMarkdown = (b: BatchResult): void => save(`${fileStem(b)}.md`, 'text/markdown', toMarkdown(b));

/** Both files, one after the other. */
export function saveBoth(b: BatchResult): void {
  saveMarkdown(b);
  setTimeout(() => saveJson(b), 250);
}

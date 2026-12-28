import { useEffect } from 'react';

/** The open study's page, which shows an item when something outside it (the sidebar) asks. */
let shown: { studyId: string; show: (nodeId: string) => void } | null = null;

/** Shows an item on its study's page when that is open; false when a link has to go there. */
export function showItem(studyId: string, nodeId: string): boolean {
  if (shown?.studyId !== studyId) return false;
  shown.show(nodeId);
  return true;
}

/** Answers `showItem` for this study while the page is open. */
export function useShowItem(studyId: string, show: (nodeId: string) => void): void {
  useEffect(() => {
    const mine = { studyId, show };
    shown = mine;
    return () => {
      if (shown === mine) shown = null;
    };
  }, [show, studyId]);
}

import { useCallback } from 'react';
import type { PracticeRunRecord } from '../types/training';
import { retainPracticeSummaries } from '../utils/practiceProgress';
import { useStoredCollection } from './useStoredCollection';

export function usePracticeHistory() {
  const storage = useStoredCollection<PracticeRunRecord>(
    'training_history_v1', 'concert_midi_studio_training_history_v1',
  );
  const write = storage.edit;
  const edit = useCallback<typeof write>((change, afterCommit) =>
    write(previous => retainPracticeSummaries(change(previous)), afterCommit), [write]);
  const addPass = useCallback((record: PracticeRunRecord) => {
    void edit(previous => [record, ...previous.filter(run => run.id !== record.id)]);
  }, [edit]);

  return { storage: { ...storage, edit }, addPass };
}

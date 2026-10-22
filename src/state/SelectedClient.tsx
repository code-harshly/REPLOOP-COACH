import React, { createContext, useContext, useEffect, useState } from 'react';
import { coachDb } from '../db/coachDb';

interface SelectedClientState {
  /** The client every tab (Workout / Diet / Detail) operates on. */
  selectedClientId: string | null;
  setSelectedClientId: (id: string | null) => void;
}

const SelectedClientContext = createContext<SelectedClientState>({
  selectedClientId: null,
  setSelectedClientId: () => {},
});

/**
 * Tab-shell-level client context. Defaults to the first active client once
 * the roster loads; every tab reads this instead of keeping its own copy so
 * switching clients in one place switches it everywhere.
 */
export const SelectedClientProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);

  useEffect(() => {
    const adopt = () => {
      if (selectedClientId) {
        // Drop the selection if the client was revoked.
        if (!coachDb.getActiveClientIds().includes(selectedClientId)) {
          setSelectedClientId(null);
        }
        return;
      }
      const first = coachDb.getActiveClientIds()[0] ?? null;
      if (first) setSelectedClientId(first);
    };
    adopt();
    const unsub = coachDb.subscribe(adopt);
    return unsub;
  }, [selectedClientId]);

  return (
    <SelectedClientContext.Provider value={{ selectedClientId, setSelectedClientId }}>
      {children}
    </SelectedClientContext.Provider>
  );
};

export function useSelectedClient(): SelectedClientState {
  return useContext(SelectedClientContext);
}

import React from 'react';
import { ModuleId } from '../../types/trading';
import { TradingStore } from '../../store/useTradingStore';
import { TradingJournal } from '../TradingJournal';

interface Props {
  store: TradingStore;
  onJumpToModule?: (mod: ModuleId, symbol?: string) => void;
}

export const TradingJournalTab: React.FC<Props> = ({ store, onJumpToModule }) => {
  return (
    <TradingJournal
      store={store}
      compactHeader
      onJumpToModule={onJumpToModule ?? (() => undefined)}
    />
  );
};

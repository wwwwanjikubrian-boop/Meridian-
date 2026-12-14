import React from 'react';
import { ModuleId } from '../../types/trading';
import { TradingStore } from '../../store/useTradingStore';
import { EconomicCalendarController } from '../../hooks/useEconomicCalendar';
import { EconomicCalendar } from '../EconomicCalendar';

interface Props {
  store: TradingStore;
  calendar?: EconomicCalendarController;
  onJumpToModule: (mod: ModuleId, symbol?: string) => void;
}

export const EconomicCalendarTab: React.FC<Props> = ({ store, calendar, onJumpToModule }) => {
  return (
    <EconomicCalendar
      store={store}
      calendar={calendar}
      onJumpToModule={onJumpToModule}
    />
  );
};

import { useMemo, useState } from 'react';

import { toBackendError } from '../backend/api';
import { useQueryWithStatus } from '../backend/convex';
import { api, type HouseholdId } from '../backend/convexApi';
import { useLastDefined } from '../components/useLastDefined';
import { MS_PER_MINUTE, useMinute } from '../day/useDayView';
import { wallContentKey, type WallView } from './wallFormat';

export interface WallAnswer {
  view: WallView;
  asOf: number;
}

export interface WallState {
  answer: WallAnswer | null;
  changePending: boolean;
  errorMessage: string | null;
}

interface SeenContent {
  key: string | null;
  checkedAt: number | null;
  changed: boolean;
}

function useChangePending(view: WallView | null): boolean {
  const key = useMemo(() => (view === null ? null : wallContentKey(view)), [view]);
  const checkedAt = view?.display?.lastCheckedAt ?? null;
  const [seen, setSeen] = useState<SeenContent>({ key, checkedAt, changed: false });
  if (key !== seen.key) setSeen({ key, checkedAt, changed: seen.key !== null });
  return seen.changed && seen.checkedAt === checkedAt;
}

export function useWallView(householdId: HouseholdId): WallState {
  const minute = useMinute();
  const result = useQueryWithStatus(api.wall.view, { householdId, minute });
  const fresh = useMemo(
    () =>
      result.data === undefined ? undefined : { view: result.data, asOf: minute * MS_PER_MINUTE },
    [result.data, minute],
  );
  const answer = useLastDefined(fresh) ?? null;
  const changePending = useChangePending(answer?.view ?? null);
  return {
    answer,
    changePending,
    errorMessage: result.status === 'error' ? toBackendError(result.error).message : null,
  };
}

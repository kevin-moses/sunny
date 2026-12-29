import { useQueryWithStatus } from '../backend/convex';
import { api, type HouseholdId } from '../backend/convexApi';
import { useLastDefined } from '../components/useLastDefined';
import { useMinute } from '../day/useDayView';
import { loaded, type Loaded } from './AboutSection';
import type { WallView } from './wallFormat';

export function useWallView(householdId: HouseholdId, active: boolean): Loaded<WallView> {
  const minute = useMinute();
  const result = useQueryWithStatus(api.wall.view, active ? { householdId, minute } : 'skip');
  return { data: useLastDefined(result.data), error: loaded(result).error };
}

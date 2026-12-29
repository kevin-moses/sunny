import { Base64 } from 'convex/values';
import { useCallback, useEffect, useState } from 'react';

import { callAction } from '../backend/api';
import { api, type HouseholdId } from '../backend/convexApi';

export interface NowPicture {
  uri: string;
  aspectRatio: number;
}

export interface NowPictureState {
  picture: NowPicture | null;
  status: 'loading' | 'ready' | 'failed';
  retry: () => void;
}

interface Settled {
  request: string;
  ok: boolean;
}

const PNG_WIDTH_OFFSET = 16;
const PNG_HEIGHT_OFFSET = 20;

export function pictureFrom(png: ArrayBuffer): NowPicture {
  const header = new DataView(png);
  return {
    uri: `data:image/png;base64,${Base64.fromByteArray(new Uint8Array(png))}`,
    aspectRatio: header.getUint32(PNG_WIDTH_OFFSET) / header.getUint32(PNG_HEIGHT_OFFSET),
  };
}

export function useNowPicture(
  householdId: HouseholdId,
  contentKey: string | null,
  active: boolean,
): NowPictureState {
  const [picture, setPicture] = useState<NowPicture | null>(null);
  const [settled, setSettled] = useState<Settled | null>(null);
  const [attempt, setAttempt] = useState(0);
  const request = contentKey === null ? null : `${attempt} ${contentKey}`;
  const isSettled = settled !== null && settled.request === request;
  const wanted = active && !isSettled ? request : null;

  useEffect(() => {
    if (wanted === null) return;
    let current = true;
    callAction(api.wall.preview, { householdId })
      .then(pictureFrom)
      .then(
        (next) => {
          if (!current) return;
          setPicture(next);
          setSettled({ request: wanted, ok: true });
        },
        () => {
          if (!current) return;
          setPicture(null);
          setSettled({ request: wanted, ok: false });
        },
      );
    return () => {
      current = false;
    };
  }, [householdId, wanted]);

  const retry = useCallback((): void => setAttempt((n) => n + 1), []);

  return { picture, status: !isSettled ? 'loading' : settled.ok ? 'ready' : 'failed', retry };
}

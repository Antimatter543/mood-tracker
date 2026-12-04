import { useCallback, useState, type ReactElement } from 'react';
import { useSQLiteContext } from 'expo-sqlite';

import { OverlayModal } from '@/components/OverlayModal';
import ActivityInsightsDetail from '@/components/ActivityInsightsDetail';
import type { Activity } from '@/components/types';
import { getActivity } from '@/databases/activities';

/**
 * Owns ONE full-screen activity page for a whole screen.
 *
 * Why the screen and not the card that opened it: swiping inside the page steps
 * the shared period, and a screen can answer that by dropping cards (a period
 * with too little data) or by swapping its whole body for a "No entries for ..."
 * state. A page owned by a card unmounts with it and closes under the user. The
 * screen component sits above every such branch, so call this there, render
 * `activityPage` outside the branches, and hand `openActivity` down to the cards.
 */
export function useActivityPage(): {
    openActivity: (activityId: number) => Promise<void>;
    activityPage: ReactElement;
} {
    const db = useSQLiteContext();
    const [selected, setSelected] = useState<Activity | null>(null);

    const openActivity = useCallback(
        async (activityId: number) => {
            setSelected(await getActivity(db, activityId));
        },
        [db],
    );
    const close = useCallback(() => setSelected(null), []);

    const activityPage = (
        <OverlayModal visible={selected !== null} onClose={close} fullScreen>
            {selected && <ActivityInsightsDetail activity={selected} onClose={close} />}
        </OverlayModal>
    );

    return { openActivity, activityPage };
}

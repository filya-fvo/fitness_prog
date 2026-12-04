import { useCallback, useEffect, useRef, useState } from "react";

import { useUserStore } from "@/store/userStore";
import type { WorkoutPlan } from "@/types/workout";
import type { ShortWorkoutSelection } from "@/utils/shortWorkout";

type Answer = ShortWorkoutSelection | null | undefined;
type Resolver = (selection: Answer) => void;

export function useShortWorkoutPreview() {
  const owner = useUserStore(state => state.user?.id);
  const [preview, setPreview] = useState<{ plan: WorkoutPlan; owner: string } | null>(null);
  const resolver = useRef<Resolver | null>(null);
  const answer = useCallback((selection: Answer) => {
    const resolve = resolver.current;
    resolver.current = null;
    setPreview(null);
    resolve?.(selection);
  }, []);

  useEffect(() => {
    setPreview(null);
    return () => {
      resolver.current?.(null);
      resolver.current = null;
    };
  }, [owner]);

  function choose(candidate: WorkoutPlan): Promise<Answer> {
    if (!owner || owner !== useUserStore.getState().user?.id || resolver.current) return Promise.resolve(null);
    return new Promise(resolve => {
      resolver.current = resolve;
      setPreview({ plan: candidate, owner });
    });
  }

  return { plan: owner === preview?.owner ? preview?.plan ?? null : null, choose, answer };
}

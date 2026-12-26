import { useEffect, useRef } from "react";

/** Runs `open` each time the parent bumps `request` (0 = never asked). */
export function useOpenRequest(request: number, open: () => void) {
  const last = useRef(0);
  const run = useRef(open);
  run.current = open;
  useEffect(() => {
    if (request === last.current) return;
    last.current = request;
    run.current();
  }, [request]);
}

import { useEffect, useState } from 'react';

const WIDE_MIN = 1200;

/** True while the window is at least 1200 px wide. */
export function useWide(): boolean {
  const [wide, setWide] = useState(() => window.innerWidth >= WIDE_MIN);
  useEffect(() => {
    const on = () => setWide(window.innerWidth >= WIDE_MIN);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return wide;
}

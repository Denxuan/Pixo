import { setReducedTransparency, type WindowMaterial } from "@/api/system";
import { isDesktop } from "@/utils/desktop";

const transparencyQuery = typeof window === "undefined" ? null : window.matchMedia("(prefers-reduced-transparency: reduce)");

function subscribeTransparency(onChange: () => void) {
  transparencyQuery?.addEventListener("change", onChange);
  return () => transparencyQuery?.removeEventListener("change", onChange);
}

export function useWindowMaterial(active: boolean) {
  const reduceTransparency = useSyncExternalStore(
    subscribeTransparency,
    () => transparencyQuery?.matches ?? false,
    () => false,
  );
  const [material, setMaterial] = useState<WindowMaterial>("opaque");

  useEffect(() => {
    if (!active || !isDesktop()) {
      setMaterial("opaque");
      return;
    }
    let alive = true;
    void setReducedTransparency(reduceTransparency)
      .then((next) => {
        if (alive) setMaterial(next);
      })
      .catch(() => {
        if (alive) setMaterial("opaque");
      });
    return () => {
      alive = false;
    };
  }, [active, reduceTransparency]);

  return reduceTransparency ? "opaque" : material;
}

export function materialIsTranslucent(material: WindowMaterial) {
  return material === "liquidGlass" || material === "sidebar" || material === "mica";
}

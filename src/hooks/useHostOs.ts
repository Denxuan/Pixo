import { systemHostOs } from "@/api/system";
import { isDesktop } from "@/utils/desktop";

export function useHostOs(): string | null {
  const [host, setHost] = useState<string | null>(null);

  useEffect(() => {
    if (!isDesktop()) return;
    let alive = true;
    void systemHostOs()
      .then((value) => {
        if (alive) setHost(value);
      })
      .catch(() => {
        if (alive) setHost("other");
      });
    return () => {
      alive = false;
    };
  }, []);

  return isDesktop() ? host : "other";
}

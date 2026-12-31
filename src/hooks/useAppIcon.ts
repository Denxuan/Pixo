export const AppIconContext = createContext("/pixo-icon.png");

export function useAppIcon() {
  return useContext(AppIconContext);
}
